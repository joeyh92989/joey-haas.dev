/**
 * The cover wall's layout (#758), as pure numbers: no three, no React, so it
 * tests without WebGL. A games section lifts its cases onto three ledges in
 * front of the dimmed room, covers square to the camera, a page at a time
 * (the mockup's `shared/engine.js` `wallLayout`, cleaned up).
 *
 * Positions are in the wall's own plane: `u` runs to the camera's right, `v`
 * up, both from the wall's centre (`WALL_BASE`). `wallBasis` gives the
 * plane's world axes, so a caller maps `(u, v)` to the room.
 */

/** Ledges (rows) to a page, and the most covers a desktop page holds. */
export const WALL_ROWS = 3
export const WALL_PAGE_MAX = 33

/**
 * The wall's centre and the camera's angles: the room view's target moved 17
 * back along the view direction and 1.5 to the right, so the wall hangs nearer
 * the camera than any furniture and clear of the lamp. Derived in the mockup's
 * README ("Camera framing"); `halfW` comes from the layout.
 */
export const WALL_BASE = { tx: -9.16, ty: 6.37, tz: 15.56, a: 31, pitch: 8 }

/** A ledge row: the tallest case, and the space under it for the ledge, the tag and the title. */
export const CASE_H = 1.72
export const ROW_H = CASE_H + 0.78
/** Gap between covers on a ledge, and the margin between the wall and the frame's edge. */
export const COVER_GAP = 0.2
export const MARGIN = 0.6
/** How far the case's bottom sits above the row's base line (the ledge's thickness). */
const LEDGE_LIFT = 0.06
/** The ledge: how much wider than the row it is, its thickness and depth. */
export const LEDGE = { extra: 0.5, h: 0.08, d: 0.5 }
/** The tag's height, the title's, and the gap under the ledge, in wall units. */
export const TAG = { h: 0.3, gap: 0.04, title: 0.28 }

const RAD = Math.PI / 180

/**
 * The wall plane's axes in the world, for a camera at yaw `a` and pitch
 * `pitch` (degrees, as `RoomCamera` uses them): `dir` (camera to wall),
 * `right` and `up`, each `[x, y, z]`.
 *
 * @param {number} [a]
 * @param {number} [pitch]
 */
export function wallBasis(a = WALL_BASE.a, pitch = WALL_BASE.pitch) {
  const ya = a * RAD
  const p = pitch * RAD
  const dir = [
    Math.cos(ya) * Math.cos(p),
    -Math.sin(p),
    -Math.sin(ya) * Math.cos(p),
  ]
  // three's lookAt with world up: z = -dir, x = up x z, y = z x x.
  const z = dir.map((n) => -n)
  const rx = [z[2], 0, -z[0]]
  const len = Math.hypot(...rx)
  const right = rx.map((n) => n / len)
  const up = [
    z[1] * right[2] - z[2] * right[1],
    z[2] * right[0] - z[0] * right[2],
    z[0] * right[1] - z[1] * right[0],
  ]
  return { dir, right, up }
}

/** A point of the wall plane in the world: `u` right, `v` up, `depth` away from the camera. */
export function wallPoint(u, v, depth = 0, base = WALL_BASE) {
  const { dir, right, up } = wallBasis(base.a, base.pitch)
  return [0, 1, 2].map(
    (i) =>
      [base.tx, base.ty, base.tz][i] +
      right[i] * u +
      up[i] * v +
      dir[i] * depth,
  )
}

let basisOf = null

/**
 * `wallPoint` for the default wall, written into `out` (anything with a
 * three-style `set`), with the basis worked out once: for the frame loop,
 * which asks four times a frame and should not allocate.
 *
 * @template {{ set: (x: number, y: number, z: number) => * }} T
 * @param {T} out
 * @param {number} u
 * @param {number} v
 * @param {number} [depth]
 * @returns {T}
 */
export function wallPointInto(out, u, v, depth = 0) {
  basisOf ??= wallBasis()
  const { dir, right, up } = basisOf
  out.set(
    WALL_BASE.tx + right[0] * u + up[0] * v + dir[0] * depth,
    WALL_BASE.ty + right[1] * u + up[1] * v + dir[1] * depth,
    WALL_BASE.tz + right[2] * u + up[2] * v + dir[2] * depth,
  )
  return out
}

/**
 * What a wall wants of a game: its cover's face size (`w` along the ledge, `h`
 * tall) and thickness `t`. From a case's box `[thickness, height, depth]`.
 *
 * @param {*} id
 * @param {number[]} size `[t, h, d]`
 */
export function wallGame(id, size) {
  return { id, w: size[2], h: size[1], t: size[0] }
}

/**
 * @typedef {object} WallSlot
 * @property {*} id
 * @property {number} row Ledge on the page, 0 at the top.
 * @property {number} col
 * @property {number} index Position on the page, in reading order.
 * @property {number} u Centre, along the ledge from the wall's centre.
 * @property {number} v Centre height from the wall's centre.
 * @property {number} w Cover width.
 * @property {number} h Cover height.
 * @property {number} t Case thickness.
 * @property {number} bottom The ledge's top: where the case stands.
 */

/**
 * The wall for a list of games: every page's rows, the current page's slots,
 * the ledges, the camera's view, and what the paging needs. The frame is wide
 * enough for the widest row of any page and tall enough for three ledges, so
 * turning a page never moves the camera.
 *
 * Rows fill to the frame's width and to `WALL_PAGE_MAX / rows` covers, then the
 * same number of pages is spread evenly so the last page is not a stub.
 *
 * @param {object} input
 * @param {Array<{ id: *, w: number, h: number, t: number }>} input.games In room order.
 * @param {number} [input.aspect] The stage's width over its height.
 * @param {number} [input.page] The page to lay out (clamped).
 * @param {number} [input.rowsPer] Ledges to a page.
 * @returns {null | {
 *   view: { tx: number, ty: number, tz: number, a: number, pitch: number, halfW: number },
 *   page: number, pages: number, total: number, rowW: number,
 *   rows: Array<Array<*>>, pageRows: Array<Array<*>>, slots: WallSlot[],
 *   ids: Array<*>, pageIds: Array<Array<*>>,
 *   ledges: Array<{ v: number, w: number }>,
 * }} null for no games.
 */
export function layoutWall({
  games,
  aspect = 16 / 9,
  page = 0,
  rowsPer = WALL_ROWS,
}) {
  if (!games.length) return null
  const asp = Math.max(0.5, aspect || 16 / 9)
  const halfByHeight = ((rowsPer * ROW_H) / 2 + MARGIN) * asp
  const maxRow = 2 * (halfByHeight - MARGIN)
  const perRow = Math.ceil(WALL_PAGE_MAX / rowsPer)
  const widthOf = (row) =>
    row.reduce((n, g) => n + g.w + COVER_GAP, 0) - (row.length ? COVER_GAP : 0)

  const fill = (limit) => {
    const rows = [[]]
    for (const g of games) {
      const row = rows[rows.length - 1]
      if (
        row.length &&
        (row.length >= perRow || widthOf(row) + COVER_GAP + g.w > limit)
      ) {
        rows.push([g])
      } else row.push(g)
    }
    return rows
  }
  let rows = fill(maxRow)
  const pages = Math.max(1, Math.ceil(rows.length / rowsPer))
  // Spread the same number of pages evenly, so the last is not a stub.
  const total = games.reduce((n, g) => n + g.w + COVER_GAP, 0)
  const even = fill(Math.min(maxRow, total / (pages * rowsPer) + 1.0))
  if (Math.ceil(even.length / rowsPer) === pages) rows = even

  const current = Math.max(0, Math.min(Math.trunc(page) || 0, pages - 1))
  const pageRowsAt = (p) => rows.slice(p * rowsPer, p * rowsPer + rowsPer)
  const mine = pageRowsAt(current)
  const rowW = Math.max(0, ...rows.map(widthOf))
  const shown = pages > 1 ? rowsPer : mine.length
  const halfW = Math.max(
    rowW / 2 + MARGIN,
    ((shown * ROW_H) / 2 + MARGIN) * asp,
    2.2 * asp,
  )
  const totalH = shown * ROW_H

  const slots = []
  const ledges = []
  mine.forEach((row, i) => {
    const bottom = totalH / 2 - i * ROW_H - CASE_H - LEDGE_LIFT
    let x = -rowW / 2
    row.forEach((g, col) => {
      slots.push({
        id: g.id,
        row: i,
        col,
        index: slots.length,
        u: x + g.w / 2,
        v: bottom + g.h / 2,
        w: g.w,
        h: g.h,
        t: g.t,
        bottom,
      })
      x += g.w + COVER_GAP
    })
    ledges.push({ v: bottom - LEDGE.h / 2 - 0.01, w: rowW + LEDGE.extra })
  })
  return {
    view: { ...WALL_BASE, halfW },
    page: current,
    pages,
    total: games.length,
    rowW,
    rows: rows.map((r) => r.map((g) => g.id)),
    pageRows: mine.map((r) => r.map((g) => g.id)),
    slots,
    ids: slots.map((s) => s.id),
    pageIds: Array.from({ length: pages }, (_, p) =>
      pageRowsAt(p).flatMap((r) => r.map((g) => g.id)),
    ),
    ledges,
  }
}

/** The page a game is on (0 when the wall has no such game). */
export function pageOf(wall, id) {
  if (!wall) return 0
  const page = wall.pageIds.findIndex((ids) => ids.includes(id))
  return page < 0 ? 0 : page
}

/**
 * Where a key moves the highlight: Left and Right along the ledge and, at a
 * page's end, over to the next or previous page; Up and Down to the same
 * column on the ledge above or below (clamped to its length); Home and End to
 * the page's first and last cover; PageUp and PageDown a page, to its first
 * cover. With nothing highlighted any move lands on the page's first cover.
 * Returns the id and the page it is on, or null for a key that does nothing.
 *
 * @param {NonNullable<ReturnType<typeof layoutWall>>} wall
 * @param {*} id The highlighted game, or null/undefined.
 * @param {string} key A `KeyboardEvent.key`.
 * @returns {{ id: *, page: number }|null}
 */
export function stepFocus(wall, id, key) {
  const here = wall.pageIds[wall.page]
  const at = here.indexOf(id)
  const first = { id: here[0], page: wall.page }
  const moves = [
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
  ]
  if (at < 0) {
    return moves.includes(key) || key === 'PageUp' || key === 'PageDown'
      ? first
      : null
  }
  const pageFirst = (p) => ({ id: wall.pageIds[p][0], page: p })
  const pageLast = (p) => ({ id: wall.pageIds[p].at(-1), page: p })
  const row = wall.pageRows.findIndex((r) => r.includes(id))
  const col = wall.pageRows[row].indexOf(id)
  switch (key) {
    case 'ArrowLeft':
      if (at > 0) return { id: here[at - 1], page: wall.page }
      return wall.page > 0 ? pageLast(wall.page - 1) : null
    case 'ArrowRight':
      if (at < here.length - 1) return { id: here[at + 1], page: wall.page }
      return wall.page < wall.pages - 1 ? pageFirst(wall.page + 1) : null
    case 'ArrowUp':
    case 'ArrowDown': {
      const next = row + (key === 'ArrowUp' ? -1 : 1)
      const target = wall.pageRows[next]
      if (!target) return null
      return { id: target[Math.min(col, target.length - 1)], page: wall.page }
    }
    case 'Home':
      return { id: here[0], page: wall.page }
    case 'End':
      return { id: here.at(-1), page: wall.page }
    case 'PageUp':
      return wall.page > 0 ? pageFirst(wall.page - 1) : null
    case 'PageDown':
      return wall.page < wall.pages - 1 ? pageFirst(wall.page + 1) : null
    default:
      return null
  }
}

/**
 * Whether the tag shows the status word and the title row the catalogue
 * number: from a cover this wide on screen (the plan's 100 px rule).
 *
 * @param {number} coverW A cover's width in wall units.
 * @param {number} halfW The frame's half-width in wall units.
 * @param {number} stagePx The canvas's width in px.
 */
export function isWideCover(coverW, halfW, stagePx) {
  return (coverW * stagePx) / (2 * halfW) >= WIDE_PX
}
export const WIDE_PX = 100

/**
 * The tag's and title's boxes under a slot, in wall units: both as the cover's
 * width, the tag first, the title under it.
 *
 * @param {WallSlot} slot
 * @returns {{ tag: { u: number, v: number, w: number, h: number },
 *   title: { u: number, v: number, w: number, h: number } }}
 */
export function tagBoxes(slot) {
  const top = slot.bottom - LEDGE.h - TAG.gap
  return {
    tag: { u: slot.u, v: top - TAG.h / 2, w: slot.w, h: TAG.h },
    title: {
      u: slot.u,
      v: top - TAG.h - TAG.title / 2,
      w: slot.w,
      h: TAG.title,
    },
  }
}

/**
 * The cover the hover card and the focus ring are on: the hovered one, else
 * the keyboard's (only while the keyboard is in the wall: `ring`, so a blur
 * clears it), and only while it is on the page and no case is shown (a shown
 * case takes the stage, and the wall's tags step back behind it).
 *
 * @param {NonNullable<ReturnType<typeof layoutWall>>|null} wall
 * @param {{ hoveredId?: *, selectedId?: *, focusId?: *, ring?: boolean }} state
 * @returns {*} An id, or null.
 */
export function wallHighlight(
  wall,
  { hoveredId, selectedId, focusId, ring = false },
) {
  if (!wall || selectedId != null) return null
  if (hoveredId != null && wall.ids.includes(hoveredId)) return hoveredId
  return ring && focusId != null && wall.ids.includes(focusId) ? focusId : null
}

/**
 * Where a hover card goes beside a projected cover, in px inside the stage:
 * to the right of the cover, flipped to its left when it would run off the
 * stage's right edge, and kept inside the top and bottom edges.
 *
 * @param {{ left: number, top: number, right: number, bottom: number }} rect The cover on screen.
 * @param {{ width: number, height: number }} card The card's size.
 * @param {{ width: number, height: number }} stage The stage's size.
 * @param {number} [gap]
 * @returns {{ x: number, y: number, flipped: boolean }}
 */
export function placeCard(rect, card, stage, gap = 10) {
  const room = 8
  let x = rect.right + gap
  let flipped = false
  if (x + card.width > stage.width - room) {
    x = rect.left - gap - card.width
    flipped = true
  }
  x = Math.max(room, Math.min(x, stage.width - card.width - room))
  const y = Math.max(
    room,
    Math.min(rect.top, stage.height - card.height - room),
  )
  return { x, y, flipped }
}
