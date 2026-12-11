import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import {
  FOCUS_PRIORITY,
  createLightMotion,
  createMotes,
} from './room/motion.js'
import { themeFor } from './room/lighting.js'
import { useRoomTicker } from './useRoomTicker.js'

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
 */
export default function RoomMotion({ theme, still, focus }) {
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const canvas = useThree((s) => s.gl.domElement)
  const def = themeFor(theme)
  const [lights] = useState(createLightMotion)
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

  useFrame((state) => {
    const t = still ? 0 : state.clock.elapsedTime
    motes.current?.update(t)
    lights.apply(scene, def, t, focus.current.amount)
  }, FOCUS_PRIORITY)
  return null
}
