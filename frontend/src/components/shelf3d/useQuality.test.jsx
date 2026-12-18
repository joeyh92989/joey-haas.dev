import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  LOWEST,
  TIERS,
  createFrameMonitor,
  createStatsBus,
  initialTier,
  parseQuality,
  useQuality,
} from './useQuality.js'

/** Feeds `ms` of chained frames at `fps` into a monitor from `start`; returns the last verdict seen. */
function run(monitor, { start, ms, fps }) {
  const step = 1000 / fps
  let verdict = null
  let last = start
  for (let t = start; t <= start + ms; t += step) {
    last = t
    verdict = monitor.frame(t, true) ?? verdict
  }
  return { verdict, end: last }
}

describe('the tier table', () => {
  it('has high, medium and low, as plan decision 9 says', () => {
    expect(TIERS.map((t) => t.name)).toEqual(['high', 'medium', 'low'])
    expect(TIERS.map((t) => t.pr)).toEqual([2, 1.5, 1])
    expect(TIERS.map((t) => t.taps)).toEqual([44, 16, 0])
    expect(TIERS.map((t) => t.msaa)).toEqual([4, 2, 2])
    expect(TIERS.map((t) => t.bloom)).toEqual([1, 0.5, 0])
    expect(TIERS.map((t) => t.shadow)).toEqual([2048, 1024, 1024])
  })
})

describe('parseQuality', () => {
  it('pins a tier with ?quality=', () => {
    expect(parseQuality('?quality=high').pinned).toBe(0)
    expect(parseQuality('?quality=medium').pinned).toBe(1)
    expect(parseQuality(new URLSearchParams('quality=low')).pinned).toBe(2)
  })
  it('does not take ?q=: that is the shelf search box', () => {
    expect(parseQuality('?q=low').pinned).toBeNull()
    expect(parseQuality('?q=high&quality=medium').pinned).toBe(1)
  })
  it('ignores an unknown tier, and reads ?hud=1 and ?poster=1', () => {
    expect(parseQuality('?quality=ultra').pinned).toBeNull()
    expect(parseQuality('')).toEqual({
      pinned: null,
      hud: false,
      poster: false,
      themeLight: false,
    })
    expect(parseQuality('?hud=1&poster=1')).toMatchObject({
      hud: true,
      poster: true,
    })
    expect(parseQuality('?hud=0').hud).toBe(false)
    expect(parseQuality('?light=theme').themeLight).toBe(true)
    expect(parseQuality('?light=dusk').themeLight).toBe(false)
  })
})

describe('initialTier', () => {
  it('is high on a desktop, medium on a phone, low on software', () => {
    expect(initialTier({})).toBe(0)
    expect(initialTier({ phone: true })).toBe(1)
    expect(initialTier({ software: true })).toBe(LOWEST)
    expect(initialTier({ software: true, phone: true })).toBe(LOWEST)
  })
  it('lets a pinned tier win over everything', () => {
    expect(initialTier({ pinned: 0, phone: true, software: true })).toBe(0)
    expect(initialTier({ pinned: 1 })).toBe(1)
  })
})

describe('createFrameMonitor', () => {
  it('steps down after about 2 s under 45 fps while frames are rendering', () => {
    const monitor = createFrameMonitor({ tier: 0 })
    // 1.5 s of warm-up is never counted, however slow.
    let { end } = run(monitor, { start: 1000, ms: 1500, fps: 20 })
    expect(monitor.tier).toBe(0)
    // Then 1.9 s of 24 fps is not enough yet...
    let result = run(monitor, { start: end + 42, ms: 1800, fps: 24 })
    expect(result.verdict).toBeNull()
    // ...and the window closing at 2 s steps down once.
    result = run(monitor, { start: result.end + 42, ms: 400, fps: 24 })
    expect(result.verdict).toBe('down')
    expect(monitor.tier).toBe(1)
  })

  it('keeps the tier when the rate holds at 60 fps', () => {
    const monitor = createFrameMonitor({ tier: 0 })
    const { verdict } = run(monitor, { start: 0, ms: 12000, fps: 60 })
    expect(verdict).toBeNull()
    expect(monitor.tier).toBe(0)
    expect(monitor.fps).toBe(60)
  })

  it('does not count idle: ticker frames 83 ms apart are not a slow room', () => {
    const monitor = createFrameMonitor({ tier: 0 })
    let verdict = null
    for (let t = 0; t < 60000; t += 83)
      verdict = monitor.frame(t, false) ?? verdict
    expect(verdict).toBeNull()
    expect(monitor.tier).toBe(0)
    expect(monitor.fps).toBeNull()
  })

  it('never gives a verdict to 12 Hz ticker frames, fast machine or slow', () => {
    for (const rate of [83, 250]) {
      const monitor = createFrameMonitor({ tier: 0 })
      let verdict = null
      for (let t = 0; t < 120000; t += rate)
        verdict = monitor.frame(t, false) ?? verdict
      expect(verdict).toBeNull()
    }
  })

  it('does not judge a display throttled to about 30 Hz', () => {
    const monitor = createFrameMonitor({ tier: 0, warmupMs: 0 })
    const { verdict } = run(monitor, { start: 0, ms: 8000, fps: 30 })
    expect(verdict).toBeNull()
    expect(monitor.tier).toBe(0)
  })

  it('ignores the gap after a stall or a hidden tab', () => {
    const monitor = createFrameMonitor({ tier: 0, warmupMs: 0 })
    let verdict = null
    let t = 0
    for (let i = 0; i < 100; i++) {
      t += 16
      verdict = monitor.frame(t, true) ?? verdict
    }
    // Back after 30 s hidden: one huge gap, then smooth again.
    t += 30000
    verdict = monitor.frame(t, true) ?? verdict
    for (let i = 0; i < 200; i++) {
      t += 16
      verdict = monitor.frame(t, true) ?? verdict
    }
    expect(verdict).toBeNull()
  })

  it('adds the bursts of separate animations together', () => {
    const monitor = createFrameMonitor({ tier: 0, warmupMs: 0 })
    let t = 0
    let verdict = null
    // Eight half-second hovers at 30 fps, a second of rest between them.
    for (let burst = 0; burst < 8 && !verdict; burst++) {
      t += 1000
      const r = run(monitor, { start: t, ms: 500, fps: 24 })
      verdict = r.verdict
      t = r.end
    }
    expect(verdict).toBe('down')
  })

  it('steps through every tier, then asks for the poster under 12 fps', () => {
    const monitor = createFrameMonitor({ tier: 0, warmupMs: 0 })
    let t = 0
    const seen = []
    for (let i = 0; i < 6; i++) {
      const r = run(monitor, { start: t + 20, ms: 2500, fps: 10 })
      t = r.end
      if (r.verdict) seen.push(r.verdict)
    }
    expect(seen.slice(0, 3)).toEqual(['down', 'down', 'poster'])
    expect(monitor.tier).toBe(LOWEST)
  })

  it('stays on the lowest tier at 30 fps: only a crawl gets the poster', () => {
    const monitor = createFrameMonitor({ tier: LOWEST, warmupMs: 0 })
    const { verdict } = run(monitor, { start: 0, ms: 6000, fps: 30 })
    expect(verdict).toBeNull()
  })
})

describe('useQuality', () => {
  const slow = (onFrame, from, ms, gap = 50) => {
    let t = from
    for (; t < from + ms; t += gap) {
      act(() =>
        onFrame({
          now: t,
          chained: true,
          calls: 10,
          triangles: 1000,
          targets: 3,
          pixelRatio: 1,
        }),
      )
    }
    return t
  }

  it('starts on the tier for the device and steps down on slow frames', () => {
    const { result } = renderHook(() => useQuality({}))
    expect(result.current.tier.name).toBe('high')
    slow(result.current.onFrame, 0, 4000)
    expect(result.current.tier.name).toBe('medium')
  })

  it('does not step down when pinned, or on a software renderer', () => {
    const pinned = renderHook(() => useQuality({ pinned: 0 }))
    slow(pinned.result.current.onFrame, 0, 9000)
    expect(pinned.result.current.tier.name).toBe('high')
    expect(pinned.result.current.pinned).toBe(true)
    const software = renderHook(() => useQuality({ software: true }))
    slow(software.result.current.onFrame, 0, 9000)
    expect(software.result.current.tier.name).toBe('low')
  })

  it('calls onPoster once the lowest tier crawls', () => {
    const onPoster = vi.fn()
    const { result } = renderHook(() =>
      useQuality({ pinned: null, phone: false, onPoster }),
    )
    let t = 0
    for (let i = 0; i < 6; i++)
      t = slow(result.current.onFrame, t + 20, 4000, 120)
    expect(onPoster).toHaveBeenCalled()
  })

  it('publishes the latest numbers for the HUD', () => {
    const { result } = renderHook(() => useQuality({ pinned: 0 }))
    act(() =>
      result.current.onFrame({
        now: 1,
        chained: false,
        calls: 7,
        triangles: 99,
        targets: 14,
        pixelRatio: 2,
      }),
    )
    expect(result.current.stats.get()).toMatchObject({
      calls: 7,
      triangles: 99,
      targets: 14,
      pixelRatio: 2,
    })
  })
})

describe('createStatsBus', () => {
  it('starts empty and returns what was published', () => {
    const bus = createStatsBus()
    expect(bus.get().calls).toBe(0)
    bus.publish({ fps: 60, calls: 1, triangles: 2, targets: 3, pixelRatio: 1 })
    expect(bus.get().fps).toBe(60)
  })
})
