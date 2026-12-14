import * as THREE from 'three'
import { wantBounds } from './buildWantBox.js'

/**
 * The invisible boxes the pointer hits in the whole-room view (#757): one per
 * prop worth a look (the TV, the console, the tally board). Props stay
 * unpickable themselves (their meshes have a no-op `raycast`); a proxy stands
 * over each so a hover can name it and a click can zoom to it. The bookcase's
 * cases are not proxied: they are hovered and clicked themselves
 * (`RoomCases`), also in the whole room. The Switch dock, the snow scene and
 * the rug are scenery, with no proxy.
 *
 * A proxy is a mesh with `visible = false`: three's raycaster does not look at
 * `visible`, so it is hit, and the renderer never draws it, which keeps the
 * draw calls and triangles where they were (a test pins both). There is no
 * drawn cue: the pointer cursor and a name label (`createLabel`) say what is
 * under the pointer.
 *
 * Pure numbers up to `buildHitProxies`; boxes are `[x0, y0, z0, x1, y1, z1]` in
 * the room's world units (1 = 10 cm).
 */

/** The props' boxes, from the mockup's `engine.js`. */
export const PROP_BOXES = {
  // The CRT and the TV stand's top.
  tv: [1.9, 4.5, 0.4, 6.6, 9.3, 4.3],
  n64: [3.0, 0, 4.6, 6.1, 1.4, 7.3],
  // The tally board (`TALLY_BOARD`'s face, a little deep): on the right wall.
  board: [10.67, 2.45, 11.2, 10.97, 4.35, 13.8],
  // The want box on the floor (`buildWantBox.js`): its turned footprint squared off.
  want: wantBounds(),
  // The bedside lamp: its shade and stem over the side table (`buildProps`).
  lamp: [-8.0, 4.1, 2.0, -4.2, 8.3, 5.9],
}

/**
 * The proxies that act in place instead of zooming: a click calls `onAction`,
 * keeps the hover and never moves the camera. They are not `targets.js` ids.
 */
export const ACTION_PROXIES = new Set(['lamp'])

/**
 * The proxies: `[{ id, boxes }]`, one per prop.
 *
 * @returns {Array<{ id: string, boxes: number[][] }>}
 */
export function proxyEntries() {
  return Object.entries(PROP_BOXES).map(([id, box]) => ({
    id,
    boxes: [box],
  }))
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

/** Pointer travel (px, down to up) above which a click is a drag. */
const DRAG_PX = 4
/** The label's gap above the pointer, px. */
const LABEL_GAP = 14

/**
 * The hover name: one small element over the stage, written directly (no React
 * state) and placed centred above the pointer, or below it near the stage's
 * top edge, clamped inside the stage. `show` and `hide` are the only calls;
 * both do nothing without an element. Used by the proxies and by the cases.
 *
 * @param {() => HTMLElement|null} getLabel The stage's label element.
 */
export function createLabel(getLabel) {
  return {
    /** Shows `text` above the pointer of the R3F event `e`. */
    show(text, e) {
      const el = getLabel()
      if (!el) return
      // Written whenever it differs: a count that changes under a resting
      // pointer shows on the next move.
      if (el.textContent !== text) el.textContent = text
      el.style.display = 'block'
      const { offsetX, offsetY } = e.nativeEvent
      const stage = el.parentElement
      const w = el.offsetWidth
      const h = el.offsetHeight
      const maxX = stage ? Math.max(0, stage.clientWidth - w) : Infinity
      const x = Math.min(maxX, Math.max(0, offsetX - w / 2))
      const above = offsetY - LABEL_GAP - h
      const y = above >= 0 ? above : offsetY + LABEL_GAP
      el.style.transform = `translate(${x}px, ${y}px)`
    },
    hide() {
      const el = getLabel()
      if (el) el.style.display = 'none'
    },
  }
}

/**
 * The proxies' pointer handlers (R3F events), kept out of the component so
 * they test without a canvas. The nearest proxy takes the event
 * (`stopPropagation`), so nothing behind it is hovered or picked. A hover
 * shows the name label and sets the pointer cursor; a click clears them and
 * calls `onTarget`, a drag (`delta` over 4 px) does nothing. An action proxy
 * (`ACTION_PROXIES`) calls `onAction(id)` instead and leaves the hover as it
 * is, so the cursor and the label stay under a pointer that has not moved.
 *
 * @param {object} options
 * @param {Record<string, string>} options.labels
 * @param {() => HTMLElement|null} options.getLabel
 * @param {(id: string) => void} options.onTarget
 * @param {(id: string) => void} [options.onAction]
 */
export function createProxyHandlers({
  labels,
  getLabel,
  onTarget,
  onAction = undefined,
}) {
  const label = createLabel(getLabel)
  let hovered = null
  // Counts pointer moves over a proxy, so a deferred "out" can tell whether
  // the pointer is still on one.
  let moves = 0
  const clear = () => {
    hovered = null
    document.body.style.cursor = ''
    label.hide()
  }
  return {
    clear,
    onPointerMove(e) {
      const id = proxyIdOf(e.object)
      if (id == null) return
      e.stopPropagation()
      moves += 1
      if (hovered !== id) {
        hovered = id
        document.body.style.cursor = 'pointer'
      }
      label.show(labels[id] ?? '', e)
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
      if (ACTION_PROXIES.has(id)) {
        onAction?.(id)
        return
      }
      clear()
      onTarget(id)
    },
  }
}
