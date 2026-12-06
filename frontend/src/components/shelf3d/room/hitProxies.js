import * as THREE from 'three'
import { shelfBounds } from './stages.js'

/**
 * The invisible boxes the pointer hits in the whole-room view (#757): one per
 * prop and one per span of each bookcase section. Props stay unpickable
 * themselves (their meshes have a no-op `raycast`); a proxy stands over each so
 * a hover can name it and a click can zoom to it.
 *
 * A proxy is a mesh with `visible = false`: three's raycaster does not look at
 * `visible`, so it is hit, and the renderer never draws it, which keeps the
 * draw calls and triangles where they were (a test pins both). The only thing
 * drawn is the hover cue, `buildBrackets`: corner brackets in one line mesh.
 *
 * Pure numbers up to `buildHitProxies`; boxes are `[x0, y0, z0, x1, y1, z1]` in
 * the room's world units (1 = 10 cm).
 */

/** The props' boxes, from the mockup's `engine.js`. The snow scene follows the plan. */
export const PROP_BOXES = {
  // The CRT and the TV stand's top; the dock's own box takes the left end.
  tv: [1.9, 4.5, 0.4, 6.6, 9.3, 4.3],
  n64: [3.0, 0, 4.6, 6.1, 1.4, 7.3],
  dock: [-0.5, 4.5, 2.4, 1.9, 6.2, 4.0],
  rug: [-2.2, 0, 4.8, 3.0, 1.3, 8.1],
  // The tally board (`TALLY_BOARD`'s face, a little deep): on the right wall.
  board: [10.67, 2.45, 11.2, 10.97, 4.35, 13.8],
}

/** A section's box starts this far in front of the cases' fronts, and is this deep. */
const FRONT_PAD = 0.1
const SECTION_DEPTH = 2.3
/** The snow scene's box: this far in front of the bookcase's front, this tall. */
const HOTH_X = [0.1, 2.3]
const HOTH_H = 2.7
/** A case is at most this tall. */
const CASE_H = 1.8

/**
 * The proxies for a bookcase plan and its sections: `[{ id, boxes }]`, props
 * first. A section has one box per shelf it stands on. The snow scene's box
 * stops short of the Playing game's easel, which stays a hover and click target
 * of its own.
 *
 * @param {object|null} plan `planBookcase`'s result, or null before it is built.
 * @param {Array<{ id: string, spans: Array<{ row: number, z0: number, z1: number }> }>} sections
 * @returns {Array<{ id: string, boxes: number[][] }>}
 */
export function proxyEntries(plan, sections = []) {
  const out = Object.entries(PROP_BOXES).map(([id, box]) => ({
    id,
    boxes: [box],
  }))
  if (!plan) return out
  const { frontX, z0, z1 } = shelfBounds(plan)
  const hothZ1 = plan.playingId == null ? z1 : plan.shelfZ + plan.easel.x - 0.1
  out.push({
    id: 'hoth',
    boxes: [
      [
        frontX + HOTH_X[0],
        plan.shelfH,
        z0,
        frontX + HOTH_X[1],
        plan.shelfH + HOTH_H,
        hothZ1,
      ],
    ],
  })
  for (const section of sections) {
    out.push({
      id: section.id,
      boxes: section.spans.map((span) => [
        frontX - FRONT_PAD,
        plan.plankTop[span.row] - 0.05,
        span.z0,
        frontX - FRONT_PAD + SECTION_DEPTH,
        plan.plankTop[span.row] + CASE_H,
        span.z1,
      ]),
    })
  }
  return out
}

/** The box that holds all of `boxes`. */
export function unionBox(boxes) {
  const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (const b of boxes) {
    for (let i = 0; i < 3; i++) {
      out[i] = Math.min(out[i], b[i])
      out[i + 3] = Math.max(out[i + 3], b[i + 3])
    }
  }
  return out
}

/** Bracket arm length: a quarter of the smallest side, between 0.2 and 0.7. */
function armOf(box) {
  const sides = [box[3] - box[0], box[4] - box[1], box[5] - box[2]]
  return Math.min(0.7, Math.max(0.2, Math.min(...sides) * 0.25))
}

/** Segments per cue: three arms at each of the eight corners. */
export const BRACKET_SEGMENTS = 24

/** Offsets (y, z) of the cue's line passes, in room units. */
export const BRACKET_PASSES = [
  [0, 0],
  [0.05, 0],
  [0, 0.05],
  [0.05, 0.05],
]

/**
 * Writes a box's corner brackets into `out` (a `Float32Array` of
 * `BRACKET_SEGMENTS * 6` numbers): at each corner, one arm along each axis.
 */
export function bracketPositions(
  box,
  out = new Float32Array(BRACKET_SEGMENTS * 6),
) {
  const arm = armOf(box)
  let n = 0
  for (const x of [0, 3]) {
    for (const y of [1, 4]) {
      for (const z of [2, 5]) {
        const corner = [box[x], box[y], box[z]]
        const sx = x === 0 ? 1 : -1
        const sy = y === 1 ? 1 : -1
        const sz = z === 2 ? 1 : -1
        for (const end of [
          [corner[0] + sx * arm, corner[1], corner[2]],
          [corner[0], corner[1] + sy * arm, corner[2]],
          [corner[0], corner[1], corner[2] + sz * arm],
        ]) {
          out.set(corner, n)
          out.set(end, n + 3)
          n += 6
        }
      }
    }
  }
  return out
}

/**
 * Builds the proxy meshes into `group`: one invisible box mesh per box, each
 * with `userData.proxyId`. Returns `{ meshes, dispose }`; `dispose` takes them
 * out of the group and frees the shared geometry and material.
 *
 * @param {Array<{ id: string, boxes: number[][] }>} entries
 * @param {THREE.Group} group
 */
export function buildHitProxies(entries, group) {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
  })
  const meshes = []
  for (const { id, boxes } of entries) {
    for (const b of boxes) {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.visible = false
      mesh.name = `hit-${id}`
      mesh.userData.proxyId = id
      mesh.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2)
      mesh.scale.set(b[3] - b[0], b[4] - b[1], b[5] - b[2])
      mesh.updateMatrixWorld()
      group.add(mesh)
      meshes.push(mesh)
    }
  }
  return {
    meshes,
    dispose() {
      for (const mesh of meshes) group.remove(mesh)
      geometry.dispose()
      material.dispose()
    },
  }
}

/** The proxy id a raycast hit belongs to, or null. */
export const proxyIdOf = (object) => object?.userData?.proxyId ?? null

/**
 * The hover cue: one line mesh of corner brackets, drawn on top of the room
 * (no depth test), hidden until `show` puts it on a box. One draw call while
 * visible, none otherwise.
 *
 * @param {number|string} [color]
 */
export function buildBrackets(color = 0xffd84a) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array(BRACKET_SEGMENTS * 6 * BRACKET_PASSES.length),
      3,
    ),
  )
  // A GL line is one pixel wide whatever `linewidth` says, so the brackets are
  // drawn four times, a hair apart, to read as a line about 3 px thick.
  const material = new THREE.LineBasicMaterial({
    color,
    depthTest: false,
    toneMapped: false,
  })
  const lines = new THREE.LineSegments(geometry, material)
  lines.name = 'hit-cue'
  lines.renderOrder = 999
  lines.frustumCulled = false
  lines.visible = false
  lines.raycast = () => {}
  const one = new Float32Array(BRACKET_SEGMENTS * 6)
  return {
    lines,
    show(box) {
      const position = geometry.getAttribute('position')
      bracketPositions(box, one)
      BRACKET_PASSES.forEach(([dy, dz], pass) => {
        const base = pass * one.length
        for (let i = 0; i < one.length; i += 3) {
          position.array[base + i] = one[i]
          position.array[base + i + 1] = one[i + 1] + dy
          position.array[base + i + 2] = one[i + 2] + dz
        }
      })
      position.needsUpdate = true
      lines.visible = true
    },
    hide() {
      lines.visible = false
    },
    setColor(next) {
      material.color.set(next)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}

/** Pointer travel (px, down to up) above which a click is a drag. */
const DRAG_PX = 4
/** The label's gap from the pointer, px. */
const LABEL_GAP = 14

/**
 * The proxies' pointer handlers (R3F events), kept out of the component so
 * they test without a canvas. The nearest proxy takes the event
 * (`stopPropagation`), so nothing behind it is hovered or picked. A hover
 * shows the cue and the label (an element written directly, not React state)
 * and sets the pointer cursor; a click clears them and calls `onTarget`, a
 * drag (`delta` over 4 px) does nothing.
 *
 * @param {object} options
 * @param {ReturnType<typeof buildBrackets>} options.cue
 * @param {Map<string, number[]>} options.boxes The cue's box by proxy id.
 * @param {Record<string, string>} options.labels
 * @param {() => HTMLElement|null} options.getLabel
 * @param {() => void} options.invalidate
 * @param {(id: string) => void} options.onTarget
 */
export function createProxyHandlers({
  cue,
  boxes,
  labels,
  getLabel,
  invalidate,
  onTarget,
}) {
  let hovered = null
  // Counts pointer moves over a proxy, so a deferred "out" can tell whether
  // the pointer is still on one.
  let moves = 0
  const clear = () => {
    hovered = null
    cue.hide()
    document.body.style.cursor = ''
    const el = getLabel()
    if (el) el.style.display = 'none'
    invalidate()
  }
  return {
    clear,
    onPointerMove(e) {
      const id = proxyIdOf(e.object)
      if (id == null) return
      e.stopPropagation()
      moves += 1
      const el = getLabel()
      if (hovered !== id) {
        hovered = id
        cue.show(boxes.get(id))
        document.body.style.cursor = 'pointer'
        invalidate()
      }
      if (el) {
        // Written whenever it differs: a count that changes under a resting
        // pointer shows on the next move.
        const text = labels[id] ?? ''
        if (el.textContent !== text) el.textContent = text
        el.style.display = 'block'
        const { offsetX, offsetY } = e.nativeEvent
        const stage = el.parentElement
        const w = el.offsetWidth
        const h = el.offsetHeight
        // Beside the pointer, or on its other side at the stage's right or
        // bottom edge.
        const x =
          stage && offsetX + LABEL_GAP + w > stage.clientWidth
            ? Math.max(0, offsetX - LABEL_GAP - w)
            : offsetX + LABEL_GAP
        const y =
          stage && offsetY + LABEL_GAP + h > stage.clientHeight
            ? Math.max(0, offsetY - LABEL_GAP - h)
            : offsetY + LABEL_GAP
        el.style.transform = `translate(${x}px, ${y}px)`
      }
    },
    // R3F sends an "out" whenever the ray's hit changes face, also while the
    // pointer is still over the box, and the next move follows in the same
    // event. So an "out" clears only if no move over a proxy came after it.
    onPointerOut() {
      const seen = moves
      queueMicrotask(() => {
        if (moves === seen) clear()
      })
    },
    onClick(e) {
      const id = proxyIdOf(e.object)
      if (id == null) return
      e.stopPropagation()
      if (e.delta > DRAG_PX) return
      clear()
      onTarget(id)
    },
  }
}
