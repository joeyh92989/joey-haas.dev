import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIGHT_KEY, useRoomLight } from './useRoomLight.js'

function at(hour, minute = 0) {
  vi.setSystemTime(new Date(2026, 11, 18, hour, minute, 0))
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  at(16)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useRoomLight (#856)', () => {
  it('defaults to Auto and resolves the local hour on mount', () => {
    const { result } = renderHook(() => useRoomLight())
    expect(result.current.choice).toBe('auto')
    expect(result.current.preset).toBe('golden')
  })

  it('a stored preset wins over the clock', () => {
    localStorage.setItem(LIGHT_KEY, JSON.stringify('dusk'))
    const { result } = renderHook(() => useRoomLight())
    expect(result.current).toMatchObject({ choice: 'dusk', preset: 'dusk' })
  })

  it.each(['"midnight"', '3', 'true', '{not json'])(
    'junk (%s) is Auto',
    (raw) => {
      localStorage.setItem(LIGHT_KEY, raw)
      const { result } = renderHook(() => useRoomLight())
      expect(result.current.choice).toBe('auto')
    },
  )

  it('a choice is stored, and an unknown one is ignored', () => {
    const { result } = renderHook(() => useRoomLight())
    act(() => result.current.setChoice('night'))
    expect(result.current).toMatchObject({ choice: 'night', preset: 'night' })
    expect(localStorage.getItem(LIGHT_KEY)).toBe('"night"')
    act(() => result.current.setChoice('noon'))
    expect(result.current.choice).toBe('night')
    act(() => result.current.setChoice('auto'))
    expect(result.current).toMatchObject({ choice: 'auto', preset: 'golden' })
    expect(localStorage.getItem(LIGHT_KEY)).toBe('"auto"')
  })

  it('with storage that throws, it is Auto and a choice still holds for the visit', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const { result } = renderHook(() => useRoomLight())
    expect(result.current.choice).toBe('auto')
    act(() => result.current.setChoice('morning'))
    expect(result.current.preset).toBe('morning')
  })

  it('Auto moves to the next preset at the hour boundary', () => {
    at(17, 59)
    const { result } = renderHook(() => useRoomLight())
    expect(result.current.preset).toBe('golden')
    act(() => {
      vi.advanceTimersByTime(61_000)
    })
    expect(result.current.preset).toBe('dusk')
    // And the timer re-arms for the hour after.
    for (let i = 0; i < 3; i++) {
      act(() => {
        vi.advanceTimersByTime(3600_100)
      })
    }
    expect(result.current.preset).toBe('night')
  })

  it('a pinned preset does not move at the boundary', () => {
    localStorage.setItem(LIGHT_KEY, JSON.stringify('golden'))
    at(17, 59)
    const { result } = renderHook(() => useRoomLight())
    act(() => {
      vi.advanceTimersByTime(61_000)
    })
    expect(result.current.preset).toBe('golden')
  })

  it('Auto re-resolves when the tab becomes visible', () => {
    const { result } = renderHook(() => useRoomLight())
    expect(result.current.preset).toBe('golden')
    // Time passes while the tab sleeps: the timer never ran.
    at(22)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current.preset).toBe('night')
  })

  it('a hidden tab does not re-resolve', () => {
    const { result } = renderHook(() => useRoomLight())
    at(22)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current.preset).toBe('golden')
  })

  it.each(['focus', 'pageshow'])('Auto re-resolves on window %s', (name) => {
    const { result } = renderHook(() => useRoomLight())
    expect(result.current.preset).toBe('golden')
    at(22)
    act(() => {
      window.dispatchEvent(new Event(name))
    })
    expect(result.current.preset).toBe('night')
  })

  it('stops listening for focus and pageshow on unmount', () => {
    const remove = vi.spyOn(window, 'removeEventListener')
    const { unmount } = renderHook(() => useRoomLight())
    unmount()
    const names = remove.mock.calls.map((c) => c[0])
    expect(names).toContain('focus')
    expect(names).toContain('pageshow')
    remove.mockRestore()
  })

  it('stops listening and clears its timer on unmount', () => {
    const { unmount } = renderHook(() => useRoomLight())
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
