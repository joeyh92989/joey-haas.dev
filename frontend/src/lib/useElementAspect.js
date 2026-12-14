// @ts-check
import { useLayoutEffect, useState } from 'react'

/**
 * A width / height ratio rounded to the nearest tenth, so a resize only
 * changes it when the shape really changes. Anything unusable gives
 * `fallback`.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} fallback
 */
export function aspectBucket(width, height, fallback) {
  if (!(width > 0) || !(height > 0)) return fallback
  return Math.max(0.1, Math.round((width / height) * 10) / 10)
}

/**
 * Tracks an element's aspect ratio (width / height), bucketed to 0.1.
 * Attach `ref` to the element; the value is `fallback` until it is measured
 * (and where `ResizeObserver` is missing, as in jsdom).
 *
 * @param {number} [fallback] Aspect before the first measurement.
 * @returns {[(node: Element | null) => void, number]} A callback ref and the aspect.
 */
export function useElementAspect(fallback = 4 / 3) {
  const [node, setNode] = useState(null)
  const [aspect, setAspect] = useState(fallback)
  useLayoutEffect(() => {
    if (!node) return undefined
    const measure = () => {
      const { width, height } = node.getBoundingClientRect()
      setAspect(aspectBucket(width, height, fallback))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [node, fallback])
  return [setNode, aspect]
}
