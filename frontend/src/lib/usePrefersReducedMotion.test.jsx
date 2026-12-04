import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePrefersReducedMotion } from './usePrefersReducedMotion.js'

function stubMatchMedia(initial) {
  let matches = initial
  const listeners = new Set()
  const queries = []
  vi.stubGlobal('matchMedia', (query) => {
    queries.push(query)
    return {
      get matches() {
        return matches
      },
      addEventListener: (_, fn) => listeners.add(fn),
      removeEventListener: (_, fn) => listeners.delete(fn),
    }
  })
  return {
    queries,
    set(next) {
      matches = next
      listeners.forEach((fn) => fn())
    },
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('usePrefersReducedMotion', () => {
  it('is false where matchMedia is missing (jsdom)', () => {
    const { result } = renderHook(() => usePrefersReducedMotion())
    expect(result.current).toBe(false)
  })

  it('asks for prefers-reduced-motion: reduce', () => {
    const mm = stubMatchMedia(true)
    const { result } = renderHook(() => usePrefersReducedMotion())
    expect(result.current).toBe(true)
    expect(mm.queries).toContain('(prefers-reduced-motion: reduce)')
  })

  it('follows changes', () => {
    const mm = stubMatchMedia(false)
    const { result } = renderHook(() => usePrefersReducedMotion())
    expect(result.current).toBe(false)
    act(() => mm.set(true))
    expect(result.current).toBe(true)
  })
})
