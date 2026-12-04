import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCoverCache } from '../../lib/coverCache.js'
import { useCoverTexture } from './useCoverTexture.js'

const item = { id: 7, cover_url: 'https://img/7.jpg' }

function fakeCache(texture = { t: 1 }) {
  let resolve
  const get = vi.fn(
    () =>
      new Promise((r) => {
        resolve = () => r(texture)
      }),
  )
  const peek = vi.fn(() => texture)
  return { cache: { get, peek }, get, settle: () => resolve(), texture }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useCoverTexture', () => {
  it('is null and requests nothing while inactive', () => {
    const { cache, get } = fakeCache()
    const { result } = renderHook(() =>
      useCoverTexture(item, { active: false, cache }),
    )
    expect(result.current).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('returns the texture once the request resolves', async () => {
    const { cache, get, settle, texture } = fakeCache()
    const { result } = renderHook(() =>
      useCoverTexture(item, { active: true, cache }),
    )
    act(() => vi.advanceTimersByTime(0))
    expect(get).toHaveBeenCalledWith(7, 'https://img/7.jpg')
    expect(result.current).toBeNull()
    await act(async () => settle())
    expect(result.current).toBe(texture)
  })

  it('waits delayMs before requesting', () => {
    const { cache, get } = fakeCache()
    renderHook(() =>
      useCoverTexture(item, { active: true, delayMs: 150, cache }),
    )
    act(() => vi.advanceTimersByTime(149))
    expect(get).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('cancels the delayed request when active turns false', () => {
    const { cache, get } = fakeCache()
    const { rerender } = renderHook(
      ({ active }) => useCoverTexture(item, { active, delayMs: 150, cache }),
      { initialProps: { active: true } },
    )
    act(() => vi.advanceTimersByTime(100))
    rerender({ active: false })
    act(() => vi.advanceTimersByTime(500))
    expect(get).not.toHaveBeenCalled()
  })

  it('returns null again when active turns false after loading', async () => {
    const { cache, settle } = fakeCache()
    const { result, rerender } = renderHook(
      ({ active }) => useCoverTexture(item, { active, cache }),
      { initialProps: { active: true } },
    )
    act(() => vi.advanceTimersByTime(0))
    await act(async () => settle())
    expect(result.current).not.toBeNull()
    rerender({ active: false })
    expect(result.current).toBeNull()
  })

  it('does not request without a cover url or a cache', () => {
    const { cache, get } = fakeCache()
    renderHook(() =>
      useCoverTexture({ id: 1, cover_url: null }, { active: true, cache }),
    )
    const { result } = renderHook(() => useCoverTexture(item, { active: true }))
    act(() => vi.advanceTimersByTime(10))
    expect(get).not.toHaveBeenCalled()
    expect(result.current).toBeNull()
  })

  it('does not set state after unmount', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cache, settle } = fakeCache()
    const { unmount } = renderHook(() =>
      useCoverTexture(item, { active: true, cache }),
    )
    act(() => vi.advanceTimersByTime(0))
    unmount()
    await act(async () => settle())
    expect(err).not.toHaveBeenCalled()
    err.mockRestore()
  })

  it('stays null when the cache resolves null', async () => {
    const { cache, settle } = fakeCache(null)
    const { result } = renderHook(() =>
      useCoverTexture(item, { active: true, cache }),
    )
    act(() => vi.advanceTimersByTime(0))
    await act(async () => settle())
    expect(result.current).toBeNull()
  })

  it('never returns a texture the cache evicted while inactive', async () => {
    const disposed = []
    const cache = createCoverCache({
      load: (url) => Promise.resolve({ url }),
      dispose: (t) => disposed.push(t),
      max: 1,
    })
    const { result, rerender } = renderHook(
      ({ active }) => useCoverTexture(item, { active, cache }),
      { initialProps: { active: true } },
    )
    await act(async () => vi.advanceTimersByTime(0))
    const first = result.current
    expect(first).not.toBeNull()
    rerender({ active: false })
    await cache.get(8, 'https://img/8.jpg')
    expect(disposed).toContain(first)
    rerender({ active: true })
    expect(result.current).toBeNull()
    await act(async () => vi.advanceTimersByTime(0))
    expect(result.current).not.toBeNull()
    expect(result.current).not.toBe(first)
  })
})
