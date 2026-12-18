import { useCallback, useState } from 'react'

/**
 * The quality tiers (plan decision 9), best first. `pr` is the largest pixel
 * ratio, `taps` the depth-of-field blur taps (0: no blur, the show view's dim
 * only), `msaa` the samples on the scene target, `bloom` the bloom size (1
 * full, 0.5 half, 0 off) and `shadow` the sun's shadow map size.
 */
export const TIERS = [
  { name: 'high', pr: 2, taps: 44, msaa: 4, bloom: 1, shadow: 2048 },
  { name: 'medium', pr: 1.5, taps: 16, msaa: 2, bloom: 0.5, shadow: 1024 },
  { name: 'low', pr: 1, taps: 0, msaa: 2, bloom: 0, shadow: 1024 },
]

/** The lowest tier's index; below it the page shows the poster. */
export const LOWEST = TIERS.length - 1

/**
 * Reads the page's quality switches from its query string: `?quality=high|medium|low`
 * pins a tier (no adaptive step-down, and the live room even on a software
 * renderer), `?hud=1` shows the overlay, `?poster=1` forces the poster and `?light=theme` shows
 * the theme's own look, with no time of day (how the poster is baked). (`?q=` is the
 * shelf's search box and is not a quality switch.)
 *
 * @param {URLSearchParams | string} [search]
 * @returns {{ pinned: number | null, hud: boolean, poster: boolean, themeLight: boolean }}
 */
export function parseQuality(search = '') {
  const params =
    typeof search === 'string' ? new URLSearchParams(search) : search
  const pinned = TIERS.findIndex((tier) => tier.name === params.get('quality'))
  return {
    pinned: pinned >= 0 ? pinned : null,
    hud: params.get('hud') === '1',
    poster: params.get('poster') === '1',
    themeLight: params.get('light') === 'theme',
  }
}

/**
 * The tier a visit starts on: a pinned one, else low on a software
 * rasteriser (a CPU cannot afford more), medium on a phone (a coarse pointer
 * or a narrow screen) and high elsewhere.
 *
 * @param {{ pinned?: number | null, phone?: boolean, software?: boolean }} options
 * @returns {number} An index into `TIERS`.
 */
export function initialTier({
  pinned = null,
  phone = false,
  software = false,
}) {
  if (pinned !== null) return pinned
  if (software) return LOWEST
  return phone ? 1 : 0
}

/**
 * Watches the frame rate and says when to step down. Call `frame(now, chained)`
 * once per rendered frame with the clock in milliseconds and whether that
 * frame asked for another (an animation is running).
 *
 * The canvas renders on demand, so an idle room has no frames to count, and
 * the room's own ticker draws one frame every 83 ms whatever the GPU can do.
 * Only the gap *after a chained frame* is a measure of speed: it is how long
 * the next frame of a running animation took. Those gaps add up across
 * animations; after `windowMs` of them the average is judged. Frames in the
 * first `warmupMs` (shader compiles) and gaps over `maxGapMs` (a hidden tab, a
 * stall) are not counted.
 *
 * @param {object} [options]
 * @param {number} [options.tier] Starting tier index.
 * @param {number} [options.limitFps] Step down when the average is under this.
 * @param {number} [options.posterFps] On the lowest tier, the poster when under this.
 * @param {number} [options.windowMs]
 * @param {number} [options.warmupMs]
 * @param {number} [options.maxGapMs]
 */
export function createFrameMonitor({
  tier = 0,
  limitFps = 45,
  posterFps = 12,
  windowMs = 2000,
  warmupMs = 1500,
  maxGapMs = 500,
} = {}) {
  let current = tier
  let born = null
  let last = null
  let wasChained = false
  let frames = 0
  let span = 0
  let meterFrames = 0
  let meterSpan = 0
  let fps = null
  let minGap = Infinity
  const restart = () => {
    born = null
    last = null
    wasChained = false
    frames = 0
    span = 0
    meterFrames = 0
    meterSpan = 0
  }
  return {
    /** The last measured frame rate (null before any), refreshed every half second. */
    get fps() {
      return fps
    },
    get tier() {
      return current
    },
    /** @returns {'down' | 'poster' | null} */
    frame(now, chained) {
      const before = last
      const counted = wasChained
      last = now
      wasChained = chained
      born ??= now
      if (now - born < warmupMs || before === null || !counted) return null
      const gap = now - before
      if (gap > maxGapMs) return null
      frames++
      span += gap
      minGap = Math.min(minGap, gap)
      meterFrames++
      meterSpan += gap
      if (meterSpan >= 500) {
        fps = Math.round((meterFrames * 1000) / meterSpan)
        meterFrames = 0
        meterSpan = 0
      }
      if (span < windowMs) return null
      const average = (frames * 1000) / span
      frames = 0
      span = 0
      // A display throttled to about 30 Hz never gives a gap under 28 ms: its
      // rate is the display's, not the GPU's, so it is not judged.
      if (minGap > 28 && minGap < 40) return null
      if (current < LOWEST) {
        if (average >= limitFps) return null
        current++
        restart()
        return 'down'
      }
      return average < posterFps ? 'poster' : null
    },
  }
}

/** A tiny publish and read channel for the HUD: the canvas writes, the DOM polls. */
export function createStatsBus() {
  let snapshot = {
    fps: null,
    calls: 0,
    triangles: 0,
    targets: 0,
    pixelRatio: 1,
  }
  return {
    publish(next) {
      snapshot = { ...next, at: next.at ?? performance.now() }
    },
    get() {
      return snapshot
    },
  }
}

/**
 * The room's quality state: the tier, a way to step down, and the frame hook
 * the post-processing chain calls after every render. Adaptive step-down runs
 * only when `adaptive` is true (not with `?q=` and not on a software
 * rasteriser, where every frame is slow and a step to the poster would only
 * hide the room). Past the lowest tier it calls `onPoster`.
 *
 * @param {object} options
 * @param {number | null} [options.pinned] A `?q=` tier index.
 * @param {boolean} [options.phone]
 * @param {boolean} [options.software]
 * @param {() => void} [options.onPoster]
 */
export function useQuality({
  pinned = null,
  phone = false,
  software = false,
  onPoster,
}) {
  const [index, setIndex] = useState(() =>
    initialTier({ pinned, phone, software }),
  )
  const [monitor] = useState(() => createFrameMonitor({ tier: index }))
  const [stats] = useState(createStatsBus)
  const adaptive = pinned === null && !software
  const onFrame = useCallback(
    ({ now, chained, calls, triangles, targets, pixelRatio }) => {
      const verdict = monitor.frame(now, chained)
      stats.publish({ fps: monitor.fps, calls, triangles, targets, pixelRatio })
      if (!adaptive || !verdict) return
      if (verdict === 'down') setIndex(monitor.tier)
      else onPoster?.()
    },
    [monitor, stats, adaptive, onPoster],
  )
  return {
    index,
    tier: TIERS[index],
    pinned: pinned !== null,
    stats,
    onFrame,
  }
}
