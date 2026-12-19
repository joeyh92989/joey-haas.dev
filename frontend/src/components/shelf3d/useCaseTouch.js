import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import {
  PAN_START_PX,
  TAP_MS,
  TAP_PX,
  nearestCase,
  panAfterDrag,
  tapAction,
} from './room/stages.js'

/** A tap that misses every case takes the nearest one within this share of the stage's width. */
const SNAP_RADIUS = 0.07

const _ray = new THREE.Raycaster()
const _ndc = new THREE.Vector2()
const _v = new THREE.Vector3()

/** The game id of a ray hit: a moving case's group, or an instance of a shell. */
function idOfHit(rig, hit) {
  for (let o = hit.object; o; o = o.parent) {
    if (o.userData?.caseId != null) return o.userData.caseId
  }
  return rig.idAt(hit.object, hit.instanceId)
}

/**
 * Whether the ray meets the moving meshes of the pulled case. Those meshes
 * are no-op for `raycast` (hover is answered at the home slot, #1264), so each
 * is tested with the mesh's own method, on the case a finger has pulled out.
 */
function hitsMoving(shelf, pulledId) {
  let moving = null
  shelf.traverse((o) => {
    if (o.userData?.moving && o.userData.caseId === pulledId) moving = o
  })
  if (!moving) return false
  const hits = []
  moving.traverse((o) => {
    if (o.isMesh && o.visible) THREE.Mesh.prototype.raycast.call(o, _ray, hits)
  })
  return hits.length > 0
}

/**
 * What is under a finger: `{ id, shelf }`. `id` is the matched case the ray
 * hits, or, when it misses every case but is on the bookcase, the nearest
 * matched case in screen space within `SNAP_RADIUS` of the stage's width
 * (a spine is a few px wide on a phone). `shelf` is whether the ray meets the
 * bookcase at all. The pulled case (`pulledId`) is tested first on its moving
 * meshes, where it has slid and turned to over its neighbours, since a mouse
 * hit-tests it at its home slot and the shelf tree no longer answers for it.
 * Exported for tests.
 *
 * @param {{ rig: object, shelf: THREE.Object3D, camera: THREE.Camera,
 *   rect: { left: number, top: number, width: number, height: number },
 *   x: number, y: number, pulledId?: * }} input
 */
export function pickAtPoint({
  rig,
  shelf,
  camera,
  rect,
  x,
  y,
  pulledId = null,
}) {
  _ndc.set(
    ((x - rect.left) / rect.width) * 2 - 1,
    -((y - rect.top) / rect.height) * 2 + 1,
  )
  shelf.updateWorldMatrix(true, true)
  _ray.setFromCamera(_ndc, camera)
  const hits = _ray.intersectObject(shelf, true)
  const onShelf = hits.length > 0
  if (pulledId != null && hitsMoving(shelf, pulledId))
    return { id: pulledId, shelf: true }
  let id = hits.length ? idOfHit(rig, hits[0]) : null
  if (id != null && !rig.byId.get(id)?.matched) id = null
  if (id == null && onShelf) {
    const points = []
    for (const entry of rig.entries) {
      if (!entry.matched) continue
      _v.set(entry.home[0], entry.home[1], entry.home[2])
      shelf.localToWorld(_v).project(camera)
      points.push({
        id: entry.id,
        x: rect.left + ((_v.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - _v.y) / 2) * rect.height,
      })
    }
    id = nearestCase(points, { x, y }, rect.width * SNAP_RADIUS)
  }
  return { id, shelf: onShelf }
}

/**
 * Touch for the cases (#745), on the canvas element: a tap pulls a case out,
 * a second tap on it shows it, a tap elsewhere puts it back, and in the shelf
 * view a sideways drag pans along the shelf. A pull is the hover state, so the
 * scene needs nothing new. Taps are for touch and pen pointers only (a mouse
 * keeps R3F's hover and click, see `createCaseHandlers`); a mouse in a staged
 * shelf view (a fine pointer under 1024 px) may still drag to pan, and a
 * click that follows a drag stays no pick (R3F's `delta`). It never calls
 * `preventDefault` and never reads a vertical move: the canvas has
 * `touch-action: pan-y`, so an up or down swipe scrolls the page and arrives
 * here as `pointercancel`.
 *
 * @param {object} options
 * @param {object|null} options.rig
 * @param {THREE.Object3D} options.shelf The bookcase group the cases are in.
 * @param {ReturnType<import('./useStage.js').createStage>} options.stage
 * @param {{ hover: Function, unhover: Function, select: Function, deselect: Function }} options.actions
 * @param {() => { hoveredId: *, selectedId: * }} options.getState
 */
export function useCaseTouch({ rig, shelf, stage, actions, getState }) {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)

  useEffect(() => {
    if (!rig || !stage) return undefined
    const el = gl.domElement
    let down = null

    // In the capture phase, before R3F reads the same event: the handlers for
    // mouse hover and click look at this to leave a finger alone.
    const onDown = (e) => {
      // A second finger is a pinch or a stray palm, not a tap.
      if (!e.isPrimary) {
        down = null
        return
      }
      const touch = e.pointerType !== 'mouse'
      stage.setTouch(touch)
      // A mouse only ever pans, and only with its main button in a staged view.
      const mousePan =
        !touch && e.button === 0 && stage.stagedRef.current === true
      down =
        touch || mousePan
          ? {
              id: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              t: performance.now(),
              pan0: stage.panRef.current,
              panning: false,
              mouse: !touch,
            }
          : null
    }
    // A mouse moving over the canvas (a hybrid laptop) ends the touch state.
    const onMouseMove = (e) => {
      if (e.pointerType === 'mouse') stage.setTouch(false)
    }
    const onMove = (e) => {
      if (!down || e.pointerId !== down.id) return
      // The button was let go off the canvas: the drag is over.
      if (down.mouse && e.buttons === 0) {
        down = null
        return
      }
      const dx = e.clientX - down.x
      const dy = e.clientY - down.y
      const { selectedId } = getState()
      // Once a pan starts (`down.panning`) it keeps the gesture, whatever the
      // finger does next; before that, only a mostly sideways move starts one,
      // so an up or down swipe stays the page's.
      if (
        stage.inShelf() &&
        selectedId == null &&
        (down.panning ||
          (Math.abs(dx) > PAN_START_PX &&
            // A mouse has no page scroll to leave alone.
            (down.mouse || Math.abs(dx) > Math.abs(dy) * 1.2)))
      ) {
        down.panning = true
        stage.setPan(
          panAfterDrag(
            stage.boundsRef.current,
            down.pan0,
            dx,
            el.clientWidth || 1,
          ),
        )
      }
    }
    const onUp = (e) => {
      const d = down
      down = null
      if (!d || e.pointerId !== d.id || d.panning || d.mouse) return
      if (
        Math.hypot(e.clientX - d.x, e.clientY - d.y) >= TAP_PX ||
        performance.now() - d.t >= TAP_MS
      )
        return
      const { hoveredId, selectedId } = getState()
      const hit = pickAtPoint({
        rig,
        shelf,
        camera,
        rect: el.getBoundingClientRect(),
        x: e.clientX,
        y: e.clientY,
        pulledId: hoveredId,
      })
      const action = tapAction({
        staged: stage.stagedRef.current,
        view: stage.viewRef.current,
        pulledId: hoveredId,
        selectedId,
        hit,
      })
      runAction(action, { stage, actions, hoveredId })
      invalidate()
    }
    const onCancel = () => {
      down = null
    }
    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointermove', onMouseMove, true)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onCancel)
    return () => {
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointermove', onMouseMove, true)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onCancel)
    }
  }, [rig, shelf, stage, actions, getState, gl, camera, invalidate])
}

/**
 * Carries out a `tapAction`: a pull is a hover, a show is a select, and a
 * pulled case goes back by clearing its hover.
 */
export function runAction(action, { stage, actions, hoveredId }) {
  const { hover, unhover, select, deselect } = actions
  switch (action.type) {
    case 'close':
      deselect()
      if (hoveredId != null) unhover(hoveredId)
      break
    case 'browse':
      if (hoveredId != null) unhover(hoveredId)
      stage.browse(action.id)
      break
    case 'show':
      select(action.id)
      break
    case 'pull':
      hover(action.id)
      stage.follow(action.id)
      break
    case 'putback':
      unhover(hoveredId)
      break
    default:
  }
}
