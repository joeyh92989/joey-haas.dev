import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { SHAPES, shapeFor } from '../../../lib/shelf3dLayout.js'
import { hashId } from '../../../lib/roomCaseArt.js'
import { RX } from './buildShell.js'
import { createTracker, rng } from './tracker.js'

/** Bookcase proportions, from the mockup (1 unit = 10 cm). */
export const PLANK = 0.2
export const GAP = 0.012
export const DEPTH = 2.2
export const SIDE = 0.24
export const PLINTH = 0.5
/** Row pitch: the tallest case (1.72), a plank and the clearance above. */
export const PITCH = 1.72 + PLANK + 0.26
/** z (in the bookcase's own frame) of the cases' fronts. */
export const FRONT_Z = DEPTH - 0.07
/** The bookcase always has this many rows, however few games there are. */
export const MIN_ROWS = 3
/** The narrowest the shelves go; they grow until all games fit in three rows. */
const MIN_WIDTH = 7.0
/** x of the bookcase's frame: against the right wall, facing -x. */
export const SHELF_X = RX - 0.16

/**
 * The case kind for a game: `switch2` for a Switch 2 game, `switch`, `n64`,
 * or `disc` for anything else (a keep case).
 *
 * @param {{ platform?: string|null, disc_format?: string|null }} item
 * @returns {'switch'|'switch2'|'n64'|'disc'}
 */
export function kindOf(item) {
  const shape = shapeFor(item)
  if (shape === 'switch') {
    return (item?.platform ?? '').includes('Switch 2') ? 'switch2' : 'switch'
  }
  return shape === 'n64' ? 'n64' : 'disc'
}

/** The box size `[thickness (x), height (y), depth (z)]` of a case kind. */
export function sizeOf(kind) {
  const shape = kind === 'switch2' ? 'switch' : kind
  return SHAPES[shape in SHAPES ? shape : 'disc'].size
}

/**
 * The bookcase's z in the room (the mockup's `SHELF_ZC`): its near side stays
 * 2.7 from the back wall, so a wider bookcase reaches further into the room.
 * Story #747 hard-coded 6.94 for a width of about 8.
 *
 * @param {number} width The usable shelf width (between the sides).
 * @returns {number}
 */
export function bookcaseZ(width) {
  return 2.7 + (width + SIDE * 2) / 2
}

/** Row and left offset of each game for a given shelf width. */
function arrange(items, width) {
  const placed = []
  let row = 0
  let cursor = 0
  for (const item of items) {
    const kind = kindOf(item)
    const size = sizeOf(kind)
    if (cursor > 0 && cursor + GAP + size[0] > width + 1e-9) {
      row += 1
      cursor = 0
    }
    const left = cursor === 0 ? 0 : cursor + GAP
    placed.push({ item, kind, size, row, left })
    cursor = left + size[0]
  }
  return { placed, rows: row + 1 }
}

/**
 * Where everything stands. Pure numbers: no three, so it tests without WebGL.
 *
 * The Playing game (the first with status `active`) stands face-out on the
 * easel; every other game goes on the shelves in the order given, filling a
 * row left to right. The shelves are `MIN_WIDTH` wide and grow in steps of 0.1
 * until the games fit in three rows. Nothing about a case's place depends on
 * search or filters: they only dim it.
 *
 * Each entry: `{ id, item, kind, size, mode: 'stand'|'face', row, home:
 * [x, y, z], tilt, pivotX, out: [x, y, z], exposed, clip }`, in the order of
 * `items`. `home` is the case's centre in the bookcase's frame (x along the
 * shelf, y up, z toward the room); `tilt` leans the last few cases of a row
 * toward its end; `exposed` is true when the case's +x face (its cover) shows,
 * because the next case along is shorter or there is none; `clip` is the right
 * neighbour's left face and top, so a turning case can be cut where it would
 * pass through it, or null.
 *
 * @param {Array<{ id: *, platform?: string, status?: string }>} items
 */
export function planBookcase(items) {
  const playing = items.find((item) => item.status === 'active') ?? null
  const onShelf = items.filter((item) => item !== playing)
  let width = MIN_WIDTH
  while (arrange(onShelf, width).rows > MIN_ROWS) width += 0.1
  width = Math.round((width + 0.25) * 10) / 10
  const { placed } = arrange(onShelf, width)
  const rows = MIN_ROWS
  const plankTop = (r) => PLINTH + (rows - 1 - r) * PITCH + PLANK
  const shelfH = PLINTH + rows * PITCH + 0.22
  const byId = new Map()

  for (let r = 0; r < rows; r++) {
    const list = placed.filter((p) => p.row === r)
    if (!list.length) continue
    const last = list[list.length - 1]
    const free = width - (last.left + last.size[0])
    const lean = free >= 0.22 ? Math.min(0.09, (free - 0.05) / 1.8) : 0
    list.forEach((p, j) => {
      const { item, kind } = p
      const [t, h, d] = p.size
      const random = rng(hashId(item.id))
      const fromEnd = list.length - 1 - j
      const tilt = fromEnd < 3 ? lean * [1, 0.6, 0.3][fromEnd] : 0
      const x0 = -width / 2 + p.left
      const right = x0 + t
      const z =
        FRONT_Z -
        d / 2 -
        random() * 0.05 -
        (hashId(item.id) % 13 === 0 ? 0.09 : 0)
      const next = list[j + 1]
      byId.set(item.id, {
        id: item.id,
        item,
        kind,
        size: p.size,
        mode: 'stand',
        row: r,
        home: [
          right - (t / 2) * Math.cos(tilt) + (h / 2) * Math.sin(tilt),
          plankTop(r) +
            0.002 +
            (t / 2) * Math.sin(tilt) +
            (h / 2) * Math.cos(tilt),
          z,
        ],
        tilt,
        pivotX: x0,
        out: [0, 0, 1],
        exposed: !next || next.size[1] < h - 0.05,
        clip: next
          ? {
              // A leaning case's top overhangs its right edge by h sin(tilt).
              x: x0 + t + 0.004 + h * Math.sin(tilt),
              y: plankTop(r) + next.size[1] + 0.02,
            }
          : null,
      })
    })
  }

  // The easel's left edge, and its lean (radians).
  const easel = { x: width / 2 - 1.3, lean: 0.17 }
  if (playing) {
    const [t, h] = sizeOf(kindOf(playing))
    const a = easel.lean
    byId.set(playing.id, {
      id: playing.id,
      item: playing,
      kind: kindOf(playing),
      size: sizeOf(kindOf(playing)),
      mode: 'face',
      row: -1,
      home: [
        easel.x,
        shelfH + 0.07 + (h / 2) * Math.cos(a) + (t / 2) * Math.sin(a),
        FRONT_Z - 0.38 - (h / 2) * Math.sin(a),
      ],
      tilt: 0,
      pivotX: easel.x,
      out: [0, 0.3, 1],
      exposed: true,
      clip: null,
      euler: [-a, -Math.PI / 2, 0],
    })
  }

  const entries = items.map((item) => byId.get(item.id))
  return {
    width,
    rows,
    plankTop: Array.from({ length: rows }, (_, r) => plankTop(r)),
    shelfH,
    shelfZ: bookcaseZ(width),
    easel,
    playingId: playing?.id ?? null,
    entries,
  }
}

/**
 * The bookcase furniture: three planks, the sides, top, plinth and back, and
 * the easel for the Playing game. Cases are not part of it (see `RoomCases`).
 * The group sits at the room's right wall facing -x, in the frame `planBookcase`
 * uses, and is also where the cases are added.
 *
 * Returns `{ group, dispose }`.
 *
 * @param {ReturnType<typeof planBookcase>} plan
 * @param {THREE.Group} [group] An existing group to fill (R3F mounts it as a
 *   `primitive` before the effect builds into it).
 */
export function buildBookcase(plan, group = new THREE.Group()) {
  const track = createTracker()
  group.name = 'bookcase'
  group.position.set(SHELF_X, 0, plan.shelfZ)
  group.rotation.y = -Math.PI / 2

  const std = (color, rough) =>
    track.material(new THREE.MeshStandardMaterial({ color, roughness: rough }))
  const finish = std(0xeceaf4, 0.55)
  const back = std(0xcfcbe0, 0.8)
  const wood = std(0xd08f45, 0.55)
  const rbox = (w, h, d, material, x, y, z, r = 0.03) => {
    const mesh = new THREE.Mesh(
      track.geometry(
        new RoundedBoxGeometry(
          w,
          h,
          d,
          2,
          Math.min(r, w / 2.01, h / 2.01, d / 2.01),
        ),
      ),
      material,
    )
    mesh.castShadow = mesh.receiveShadow = true
    mesh.position.set(x, y, z)
    group.add(mesh)
    return mesh
  }

  const { width: W, shelfH } = plan
  const zc = DEPTH / 2
  plan.plankTop.forEach((top) => {
    rbox(W, PLANK, DEPTH - 0.06, finish, 0, top - PLANK / 2, zc - 0.03)
  })
  for (const s of [-1, 1]) {
    rbox(SIDE, shelfH, DEPTH, finish, s * (W / 2 + SIDE / 2), shelfH / 2, zc)
  }
  rbox(
    W + SIDE * 2 + 0.12,
    0.22,
    DEPTH + 0.08,
    finish,
    0,
    shelfH - 0.11,
    zc + 0.02,
    0.04,
  )
  rbox(W, PLINTH, 0.14, finish, 0, PLINTH / 2, DEPTH - 0.25, 0.02)
  const backing = new THREE.Mesh(
    track.geometry(new THREE.BoxGeometry(W, shelfH - 0.2, 0.06)),
    back,
  )
  backing.receiveShadow = true
  backing.position.set(0, shelfH / 2, 0.05)
  group.add(backing)

  // The easel on top: a ledge, a lip and the leaning rest the Playing game stands on.
  const { x: ex, lean } = plan.easel
  rbox(1.25, 0.06, 0.5, wood, ex, shelfH + 0.03, FRONT_Z - 0.45, 0.01)
  rbox(1.25, 0.08, 0.05, wood, ex, shelfH + 0.1, FRONT_Z - 0.24, 0.01)
  const rest = rbox(
    0.9,
    1.1,
    0.05,
    wood,
    ex,
    shelfH + 0.06 + 0.55 * Math.cos(lean),
    FRONT_Z - 0.46 - 0.55 * Math.sin(lean),
    0.01,
  )
  rest.rotation.x = -lean

  return {
    group,
    dispose() {
      group.remove(...group.children)
      track.dispose()
    },
  }
}
