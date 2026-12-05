import { useEffect } from 'react'

/**
 * How often the room's one ticker asks for a frame. The canvas renders on
 * demand, so this is the whole idle frame rate: about 12 draws a second for
 * the dust, the light breath and the CRT's flicker together.
 */
export const TICK_HZ = 12

/**
 * The room's single idle ticker: calls `invalidate` about `TICK_HZ` times a
 * second while motion is allowed, the tab is visible and the canvas is on
 * screen. It stops (no timer at all) under `still` (reduced motion, or a CPU
 * rasteriser where one room frame costs a third of a core-second), while the
 * tab is hidden and while the canvas is scrolled out of view. Everything is
 * cleaned up on unmount. Nothing else in the room may run its own interval.
 *
 * @param {HTMLElement} canvas
 * @param {() => void} invalidate
 * @param {boolean} still True for reduced motion or a software renderer.
 */
export function useRoomTicker(canvas, invalidate, still) {
  useEffect(() => {
    if (still) return undefined
    const seen = {
      hidden: document.visibilityState === 'hidden',
      onscreen: true,
    }
    let timer = null
    const sync = () => {
      const run = !seen.hidden && seen.onscreen
      if (run && timer === null) {
        timer = setInterval(invalidate, 1000 / TICK_HZ)
      } else if (!run && timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      seen.hidden = document.visibilityState === 'hidden'
      sync()
    }
    document.addEventListener('visibilitychange', onVisibility)
    let observer = null
    if (typeof IntersectionObserver !== 'undefined' && canvas) {
      seen.onscreen = false
      observer = new IntersectionObserver((entries) => {
        seen.onscreen = entries.at(-1).isIntersecting
        sync()
      })
      observer.observe(canvas)
    }
    sync()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      observer?.disconnect()
      if (timer !== null) clearInterval(timer)
    }
  }, [canvas, invalidate, still])
}
