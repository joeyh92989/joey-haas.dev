import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import {
  FOCUS_PRIORITY,
  createLightMotion,
  createMotes,
} from './room/motion.js'
import { lampDefault, themeFor } from './room/lighting.js'
import { useRoomTicker } from './useRoomTicker.js'

/** Seconds the lamp takes to fade fully on or off. */
const LAMP_FADE = 0.25
/** The longest time one frame may advance the fade, seconds. */
const MAX_STEP = 0.05

/**
 * The room's idle motion, all on one clock: dust motes drifting through the
 * air, the lamp's and the window's slow light breath, and the TV light's
 * flicker (the CRT's own shader flicker reads the same frames). The canvas
 * renders on demand, so the motion costs exactly what `useRoomTicker` asks
 * for: one frame about 12 times a second while the tab is visible and the
 * canvas is on screen. With `still` (reduced motion, or a software
 * rasteriser) there is no ticker, the clock reads 0 and the room is one still
 * frame. Mount inside the `Canvas`.
 *
 * @param {object} props
 * @param {string} props.theme `'light'` or `'dark'`.
 * @param {boolean} props.still Reduced motion or a software renderer.
 * @param {{ current: { amount: number } }} props.focus The show view's pull;
 *   it dims the TV light while a case is shown.
 * @param {boolean} [props.lampOn] The lamp switch (#854); the theme's own
 *   default (on in dark, off in light) when absent. The lamp's light, shade and
 *   bulb fade to it over `LAMP_FADE` seconds, one `useFrame` step at a time
 *   (a frame is requested only while it moves), and snap under `still`.
 */
export default function RoomMotion({ theme, still, focus, lampOn }) {
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const canvas = useThree((s) => s.gl.domElement)
  const def = themeFor(theme)
  const [lights] = useState(createLightMotion)
  const themeOn = lampDefault(def) === 1
  const goal = (lampOn ?? themeOn) ? 1 : 0
  // The fade position, 0..1; it starts at the goal, so there is no fade on first paint.
  const lamp = useRef(goal)
  // A theme flip is not a switch: the lamp snaps, only a toggle fades.
  const lastTheme = useRef(theme)
  // Built and disposed in the same effect, so StrictMode's setup, cleanup,
  // setup never renders a disposed instance. Null until the first effect.
  const motes = useRef(null)

  useEffect(() => {
    const made = createMotes()
    scene.add(made.points)
    motes.current = made
    invalidate()
    return () => {
      scene.remove(made.points)
      made.dispose()
      motes.current = null
    }
  }, [scene, invalidate])

  useRoomTicker(canvas, invalidate, still)

  // Settling on a still room (or leaving it) needs one frame to show it.
  useEffect(() => {
    invalidate()
  }, [still, invalidate])

  // A switch needs one frame to start its fade (or to snap, when still).
  useEffect(() => {
    invalidate()
  }, [goal, invalidate])

  useFrame((state, delta) => {
    const t = still ? 0 : state.clock.elapsedTime
    motes.current?.update(t)
    if (still || lastTheme.current !== theme) lamp.current = goal
    lastTheme.current = theme
    if (lamp.current !== goal) {
      // A long gap since the last frame (an idle canvas) must not skip the fade.
      const step = Math.min(delta, MAX_STEP) / LAMP_FADE
      lamp.current =
        goal > lamp.current
          ? Math.min(goal, lamp.current + step)
          : Math.max(goal, lamp.current - step)
      // Still moving: ask for the next frame, as the camera does.
      if (lamp.current !== goal) state.invalidate()
    }
    lights.apply(scene, def, t, focus.current.amount, lamp.current)
  }, FOCUS_PRIORITY)
  return null
}
