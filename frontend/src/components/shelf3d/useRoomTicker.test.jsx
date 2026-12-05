import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TICK_HZ, useRoomTicker } from './useRoomTicker.js'

const invalidate = vi.fn()
beforeEach(() => invalidate.mockClear())
afterEach(() => vi.useRealTimers())

describe('useRoomTicker', () => {
  const canvas = document.createElement('canvas')
  let observers
  beforeEach(() => {
    vi.useFakeTimers()
    observers = []
    globalThis.IntersectionObserver = class {
      constructor(cb) {
        this.cb = cb
        this.disconnect = vi.fn()
        observers.push(this)
      }
      observe() {}
    }
  })
  afterEach(() => {
    delete globalThis.IntersectionObserver
  })
  const show = (isIntersecting) =>
    act(() => observers[0].cb([{ isIntersecting }]))
  const hide = (hidden) => {
    Object.defineProperty(document, 'visibilityState', {
      value: hidden ? 'hidden' : 'visible',
      configurable: true,
    })
    act(() => document.dispatchEvent(new Event('visibilitychange')))
  }

  it('asks for about 12 frames a second only while on screen', () => {
    renderHook(() => useRoomTicker(canvas, invalidate, false))
    vi.advanceTimersByTime(1000)
    expect(invalidate).not.toHaveBeenCalled()
    show(true)
    vi.advanceTimersByTime(1000)
    expect(invalidate.mock.calls.length).toBeGreaterThanOrEqual(TICK_HZ - 1)
    expect(invalidate.mock.calls.length).toBeLessThanOrEqual(TICK_HZ)
  })

  it('pauses offscreen and while the tab is hidden, then resumes', () => {
    renderHook(() => useRoomTicker(canvas, invalidate, false))
    show(true)
    show(false)
    invalidate.mockClear()
    vi.advanceTimersByTime(1000)
    expect(invalidate).not.toHaveBeenCalled()
    show(true)
    hide(true)
    vi.advanceTimersByTime(1000)
    expect(invalidate).not.toHaveBeenCalled()
    hide(false)
    vi.advanceTimersByTime(1000)
    expect(invalidate).toHaveBeenCalled()
  })

  it('runs no timer under reduced motion', () => {
    renderHook(() => useRoomTicker(canvas, invalidate, true))
    expect(observers).toHaveLength(0)
    vi.advanceTimersByTime(2000)
    expect(invalidate).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops its timer and observer on unmount, and when motion turns off', () => {
    const { unmount, rerender } = renderHook(
      ({ reduced }) => useRoomTicker(canvas, invalidate, reduced),
      { initialProps: { reduced: false } },
    )
    show(true)
    expect(vi.getTimerCount()).toBe(1)
    rerender({ reduced: true })
    expect(vi.getTimerCount()).toBe(0)
    rerender({ reduced: false })
    observers.at(-1).cb([{ isIntersecting: true }])
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(observers.at(-1).disconnect).toHaveBeenCalled()
  })
})
