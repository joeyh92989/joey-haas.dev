import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useMediaQuery } from '../../lib/useMediaQuery.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { shelfView, startMove, stepCamera } from './room/stages.js'

/** Distance from the eye to the look-at point, in the room's units (1 = 10 cm). */
export const CAMERA_DISTANCE = 36

/**
 * The fixed views, from the mockup. `a` is the yaw and `pitch` the downward
 * tilt in degrees, `halfW` the half-width of the frame at the look-at point.
 * The desktop view frames the whole room; the portrait phone view ("hero") is
 * closer, on the TV and the shelf.
 */
export const VIEWS = {
  room: { tx: 4.5, ty: 4.9, tz: 5.6, a: 31, pitch: 14.5, halfW: 11.0 },
  hero: { tx: 4.7, ty: 3.5, tz: 5.3, a: 40, pitch: 20, halfW: 7.7 },
}

/** The view for a canvas aspect (width / height): portrait gets the phone view. */
export function viewFor(aspect) {
  return aspect < 1 ? VIEWS.hero : VIEWS.room
}

/** Pointer parallax: the eye slides up to this far, about 1.8 degrees. */
const PARALLAX = { x: 1.13, y: 0.63 }
const EASE = 4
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
  const cam = useRef({ cur: null, from: {}, t: 1, shelf: false })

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
    const bounds = stage?.boundsRef.current
    const inShelf = !!stage?.inShelf()
    const goal = inShelf
      ? shelfView(bounds, stage.panRef.current)
      : viewFor(aspect)
    const c = cam.current
    let moving = false
    if (!c.cur) c.cur = { ...goal }
    if (c.shelf !== inShelf) {
      c.shelf = inShelf
      startMove(c)
    }
    if (inShelf || c.t < 1) moving = stepCamera(c, goal, delta, reduced)
    else Object.assign(c.cur, goal)
    const view = c.cur
    const a = (view.a * Math.PI) / 180
    const p = (view.pitch * Math.PI) / 180
    const target = TARGET.set(view.tx, view.ty, view.tz)
    const goalX = parallax ? state.pointer.x : 0
    const goalY = parallax ? state.pointer.y : 0
    const k = Math.min(1, delta * EASE)
    ease.current.x += (goalX - ease.current.x) * k
    ease.current.y += (goalY - ease.current.y) * k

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
      .addScaledVector(R, ease.current.x * PARALLAX.x)
      .addScaledVector(U, ease.current.y * PARALLAX.y)
    camera.lookAt(target)
    if (moving) state.invalidate()
    // Draw again while the eye is still easing toward its goal; stop once it settles.
    if (
      Math.abs(goalX - ease.current.x) > SETTLED ||
      Math.abs(goalY - ease.current.y) > SETTLED
    )
      state.invalidate()
  })
  return null
}
