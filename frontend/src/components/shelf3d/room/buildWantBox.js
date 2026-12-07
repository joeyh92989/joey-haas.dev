import * as THREE from 'three'
import { createKit, xf } from './buildProps.js'
import { WANT_AT } from './targets.js'
import { createTracker, makeCanvas } from './tracker.js'

/**
 * The want box (#765, T6): a wooden crate on the floor at the rug's near right
 * corner, turned to the camera, with three bays of cases standing behind tab
 * cards ("Out now", "Preorders", "Later"). It is the list of games I want and
 * do not own, as a thing in the room. The mockup's `props.js` crate, with the
 * cases' covers left out (the list in the panel has them).
 *
 * Three draw calls: the crate's wood (one merged mesh, vertex colours), the
 * cases (one `InstancedMesh`) and the tabs (one merged mesh on one small
 * canvas atlas). About 370 triangles at most. Nothing here is a pick target
 * (a no-op `raycast`); the hit proxy `want` in `hitProxies.js` is.
 */

/** The three bays, left to right, with the `/api/public/next` group each stands for. */
export const WANT_BAYS = [
  { key: 'buy_now', label: 'Out now' },
  { key: 'preorders', label: 'Preorders' },
  { key: 'later', label: 'Later' },
]

/** Cases drawn per bay, at most. */
export const MAX_PER_BAY = 7
/** Cases drawn per bay before the numbers arrive. */
const DEFAULT_PER_BAY = 3

const BAY = 1.16
const DEPTH = 1.25
const LENGTH = WANT_BAYS.length * BAY + 0.16
const HEIGHT = 0.95
const T = 0.07
const CASE = { w: 0.11, h: 1.72, d: 1.05, pitch: 0.125, lean: 0.1 }
const TAB = { w: 1.0, h: 0.5 }
/** The crate's top, with the tab cards standing over the cases. */
const TOP = T + CASE.h + 0.12 + TAB.h / 2

const X0 = -DEPTH / 2
const X1 = DEPTH / 2
const Z0 = -LENGTH / 2

/** Each tab's slice of the atlas, in canvas pixels. */
const TAB_PX = { w: 256, h: 128 }

/** Case plastic: pale greys and creams, so the bay reads as a row of boxes. */
const CASE_COLOURS = [0xd9dde0, 0xc9ced0, 0xe6e1d3, 0xc3d2d8, 0xd4d0dc]

/** Moves a point from the box's own frame to the room's. */
function toWorld(x, y, z) {
  const c = Math.cos(WANT_AT.yaw)
  const s = Math.sin(WANT_AT.yaw)
  return [WANT_AT.x + x * c + z * s, y, WANT_AT.z - x * s + z * c]
}

/**
 * The box's bounds in the room, `[x0, y0, z0, x1, y1, z1]`: the turned crate's
 * footprint squared off, and its height with the tabs. The hit proxy's box.
 */
export function wantBounds() {
  const c = Math.abs(Math.cos(WANT_AT.yaw))
  const s = Math.abs(Math.sin(WANT_AT.yaw))
  const hx = (DEPTH * c + LENGTH * s) / 2
  const hz = (DEPTH * s + LENGTH * c) / 2
  return [
    WANT_AT.x - hx,
    0,
    WANT_AT.z - hz,
    WANT_AT.x + hx,
    TOP,
    WANT_AT.z + hz,
  ]
}

/** The point over the box the phone's "Want list" button hangs from: the middle of its top. */
export function wantAnchor() {
  return toWorld(0, TOP, 0)
}

/** The cases a bay shows for `n` games: none for none, else at most `MAX_PER_BAY`. */
const shown = (n) => Math.max(0, Math.min(MAX_PER_BAY, n))

/** Per-bay case counts from the group sizes (`{ buy_now, preorders, later }`), or the defaults. */
function perBay(counts) {
  return WANT_BAYS.map(({ key }) =>
    counts ? shown(counts[key] ?? 0) : DEFAULT_PER_BAY,
  )
}

/** Where a bay's tab card stands: behind its last case. */
const tabX = (n) => X0 + T + 0.1 + n * CASE.pitch + 0.05
const bayZ = (b) => Z0 + 0.08 + BAY / 2 + b * BAY

/**
 * Paints the three tabs on the atlas: a cream card per bay with its name left
 * and its game count right (a dash before the numbers arrive).
 */
export function paintTabs(context, counts) {
  const g = context
  WANT_BAYS.forEach(({ key, label }, i) => {
    const y = i * TAB_PX.h
    g.fillStyle = '#f6efd9'
    g.fillRect(0, y, TAB_PX.w, TAB_PX.h)
    g.fillStyle = '#2a2622'
    g.textBaseline = 'middle'
    g.textAlign = 'left'
    g.font = `600 ${TAB_PX.h * 0.3}px Inter, system-ui, sans-serif`
    g.fillText(label, TAB_PX.w * 0.06, y + TAB_PX.h * 0.5)
    g.textAlign = 'right'
    g.font = `500 ${TAB_PX.h * 0.24}px "JetBrains Mono", ui-monospace, monospace`
    const n = counts?.[key]
    g.fillText(
      n != null ? String(n) : '–',
      TAB_PX.w * 0.95,
      y + TAB_PX.h * 0.52,
    )
  })
}

/**
 * Builds the want box. `setCounts({ buy_now, preorders, later })` restacks the
 * cases (up to seven a bay), moves each tab behind its last case and repaints
 * the tab numbers, with no new draw call; it returns false and does nothing
 * when the numbers are the ones already drawn.
 *
 * @param {{ counts?: Record<string, number>|null }} [options]
 * @returns {{ group: THREE.Group, setCounts: (counts: Record<string, number>|null) => boolean, triangles: () => number, dispose: () => void }}
 */
export function buildWantBox({ counts = null } = {}) {
  const track = createTracker()
  const group = new THREE.Group()
  group.name = 'wantBox'

  // The crate: a floor and two slatted boards a side, one mesh, two woods.
  const kit = createKit(track)
  const wood = { color: 0xc79a5e, rough: 0.8 }
  const woodDark = { color: 0xa67a45, rough: 0.8 }
  const box = (w, h, d, spec, x, y, z) =>
    kit.add(new THREE.BoxGeometry(w, h, d), spec, xf(x, y, z))
  box(DEPTH, T, LENGTH, woodDark, 0, T / 2, 0)
  for (const [y, h] of [
    [0.22, 0.3],
    [HEIGHT - 0.17, 0.3],
  ]) {
    box(T, h, LENGTH, wood, X0 + T / 2, y, 0)
    box(T, h, LENGTH, wood, X1 - T / 2, y, 0)
    box(DEPTH, h, T, wood, 0, y, Z0 + T / 2)
    box(DEPTH, h, T, wood, 0, y, Z0 + LENGTH - T / 2)
  }
  const [crate] = kit.build(group)
  crate.name = 'wantWood'

  // The cases: one instanced mesh for the most the bays can hold.
  const caseMaterial = track.material(
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }),
  )
  const cases = track.instanced(
    new THREE.InstancedMesh(
      track.geometry(new THREE.BoxGeometry(CASE.w, CASE.h, CASE.d)),
      caseMaterial,
      WANT_BAYS.length * MAX_PER_BAY,
    ),
  )
  cases.name = 'wantCases'
  cases.castShadow = cases.receiveShadow = true
  cases.raycast = () => {}
  const color = new THREE.Color()
  for (let i = 0; i < cases.instanceMatrix.count; i++) {
    cases.setColorAt(i, color.set(CASE_COLOURS[i % CASE_COLOURS.length]))
  }
  cases.instanceColor.needsUpdate = true
  group.add(cases)

  // The tabs: three upright cards facing -x (the room's camera), one geometry
  // whose positions `setCounts` rewrites, on one atlas.
  const tabGeometry = track.geometry(new THREE.BufferGeometry())
  const position = new THREE.BufferAttribute(new Float32Array(4 * 3 * 3), 3)
  const uv = new Float32Array(4 * 3 * 2)
  const normal = new Float32Array(4 * 3 * 3)
  const index = []
  WANT_BAYS.forEach((_, i) => {
    const v1 = 1 - i / WANT_BAYS.length
    const v0 = 1 - (i + 1) / WANT_BAYS.length
    uv.set([0, v0, 1, v0, 1, v1, 0, v1], i * 8)
    for (let k = 0; k < 4; k++) normal.set([-1, 0, 0], (i * 4 + k) * 3)
    const a = i * 4
    index.push(a, a + 1, a + 2, a, a + 2, a + 3)
  })
  tabGeometry.setAttribute('position', position)
  tabGeometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  tabGeometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  tabGeometry.setIndex(index)
  const { canvas, context } = makeCanvas(TAB_PX.w, TAB_PX.h * WANT_BAYS.length)
  const atlas = track.canvasTexture(canvas)
  const tabs = new THREE.Mesh(
    tabGeometry,
    track.material(
      new THREE.MeshStandardMaterial({
        map: atlas,
        roughness: 0.9,
        side: THREE.DoubleSide,
      }),
    ),
  )
  tabs.name = 'wantTabs'
  tabs.castShadow = tabs.receiveShadow = true
  tabs.raycast = () => {}
  tabs.frustumCulled = false
  group.add(tabs)

  group.position.set(WANT_AT.x, 0, WANT_AT.z)
  group.rotation.y = WANT_AT.yaw

  const matrix = new THREE.Matrix4()
  const quaternion = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, 0, CASE.lean),
  )
  const one = new THREE.Vector3(1, 1, 1)
  const place = new THREE.Vector3()
  let key = null
  const apply = (next) => {
    const per = perBay(next)
    let i = 0
    per.forEach((n, b) => {
      for (let k = 0; k < n; k++) {
        place.set(X0 + T + 0.1 + k * CASE.pitch, T + CASE.h / 2, bayZ(b))
        cases.setMatrixAt(i++, matrix.compose(place, quaternion, one))
      }
      const x = tabX(n)
      const y = T + CASE.h + 0.12
      const z = bayZ(b)
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]
      corners.forEach(([cz, cy], k) =>
        position.setXYZ(
          b * 4 + k,
          x,
          y + (cy * TAB.h) / 2,
          z + (cz * TAB.w) / 2,
        ),
      )
    })
    cases.count = i
    cases.instanceMatrix.needsUpdate = true
    position.needsUpdate = true
    tabGeometry.computeBoundingSphere()
    if (context) {
      paintTabs(context, next)
      atlas.needsUpdate = true
    }
  }
  apply(counts)
  key = JSON.stringify(counts)

  return {
    group,
    setCounts(next) {
      const nextKey = JSON.stringify(next ?? null)
      if (nextKey === key) return false
      key = nextKey
      apply(next)
      return true
    },
    triangles() {
      const count = (g) =>
        (g.index ? g.index.count : g.attributes.position.count) / 3
      return (
        count(crate.geometry) +
        count(cases.geometry) * cases.count +
        count(tabGeometry)
      )
    },
    dispose() {
      track.dispose()
    },
  }
}
