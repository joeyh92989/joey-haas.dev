import { act, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStepChecklist } from './useStepChecklist'

const key = (slug) => `kitchen:steps:${slug}`

describe('useStepChecklist', () => {
  beforeEach(() => sessionStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('starts empty', () => {
    const { result } = renderHook(() => useStepChecklist('a'))
    expect(result.current.checked.size).toBe(0)
  })

  it('toggles on and off and persists', () => {
    const { result } = renderHook(() => useStepChecklist('a'))
    act(() => result.current.toggle('s1'))
    act(() => result.current.toggle('s2'))
    expect([...result.current.checked].sort()).toEqual(['s1', 's2'])
    expect(JSON.parse(sessionStorage.getItem(key('a'))).sort()).toEqual([
      's1',
      's2',
    ])
    act(() => result.current.toggle('s1'))
    expect([...result.current.checked]).toEqual(['s2'])
    expect(JSON.parse(sessionStorage.getItem(key('a')))).toEqual(['s2'])
  })

  it('reads stored state on mount', () => {
    sessionStorage.setItem(key('a'), JSON.stringify(['s1']))
    const { result } = renderHook(() => useStepChecklist('a'))
    expect([...result.current.checked]).toEqual(['s1'])
  })

  it('reset clears state and storage', () => {
    const { result } = renderHook(() => useStepChecklist('a'))
    act(() => result.current.toggle('s1'))
    act(() => result.current.reset())
    expect(result.current.checked.size).toBe(0)
    expect(sessionStorage.getItem(key('a'))).toBeNull()
  })

  it('switches slug without leaking the old checks', () => {
    const { result, rerender } = renderHook(
      ({ slug }) => useStepChecklist(slug),
      {
        initialProps: { slug: 'a' },
      },
    )
    act(() => result.current.toggle('s1'))
    sessionStorage.setItem(key('b'), JSON.stringify(['x']))
    rerender({ slug: 'b' })
    expect([...result.current.checked]).toEqual(['x'])
    act(() => result.current.toggle('y'))
    expect(JSON.parse(sessionStorage.getItem(key('a')))).toEqual(['s1'])
    rerender({ slug: 'a' })
    expect([...result.current.checked]).toEqual(['s1'])
  })

  it.each([
    ['invalid JSON', '{nope'],
    ['an object', '{"a":1}'],
    ['a non-string array', '[1,2]'],
    ['a mixed array', '["a",2]'],
  ])('treats %s as empty', (_name, raw) => {
    sessionStorage.setItem(key('a'), raw)
    const { result } = renderHook(() => useStepChecklist('a'))
    expect(result.current.checked.size).toBe(0)
  })

  it('survives throwing storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result } = renderHook(() => useStepChecklist('a'))
    expect(result.current.checked.size).toBe(0)
    act(() => result.current.toggle('s1'))
    expect([...result.current.checked]).toEqual(['s1'])
    act(() => result.current.reset())
    expect(result.current.checked.size).toBe(0)
  })
  it('writes storage exactly once per toggle under StrictMode', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const { result } = renderHook(() => useStepChecklist('a'), {
      wrapper: StrictMode,
    })
    act(() => result.current.toggle('s1'))
    expect(setItem).toHaveBeenCalledTimes(1)
    expect([...result.current.checked]).toEqual(['s1'])
  })
})
