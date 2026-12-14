import { act, cleanup, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWakeLock } from './useWakeLock'

/** A sentinel double that tracks release like the real one. */
function sentinel() {
  const s = {
    released: false,
    release: vi.fn(() => {
      s.released = true
      return Promise.resolve()
    }),
  }
  return s
}

function deferred() {
  /** @type {(v: unknown) => void} */
  let resolve = () => {}
  /** @type {(e: unknown) => void} */
  let reject = () => {}
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

const flush = () => act(async () => {})

describe('useWakeLock', () => {
  let request

  beforeEach(() => {
    request = vi.fn(() => Promise.resolve(sentinel()))
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    })
  })
  afterEach(() => {
    cleanup()
    delete navigator.wakeLock
    setVisibility('visible')
  })

  it('reports unsupported and does nothing without the API', () => {
    delete navigator.wakeLock
    const { result } = renderHook(() => useWakeLock(true))
    expect(result.current).toEqual({ supported: false, error: null })
  })

  it('acquires a screen lock while active, not while inactive', async () => {
    const { result, rerender } = renderHook(({ on }) => useWakeLock(on), {
      initialProps: { on: false },
    })
    await flush()
    expect(request).not.toHaveBeenCalled()
    expect(result.current.supported).toBe(true)
    rerender({ on: true })
    await flush()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('screen')
    expect(result.current.error).toBeNull()
  })

  it('releases when it goes inactive and when it unmounts', async () => {
    const first = sentinel()
    const second = sentinel()
    request.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const { rerender, unmount } = renderHook(({ on }) => useWakeLock(on), {
      initialProps: { on: true },
    })
    await flush()
    rerender({ on: false })
    expect(first.release).toHaveBeenCalledTimes(1)
    rerender({ on: true })
    await flush()
    unmount()
    expect(second.release).toHaveBeenCalledTimes(1)
  })

  it('re-acquires when the page becomes visible after the lock was released', async () => {
    const first = sentinel()
    request.mockResolvedValueOnce(first)
    renderHook(() => useWakeLock(true))
    await flush()
    expect(request).toHaveBeenCalledTimes(1)
    // The browser releases the lock when the tab is hidden.
    first.released = true
    setVisibility('hidden')
    await flush()
    expect(request).toHaveBeenCalledTimes(1)
    setVisibility('visible')
    await flush()
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('does not re-acquire on visible while a live lock is held', async () => {
    renderHook(() => useWakeLock(true))
    await flush()
    setVisibility('visible')
    await flush()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('keeps one request in flight at a time', async () => {
    const d = deferred()
    request.mockReturnValueOnce(d.promise)
    renderHook(() => useWakeLock(true))
    setVisibility('visible')
    setVisibility('visible')
    expect(request).toHaveBeenCalledTimes(1)
    await act(async () => d.resolve(sentinel()))
  })

  it('sets error on NotAllowedError without throwing, and clears it when inactive', async () => {
    request.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    const { result, rerender } = renderHook(({ on }) => useWakeLock(on), {
      initialProps: { on: true },
    })
    await flush()
    expect(result.current.error).toBe('NotAllowedError')
    rerender({ on: false })
    expect(result.current.error).toBeNull()
  })

  it('treats any rejection as an error', async () => {
    request.mockRejectedValueOnce(new Error('boom'))
    const { result } = renderHook(() => useWakeLock(true))
    await flush()
    expect(result.current.error).toBe('boom')
  })

  it('releases a request that resolves after unmount', async () => {
    const d = deferred()
    request.mockReturnValueOnce(d.promise)
    const { unmount } = renderHook(() => useWakeLock(true))
    unmount()
    const late = sentinel()
    await act(async () => d.resolve(late))
    expect(late.release).toHaveBeenCalledTimes(1)
  })

  it('releases a request that resolves after going inactive', async () => {
    const d = deferred()
    request.mockReturnValueOnce(d.promise)
    const { rerender } = renderHook(({ on }) => useWakeLock(on), {
      initialProps: { on: true },
    })
    rerender({ on: false })
    const late = sentinel()
    await act(async () => d.resolve(late))
    expect(late.release).toHaveBeenCalledTimes(1)
  })

  it('leaves no live lock behind under StrictMode', async () => {
    const made = []
    request.mockImplementation(() => {
      const s = sentinel()
      made.push(s)
      return Promise.resolve(s)
    })
    const { unmount } = renderHook(() => useWakeLock(true), {
      wrapper: StrictMode,
    })
    await flush()
    expect(made).toHaveLength(2)
    expect(made.map((s) => s.released)).toEqual([true, false])
    unmount()
    await flush()
    expect(made.every((s) => s.released)).toBe(true)
  })

  it('swallows a failing release', async () => {
    const s = sentinel()
    s.release.mockRejectedValue(new Error('gone'))
    request.mockResolvedValueOnce(s)
    const { unmount } = renderHook(() => useWakeLock(true))
    await flush()
    expect(() => unmount()).not.toThrow()
    await flush()
  })
  it('makes no request on mount while the page is hidden, then acquires on visible', async () => {
    setVisibility('hidden')
    renderHook(() => useWakeLock(true))
    await flush()
    expect(request).not.toHaveBeenCalled()
    setVisibility('visible')
    await flush()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('retries after a rejection when a visible event arrived mid-request', async () => {
    const d = deferred()
    request.mockReturnValueOnce(d.promise)
    const { result } = renderHook(() => useWakeLock(true))
    setVisibility('visible')
    expect(request).toHaveBeenCalledTimes(1)
    await act(async () => d.reject(new DOMException('no', 'NotAllowedError')))
    await flush()
    expect(request).toHaveBeenCalledTimes(2)
    expect(result.current.error).toBeNull()
  })

  it('does not retry a pending visible event once the page is hidden again', async () => {
    const d = deferred()
    request.mockReturnValueOnce(d.promise)
    renderHook(() => useWakeLock(true))
    setVisibility('visible')
    setVisibility('hidden')
    await act(async () => d.resolve(sentinel()))
    await flush()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('reports a synchronously throwing request and retries on a later visible', async () => {
    request.mockImplementationOnce(() => {
      throw new TypeError('sync boom')
    })
    const { result } = renderHook(() => useWakeLock(true))
    await flush()
    expect(result.current.error).toBe('TypeError')
    setVisibility('visible')
    await flush()
    expect(request).toHaveBeenCalledTimes(2)
    expect(result.current.error).toBeNull()
  })
})
