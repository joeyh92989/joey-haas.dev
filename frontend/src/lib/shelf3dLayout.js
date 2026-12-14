// @ts-check
/**
 * Bookcase layout for the 3D shelf: which case shape each game gets and where
 * it stands.
 *
 * Pure and deterministic: no `three`, no React, so it runs in jsdom tests and
 * can be reused by hover and selection code. Units: 1 world unit = 10 cm. The
 * bookcase is centred on x = 0 with its front plane at z = 0; the floor of the
 * lowest plank is y = 0 and the first row is the top one, at eye level.
 */

/** Plank (shelf board) thickness in world units. */
const PLANK = 0.08
/** Empty height between the top of a case and the plank above it. */
const CLEARANCE = 0.18
/**
 * Cases rest this far above their plank so the outline hull (0.028) clears
 * it; the same inset #712 uses.
 */
const LIFT = 0.03
/**
 * z of the back of every case. The backplate's front face is 0.04 behind
 * (backplate centre -1.95), so hulls do not poke through it.
 */
const BACK_Z = -1.9
/** Plank depth: from the case backs (z -1.9) to z 0.1, past the deepest case. */
const PLANK_DEPTH = 2.0
/** Vertical field of view (degrees) of the scene's camera and the presets. */
export const CAMERA_FOV = 24
/** How far above a framed region's centre the eye sits (world units). */
export const EYE_RISE = 0.6
/** Distance margin around a framed region. */
const CAMERA_MARGIN = 1.1
/** z of the plank centres: the point the cameras look at. */
const CENTER_Z = BACK_Z + PLANK_DEPTH / 2
/** Margin added around the framed region, in world units. */
const CAMERA_PAD = 0.3
/** Smallest framed height, so a single case does not fill the screen. */
const CAMERA_MIN_HEIGHT = 2.4

/**
 * Case shapes: `size` is [thickness (x), height (y), depth (z)].
 *
 * @type {Record<'switch'|'n64'|'disc'|'default', { size: [number, number, number] }>}
 */
export const SHAPES = {
  switch: { size: [0.11, 1.72, 1.05] },
  n64: { size: [0.34, 1.28, 1.85] },
  disc: { size: [0.15, 1.7, 1.35] },
  default: { size: [0.15, 1.7, 1.35] },
}

const DISC_PLATFORM = /^(playstation|xbox|wii|nintendo gamecube|gamecube)/i

/**
 * The case shape for a game: Switch and Switch 2 get the slim card case, the
 * Nintendo 64 gets its big box, anything on a disc gets a disc case, and the
 * rest (including no platform) the default.
 *
 * @param {{ platform?: string|null, disc_format?: string|null }} item
 * @returns {'switch'|'n64'|'disc'|'default'}
 */
export function shapeFor(item) {
  const platform = item?.platform ?? ''
  if (platform.startsWith('Nintendo Switch')) return 'switch'
  if (platform === 'Nintendo 64') return 'n64'
  if (item?.disc_format || DISC_PLATFORM.test(platform)) return 'disc'
  return 'default'
}

const round = (n) => Math.round(n * 1e6) / 1e6

/**
 * A camera that frames the box [minX, maxX] x [minY, maxY] on the front plane
 * for a canvas of `aspect`: the scene's own fit (`FitCamera`), with its fov,
 * margin and eye rise.
 */
function frame(minX, maxX, minY, maxY, aspect) {
  const height = Math.max(maxY - minY + CAMERA_PAD * 2, CAMERA_MIN_HEIGHT)
  const width = maxX - minX + CAMERA_PAD * 2
  const t = Math.tan((CAMERA_FOV * Math.PI) / 360)
  const distance =
    Math.max(height / 2 / t, width / 2 / (t * aspect)) * CAMERA_MARGIN +
    PLANK_DEPTH / 2
  const cx = round((minX + maxX) / 2)
  const cy = round((minY + maxY) / 2)
  return {
    position: [cx, round(cy + EYE_RISE), round(CENTER_Z + distance)],
    target: [cx, cy, CENTER_Z],
  }
}

/** Narrowest and widest row the layout picks on its own, in world units. */
const MIN_ROW_WIDTH = 2.6
const MAX_ROW_WIDTH = 12
/** Side boards add this much to the framed width (two boards of 0.1). */
const SIDES = 0.2

/** Row pitch: the tallest case, a plank and the clearance above the cases. */
const PITCH =
  Math.max(...Object.values(SHAPES).map((s) => s.size[1])) + PLANK + CLEARANCE

/** Assign each item a row and a left offset in it for a given row width. */
function place(items, rowWidth, gap) {
  const placed = []
  let row = 0
  let cursor = 0
  items.forEach((it, index) => {
    const shape = shapeFor(it)
    const size = SHAPES[shape].size
    const lead = cursor === 0 ? 0 : gap
    if (cursor > 0 && cursor + lead + size[0] > rowWidth + 1e-9) {
      row += 1
      cursor = 0
    }
    const left = cursor === 0 ? 0 : cursor + gap
    placed.push({ it, index, row, shape, size, left })
    cursor = left + size[0]
  })
  return { placed, rows: Math.max(1, row + 1) }
}

/**
 * The row width (0.1 steps within the clamp) whose framed width/height is
 * closest to `aspect`; the smaller width wins a tie. Rows are whole numbers,
 * so the closed form sqrt(aspect * pitch * total thickness) is only the
 * neighbourhood: scanning is cheap and exact.
 */
function chooseRowWidth(items, aspect, gap) {
  let best = MIN_ROW_WIDTH
  let bestMiss = Infinity
  for (let w = MIN_ROW_WIDTH; w <= MAX_ROW_WIDTH + 1e-9; w += 0.1) {
    const width = round(w)
    const { rows } = place(items, width, gap)
    const miss = Math.abs(Math.log((width + SIDES) / (rows * PITCH) / aspect))
    if (miss < bestMiss - 1e-9) {
      best = width
      bestMiss = miss
    }
  }
  return best
}

/**
 * Lay games out on the bookcase.
 *
 * Rows fill left to right in list order until the next case would pass
 * `rowWidth`, then a new row starts below. Cases stand on their plank with
 * their backs aligned, so deeper cases jut forward. Without a `rowWidth`, the
 * width is chosen (2.6 to 12 units) so the whole case, sides included, is as
 * close to `aspect` (width / height) as whole rows allow; a short list stays
 * at the minimum width, on one row.
 *
 * @param {Array<object>} items Games, in display order.
 * @param {{ aspect?: number, rowWidth?: number, gap?: number }} [options]
 *   `aspect` defaults to 4/3; with a `rowWidth` it no longer shapes the
 *   layout but still sets the cameras' fit.
 * @returns {{
 *   slots: Array<{ id: *, index: number, row: number, shape: string,
 *     size: number[], position: number[] }>,
 *   planks: Array<{ row: number, position: number[], size: number[] }>,
 *   rows: number,
 *   bounds: { width: number, height: number },
 *   cameras: Record<'all'|'playing'|'favorites',
 *     { position: number[], target: number[] }>,
 * }}
 */
export function layoutShelf(
  items,
  { aspect = 4 / 3, rowWidth: given, gap = 0.012 } = {},
) {
  const pitch = PITCH
  const rowWidth = given ?? chooseRowWidth(items, aspect, gap)
  const { placed, rows } = place(items, rowWidth, gap)
  const plankTop = (r) => (rows - 1 - r) * pitch + PLANK

  const slots = placed.map(({ it, index, row: r, shape, size, left }) => ({
    id: it.id,
    index,
    row: r,
    shape,
    size: [...size],
    position: [
      round(-rowWidth / 2 + left + size[0] / 2),
      round(plankTop(r) + LIFT + size[1] / 2),
      round(BACK_Z + size[2] / 2),
    ],
  }))

  const planks = Array.from({ length: rows }, (_, r) => ({
    row: r,
    position: [
      0,
      round(plankTop(r) - PLANK / 2),
      round(BACK_Z + PLANK_DEPTH / 2),
    ],
    size: [rowWidth, PLANK, PLANK_DEPTH],
  }))

  const bounds = { width: rowWidth, height: round(rows * pitch) }

  const frameSlots = (list) => {
    if (!list.length) return null
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const s of list) {
      minX = Math.min(minX, s.position[0] - s.size[0] / 2)
      maxX = Math.max(maxX, s.position[0] + s.size[0] / 2)
      minY = Math.min(minY, s.position[1] - s.size[1] / 2)
      maxY = Math.max(maxY, s.position[1] + s.size[1] / 2)
    }
    return frame(minX, maxX, minY, maxY, aspect)
  }

  const all = frame(-rowWidth / 2, rowWidth / 2, 0, bounds.height, aspect)
  const subset = (pred) =>
    frameSlots(slots.filter((_, i) => pred(placed[i].it))) ?? all

  return {
    slots,
    planks,
    rows,
    bounds,
    cameras: {
      all,
      playing: subset((it) => it.status === 'active'),
      favorites: subset((it) => Boolean(it.favorite)),
    },
  }
}
