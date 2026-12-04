import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCoverCache } from '../../lib/coverCache.js'
import { useCaseFill } from './caseFill.js'
import { useCoverTexture } from './useCoverTexture.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function useCase(item, cache) {
  const cover = useCoverTexture(item, { active: true, cache })
  return useCaseFill('#445566', undefined, cover)
}

describe('a cover that cannot load', () => {
  it('keeps the plain face and logs nothing when the loader rejects', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const cache = createCoverCache({
      load: () => Promise.reject(new Error('blocked')),
      dispose: vi.fn(),
    })
    const { result } = renderHook(() =>
      useCase({ id: 1, cover_url: 'https://bad.example/x.jpg' }, cache),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(result.current[0]).toBe(result.current[1])
    expect(err).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    err.mockRestore()
    warn.mockRestore()
  })

  it('keeps the plain face without a cover_url, loading nothing', async () => {
    const load = vi.fn()
    const cache = createCoverCache({ load, dispose: vi.fn() })
    const { result } = renderHook(() =>
      useCase({ id: 2, cover_url: null }, cache),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(result.current[0]).toBe(result.current[1])
    expect(load).not.toHaveBeenCalled()
  })
})
