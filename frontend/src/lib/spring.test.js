import { describe, expect, it } from 'vitest'
import { DEFAULT_SPRING, snap, step } from './spring.js'

function run(seconds, fps, from = 0, target = 1, config) {
  let s = { value: from, velocity: 0 }
  const dt = 1 / fps
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    s = step(s.value, s.velocity, target, dt, config)
  }
  return s
}

describe('step', () => {
  it('converges to the target', () => {
    const s = run(2, 60)
    expect(s.value).toBeCloseTo(1, 4)
    expect(Math.abs(s.velocity)).toBeLessThan(1e-3)
  })

  it('never overshoots the target by more than 1 %', () => {
    let s = { value: 0, velocity: 0 }
    let max = 0
    for (let i = 0; i < 240; i++) {
      s = step(s.value, s.velocity, 1, 1 / 60)
      max = Math.max(max, s.value)
    }
    expect(max).toBeLessThanOrEqual(1.01)
  })

  it('does not overshoot going down either', () => {
    let s = { value: 1, velocity: 0 }
    let min = 1
    for (let i = 0; i < 240; i++) {
      s = step(s.value, s.velocity, 0, 1 / 60)
      min = Math.min(min, s.value)
    }
    expect(min).toBeGreaterThanOrEqual(-0.01)
  })

  it('is frame-rate independent: 30 vs 120 fps agree after 1 s', () => {
    const a = run(0.2, 30)
    const b = run(0.2, 120)
    expect(a.value).toBeCloseTo(b.value, 3)
    expect(run(1, 30).value).toBeCloseTo(run(1, 120).value, 3)
  })

  it('moves toward the target from the first step', () => {
    expect(step(0, 0, 1, 1 / 60).value).toBeGreaterThan(0)
  })

  it('holds still at the target', () => {
    expect(step(1, 0, 1, 1 / 60)).toEqual({ value: 1, velocity: 0 })
  })

  it('leaves the state alone for dt <= 0', () => {
    expect(step(0.3, 0.2, 1, 0)).toEqual({ value: 0.3, velocity: 0.2 })
  })

  it('settles cleanly on a huge dt (a backgrounded tab)', () => {
    const s = step(0, 0, 1, 30)
    expect(s.value).toBeGreaterThan(0.99)
    expect(s.value).toBeLessThanOrEqual(1.01)
  })

  it('supports other constants, still without NaN', () => {
    const s = run(1, 60, 0, 1, { stiffness: 300, damping: 10 })
    expect(Number.isFinite(s.value)).toBe(true)
    const t = run(1, 60, 0, 1, { stiffness: 50, damping: 40 })
    expect(Number.isFinite(t.value)).toBe(true)
  })

  it('default constants are critically damped', () => {
    expect(DEFAULT_SPRING.damping).toBeCloseTo(
      2 * Math.sqrt(DEFAULT_SPRING.stiffness),
    )
  })
})

describe('snap', () => {
  it('returns the target at rest', () => {
    expect(snap(0, 0, 5)).toEqual({ value: 5, velocity: 0 })
  })
})
