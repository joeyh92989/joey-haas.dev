// @ts-check
import { useEffect, useState } from 'react'

/**
 * Whether a `<canvas>` has been drawn into a container, so a stage can show a
 * placeholder in its fixed box and fade the canvas in over it. True once a
 * canvas element exists in the container and two animation frames have passed
 * (the first frame is drawn); it stays true.
 *
 * @param {import('react').RefObject<Element|null>} ref - The container.
 * @param {boolean} [enabled] - False while no canvas is expected.
 * @returns {boolean}
 */
export function useCanvasReady(ref, enabled = true) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const box = ref.current
    if (!enabled || !box || ready) return undefined
    let frame = 0
    const settle = () => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setReady(true))
      })
    }
    let observer = null
    if (box.querySelector('canvas')) settle()
    else {
      observer = new MutationObserver(() => {
        if (!box.querySelector('canvas')) return
        observer.disconnect()
        settle()
      })
      observer.observe(box, { childList: true, subtree: true })
    }
    return () => {
      observer?.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [ref, enabled, ready])
  return ready
}
