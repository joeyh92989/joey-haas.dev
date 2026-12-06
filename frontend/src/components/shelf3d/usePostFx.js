import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { buildPostFx } from './room/buildPostFx.js'

/** How often the grain's seed changes while frames are drawn, per second. */
const GRAIN_HZ = 18

/** The grain's seed for a clock reading in ms: steady within a frame, still under reduced motion. */
export function grainSeed(now, reduced) {
  return reduced ? 0 : Math.floor((now / 1000) * GRAIN_HZ)
}

/**
 * Takes over R3F's render (`useFrame(..., 1)`, which turns the default render
 * off) and draws every frame through the effect chain in `room/buildPostFx.js`.
 * The chain is rebuilt, and the old one disposed, when the tier changes; it
 * is disposed on unmount; it resizes with the canvas and its pixel ratio. A
 * theme change retunes it in place. Nothing here asks for a frame: the grain
 * only changes on frames that draw anyway, so an idle canvas stays still.
 *
 * After each frame it calls `onFrame({ now, chained, calls, triangles,
 * targets, pixelRatio })` for the quality monitor and the HUD; `chained` says
 * the frame asked for another (an animation is running).
 *
 * @param {object} options
 * @param {{ taps: number, msaa: number, bloom: number }} options.tier
 * @param {string} options.theme `'light'` or `'dark'`.
 * @param {{ current: { amount: number, dist: number, wall?: number } }} options.focus
 *   The show view's pull, written by `RoomCases`: `amount` 0 to 1 and the
 *   shown case's distance from the camera; `wall` is how far the cover wall
 *   is up (#758), which pulls the bloom down.
 * @param {boolean} options.reduced
 * @param {(frame: object) => void} [options.onFrame]
 */
export function usePostFx({ tier, theme, focus, reduced, onFrame }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const invalidate = useThree((s) => s.invalidate)
  const chain = useRef(null)
  const latest = useRef({ size, dpr, theme })

  // Before the build effect, so a rebuilt chain starts at the current size.
  useLayoutEffect(() => {
    latest.current = { size, dpr, theme }
  })

  useEffect(() => {
    const { size: s, dpr: d, theme: t } = latest.current
    chain.current = buildPostFx({
      renderer: gl,
      scene,
      camera,
      tier,
      theme: t,
      size: { width: s.width, height: s.height, dpr: d },
    })
    invalidate()
    return () => {
      chain.current?.dispose()
      chain.current = null
    }
  }, [gl, scene, camera, tier, invalidate])

  useEffect(() => {
    chain.current?.setSize({ width: size.width, height: size.height, dpr })
    invalidate()
  }, [size.width, size.height, dpr, invalidate])

  useEffect(() => {
    chain.current?.setTheme(theme)
    invalidate()
  }, [theme, invalidate])

  useFrame((state, delta) => {
    const fx = chain.current
    if (!fx) {
      // Before the chain exists R3F is not drawing either: draw plainly.
      gl.render(scene, state.camera)
      return
    }
    const { amount, dist, wall = 0 } = focus.current
    const now = performance.now()
    fx.render(delta, {
      amount,
      dist,
      wall,
      seed: grainSeed(now, reduced),
    })
    const { calls, triangles } = gl.info.render
    onFrame?.({
      now,
      // R3F drops `frames` only after the callbacks: 1 is this frame's own
      // request (a ticker or event), 2 or more means a callback asked again.
      chained: state.internal.frames > 1,
      calls,
      triangles,
      targets: fx.targetCount,
      pixelRatio: gl.getPixelRatio(),
    })
  }, 1)
}
