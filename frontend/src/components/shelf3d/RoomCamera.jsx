import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useMediaQuery } from '../../lib/useMediaQuery.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { startMove, stepCamera } from './room/stages.js'
import { VIEWS, cameraGoal, viewFor } from './room/targets.js'

/** Distance from the eye to the look-at point, in the room's units (1 = 10 cm). */
export const CAMERA_DISTANCE = 36

export { VIEWS, viewFor }

/** Pointer parallax: the eye slides up to this far, about 1.8 degrees. */
const PARALLAX = { x: 1.13, y: 0.63 }
const EASE = 4
/** Runs before the cases, so they read this frame's camera and move state. */
const CAMERA_PRIORITY = -1
const SETTLED = 0.001

const R = new THREE.Vector3()
const U = new THREE.Vector3()
const TARGET = new THREE.Vector3()

/** Parallax runs only with a fine pointer and no reduced-motion setting. */
export function parallaxOn(fine, reduced) {
  return fine && !reduced
}

/**
 * Puts a perspective camera on a fixed view, and sets its field of view so the
 * frame is `halfW` wide at the look-at point whatever the aspect. With a fine
 * pointer (a mouse) and no reduced-motion setting, the eye eases a little
 * toward the pointer. There are no camera controls (no orbit, no zoom): the
 * wheel and vertical swipes belong to the page. A phone's sideways drag in the
 * shelf view is handled by `useCaseTouch`, not here.
 *
 * With a `stage` (`useStage`) on a desktop, the camera also goes to the zoom
 * target the stage holds (`room/targets.js`: a section of the bookcase or a
 * prop), an eased move of 0.85 s that starts whenever the goal changes and is a
 * cut under reduced motion.
 *
 * With a `stage` (`useStage`) on a phone the camera has two stages: the portrait
 * room view and the shelf view (#745), where it looks at the bookcase's front at
 * `stage.panRef`. Moving between them eases over 0.85 s, one frame at a time
 * while it moves, and is a cut under reduced motion.
 *
 * @param {object} [props]
 * @param {ReturnType<import('./useStage.js').createStage>} [props.stage]
 */
export default function RoomCamera({ stage = null }) {
  const size = useThree((s) => s.size)
  const reduced = usePrefersReducedMotion()
  const fine = useMediaQuery('(pointer: fine)')
  const ease = useRef({ x: 0, y: 0 })
  const parallax = parallaxOn(fine, reduced)
  const gl = useThree((s) => s.gl)
  const pointer = useThree((s) => s.pointer)
  const invalidate = useThree((s) => s.invalidate)
  // The camera's pose: where it is, where the current move began, how far along.
  const cam = useRef({
    cur: null,
    from: {},
    t: 1,
    key: null,
    base: null,
    toNew: false,
  })

  useEffect(() => {
    if (!stage) return undefined
    stage.setInvalidate(invalidate)
    return () => stage.setInvalidate(null)
  }, [stage, invalidate])

  // R3F keeps the last pointer position after the pointer leaves; recentre it.
  useEffect(() => {
    const el = gl.domElement
    const recentre = () => {
      pointer.set(0, 0)
      invalidate()
    }
    // The frame loop is on demand: a pointer move starts the easing.
    el.addEventListener('pointerleave', recentre)
    el.addEventListener('pointermove', invalidate)
    return () => {
      el.removeEventListener('pointerleave', recentre)
      el.removeEventListener('pointermove', invalidate)
    }
  }, [gl, pointer, invalidate])

  useFrame((state, delta) => {
    const { camera } = state
    const aspect = size.width / Math.max(1, size.height)
    const inShelf = !!stage?.inShelf()
    const {
      key,
      base,
      view: goal,
    } = cameraGoal({
      inShelf,
      target: stage?.activeTarget() ?? null,
      bounds: stage?.boundsRef.current ?? null,
      panZ: stage?.panRef.current ?? 0,
      plan: stage?.planRef.current ?? null,
      sections: stage?.sectionsRef.current ?? [],
      aspect,
      sheet: stage?.sheetRef.current === true,
    })
    const c = cam.current
    let moving = false
    if (!c.cur) {
      c.cur = { ...goal }
      c.key = key
      c.base = base
    }
    // A new goal (a stage, a zoom target, back to the room) is an eased move.
    if (c.key !== key) {
      c.key = key
      // Only a different target or section holds a pick; the phone sheet
      // widening the same goal does not.
      if (c.base !== base) c.toNew = true
      c.base = base
      startMove(c)
    }
    if (inShelf || c.t < 1) moving = stepCamera(c, goal, delta, reduced)
    else Object.assign(c.cur, goal)
    if (c.t >= 1) c.toNew = false
    // A pick waits for the move to its section (`MovingCase`), not for the
    // sheet's widening.
    stage?.setCameraMoving(c.t < 1, c.toNew)
    const view = c.cur
    const a = (view.a * Math.PI) / 180
    const p = (view.pitch * Math.PI) / 180
    const target = TARGET.set(view.tx, view.ty, view.tz)
    const goalX = parallax ? state.pointer.x : 0
    const goalY = parallax ? state.pointer.y : 0
    const k = Math.min(1, delta * EASE)
    ease.current.x += (goalX - ease.current.x) * k
    ease.current.y += (goalY - ease.current.y) * k

    // The parallax is the same size on screen at every zoom.
    const zoom = Math.min(1, view.halfW / VIEWS.room.halfW)
    camera.aspect = aspect
    camera.fov =
      (2 * Math.atan(view.halfW / CAMERA_DISTANCE / camera.aspect) * 180) /
      Math.PI
    camera.near = 6
    camera.far = 140
    camera.updateProjectionMatrix()
    camera.position.set(
      target.x - Math.cos(a) * Math.cos(p) * CAMERA_DISTANCE,
      target.y + Math.sin(p) * CAMERA_DISTANCE,
      target.z + Math.sin(a) * Math.cos(p) * CAMERA_DISTANCE,
    )
    camera.lookAt(target)
    camera.updateMatrixWorld()
    R.setFromMatrixColumn(camera.matrixWorld, 0)
    U.setFromMatrixColumn(camera.matrixWorld, 1)
    camera.position
      .addScaledVector(R, ease.current.x * PARALLAX.x * zoom)
      .addScaledVector(U, ease.current.y * PARALLAX.y * zoom)
    camera.lookAt(target)
    if (moving) state.invalidate()
    // Draw again while the eye is still easing toward its goal; stop once it settles.
    if (
      Math.abs(goalX - ease.current.x) > SETTLED ||
      Math.abs(goalY - ease.current.y) > SETTLED
    )
      state.invalidate()
    // Before the cases' frames (priority 0): a goal that changed this frame has
    // started its move, so a pick made with it holds.
  }, CAMERA_PRIORITY)
  return null
}
