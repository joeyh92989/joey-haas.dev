import { DEPTH, SHELF_X, SIDE } from './buildBookcase.js'

/**
 * The phone's two stages, as pure numbers and decisions (no three, no React),
 * from the mockup's `a.html` and `shared/room.js`. The room view is
 * `RoomCamera`'s portrait `hero`; the shelf view is a close, authored view of
 * the bookcase's front where a spine is 12 to 20 px wide.
 */

/** The shelf view: everything but where along the shelf it looks (`tz`, `tx`). */
export const SHELF_VIEW = { ty: 3.86, a: 14, pitch: 6, halfW: 2.5 }
/** The pan stops this far from either end so the frame never shows past the sides. */
const PAN_MARGIN = 2.2
/** Seconds the camera takes between the two stages. */
export const MOVE_SECONDS = 0.85
/** How fast a pan follows its goal (per second). */
const PAN_EASE = 14
const PAN_SETTLED = 0.002
/** A sideways drag is a pan after this many px, if it is mostly sideways. */
export const PAN_START_PX = 8
/** A tap moves less than this (px) and lasts less than `TAP_MS`. */
export const TAP_PX = 12
export const TAP_MS = 700

/**
 * Where the bookcase stands, for the camera: the world z of its two outer
 * edges and the world x of its front.
 *
 * @param {{ shelfZ: number, width: number }} plan `planBookcase`'s result.
 * @returns {{ z0: number, z1: number, frontX: number }}
 */
export function shelfBounds(plan) {
  const half = plan.width / 2 + SIDE
  return {
    z0: plan.shelfZ - half,
    z1: plan.shelfZ + half,
    frontX: SHELF_X - DEPTH,
  }
}

/** The world z of a case's centre along the shelf, or null for a case not on the planks. */
export function caseZ(plan, id) {
  const entry = plan?.entries.find((e) => e.id === id)
  return entry && entry.row >= 0 ? plan.shelfZ + entry.home[0] : null
}

/** How much wider the phone's frame gets while the bottom sheet is open. */
export const SHEET_WIDEN = 1.18

/**
 * The phone's view with the bottom sheet open: a little wider, so the picked
 * case rests in the part of the stage above the sheet.
 *
 * @param {{ halfW: number }} view A view (`tx ty tz a pitch halfW`).
 */
export function sheetView(view) {
  return { ...view, halfW: view.halfW * SHEET_WIDEN }
}

/** Clamps a pan (world z) to the bookcase, so the frame stays on it. */
export function clampPan(bounds, z) {
  if (!bounds) return z
  const lo = bounds.z0 + PAN_MARGIN
  const hi = bounds.z1 - PAN_MARGIN
  return hi < lo ? (bounds.z0 + bounds.z1) / 2 : Math.min(hi, Math.max(lo, z))
}

/** The shelf view looking at `panZ`. */
export function shelfView(bounds, panZ) {
  return { ...SHELF_VIEW, tx: bounds.frontX, tz: panZ }
}

/**
 * The pan after a sideways drag: the stage moves with the finger, so a drag
 * to the right looks further left along the shelf.
 *
 * @param {number} pan0 The pan when the finger went down.
 * @param {number} dx Finger travel in px (right is positive).
 * @param {number} stageWidth Stage width in px.
 */
export function panAfterDrag(bounds, pan0, dx, stageWidth) {
  const perPx =
    (2 * SHELF_VIEW.halfW) /
    stageWidth /
    Math.cos((SHELF_VIEW.a * Math.PI) / 180)
  return clampPan(bounds, pan0 - dx * perPx)
}

/** Ease in and out, 0 to 1. */
export function easeInOut(t) {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2
}

/**
 * Advances the camera one frame toward `goal`. `cam` is `{ cur, from, t }`
 * (mutated): `from` is where the move began, `t` its progress (1 = arrived).
 * A new stage starts a move with `startMove`; between moves the camera only
 * follows the goal's pan (`tz`) with a short ease. Reduced motion cuts: the
 * camera is on the goal at once. Returns true while it is still moving, so the
 * caller asks for another frame and goes quiet when it is not.
 *
 * @param {{ cur: object, from: object, t: number }} cam
 * @param {object} goal A view (`tx ty tz a pitch halfW`).
 * @param {number} dt Seconds since the last frame.
 * @param {boolean} reduced
 */
export function stepCamera(cam, goal, dt, reduced) {
  if (reduced) {
    Object.assign(cam.cur, goal)
    cam.t = 1
    return false
  }
  if (cam.t < 1) {
    cam.t = Math.min(1, cam.t + dt / MOVE_SECONDS)
    const e = easeInOut(cam.t)
    for (const k of Object.keys(goal)) {
      // The frame's width is interpolated geometrically, so a zoom feels even.
      cam.cur[k] =
        k === 'halfW' && cam.from[k] > 0 && goal[k] > 0
          ? cam.from[k] * (goal[k] / cam.from[k]) ** e
          : cam.from[k] + (goal[k] - cam.from[k]) * e
    }
    return cam.t < 1
  }
  const tz = cam.cur.tz + (goal.tz - cam.cur.tz) * Math.min(1, dt * PAN_EASE)
  Object.assign(cam.cur, goal, { tz })
  return Math.abs(goal.tz - tz) > PAN_SETTLED
}

/** Begins a move from where the camera is now (`cam.cur`). */
export function startMove(cam) {
  Object.assign(cam.from, cam.cur)
  cam.t = 0
}

/**
 * What a tap does. `hit` is `{ id, shelf }`: the case under the finger (a
 * direct hit, or the nearest within reach) and whether the finger is on the
 * bookcase at all.
 *
 *  - something is shown: put it all back (`close`);
 *  - the room view, on the bookcase, on a phone: step up to the shelf (`browse`,
 *    looking at the case if there is one);
 *  - a case already pulled out: show it; another case: pull it out;
 *  - elsewhere: put the pulled case back.
 *
 * @param {{ staged: boolean, view: 'room'|'shelf', pulledId: *, selectedId: *,
 *   hit: { id: *, shelf: boolean } }} input
 * @returns {{ type: 'close'|'browse'|'show'|'pull'|'putback'|'none', id?: * }}
 */
export function tapAction({ staged, view, pulledId, selectedId, hit }) {
  if (selectedId != null) return { type: 'close' }
  if (staged && view === 'room' && hit.shelf)
    return { type: 'browse', id: hit.id }
  if (hit.id != null) {
    return pulledId === hit.id
      ? { type: 'show', id: hit.id }
      : { type: 'pull', id: hit.id }
  }
  return pulledId != null ? { type: 'putback' } : { type: 'none' }
}

/**
 * The case nearest a tap, in screen space, within `radius` px; null if none.
 * A spine is a few px wide on a phone, so a tap that misses every case takes
 * the nearest one.
 *
 * @param {Array<{ id: *, x: number, y: number }>} points Case centres in px.
 * @param {{ x: number, y: number }} tap
 * @param {number} radius
 */
export function nearestCase(points, tap, radius) {
  let best = null
  let bestDist = radius
  for (const p of points) {
    const d = Math.hypot(p.x - tap.x, p.y - tap.y)
    if (d <= bestDist) {
      bestDist = d
      best = p.id
    }
  }
  return best
}

/**
 * The game Previous or Next lands on: the neighbour of `fromId` in `order`
 * among the matched games (a search dims the rest and they cannot be pulled),
 * wrapping at the ends. With no `fromId`, the first (Next) or last (Previous).
 *
 * @param {Array<{ id: * }>} order Every game, in shelf order.
 * @param {Set<*>|null} matched Lit ids, or null for all.
 * @param {*} fromId
 * @param {1|-1} dir
 * @param {{ shelfZ: number, entries: Array }|null} [plan] When given, the
 *   Playing game on the easel (`row < 0`) is skipped: the shelf view cannot
 *   follow it, so the bar steps only through cases on the planks.
 * @returns {*} An id, or null when no game is matched.
 */
export function stepId(order, matched, fromId, dir, plan = null) {
  const ids = order
    .map((item) => item.id)
    .filter((id) => matched == null || matched.has(id))
    .filter((id) => plan == null || caseZ(plan, id) != null)
  if (ids.length === 0) return null
  const at = ids.indexOf(fromId)
  if (at < 0) return dir > 0 ? ids[0] : ids[ids.length - 1]
  return ids[(at + dir + ids.length) % ids.length]
}

/**
 * Whether a case at world `z` is far enough from the frame's middle that the
 * shelf view should slide to it.
 */
export function needsFollow(panZ, z) {
  return Math.abs(z - panZ) > SHELF_VIEW.halfW * 0.62
}

/** The phone's "Want list" button: its width, its height (a 44 px target), and the room kept clear above it for the stage button. */
export const WANT_TAP = { w: 120, h: 44, margin: 8, clearTop: 60 }

/**
 * Where the phone's Want list button goes, from the want box's projected
 * place: centred over the top of the box, its bottom edge a few pixels above
 * it, and kept inside the stage (clear of its top-right "Browse the shelf"
 * button). Pixels in the stage's own frame; `x` is the button's centre and
 * `y` its bottom edge.
 *
 * @param {{ x: number, y: number }} point The box's top, projected to the stage's pixels.
 * @param {{ width: number, height: number }} size The stage's size.
 */
export function wantTapPlace(point, size) {
  const { w, h, margin, clearTop } = WANT_TAP
  const x = Math.min(
    Math.max(point.x, w / 2 + margin),
    Math.max(w / 2 + margin, size.width - w / 2 - margin),
  )
  const y = Math.min(
    Math.max(point.y - 6, clearTop + h),
    Math.max(clearTop + h, size.height - margin),
  )
  return { x, y }
}
