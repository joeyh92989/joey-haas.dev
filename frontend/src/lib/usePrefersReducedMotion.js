// @ts-check
import { useMediaQuery } from './useMediaQuery.js'

/**
 * Whether the visitor asks the system to reduce motion. The 3D shelf snaps
 * (see `snap` in `spring.js`) instead of animating while this is true.
 *
 * @returns {boolean} True while `prefers-reduced-motion: reduce` matches.
 */
export function usePrefersReducedMotion() {
  return useMediaQuery('(prefers-reduced-motion: reduce)')
}
