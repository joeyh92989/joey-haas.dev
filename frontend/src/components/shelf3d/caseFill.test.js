import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Texture } from 'three'
import { coverFit, useCaseFill } from './caseFill.js'

describe('useCaseFill', () => {
  it('gives [+x, plain faces, +z], all plain until the spine exists', () => {
    const { result } = renderHook(() => useCaseFill('#445566'))
    expect(result.current).toHaveLength(3)
    expect(result.current[2]).toBe(result.current[1])
    expect(result.current[0]).toBe(result.current[1])
  })

  it('shares the plain material per colour across cases', () => {
    const a = renderHook(() => useCaseFill('#123456')).result.current
    const b = renderHook(() => useCaseFill('#123456')).result.current
    const c = renderHook(() => useCaseFill('#654321')).result.current
    expect(a[1]).toBe(b[1])
    expect(c[1]).not.toBe(a[1])
  })

  it('puts the texture on the +z material and flags it for compile', () => {
    const tex = new Texture()
    const { result } = renderHook(() => useCaseFill('#445566', tex))
    const face = result.current[2]
    expect(face).not.toBe(result.current[1])
    expect(face.map).toBe(tex)
    expect(result.current[0]).toBe(result.current[1])
  })

  it('disposes the face material, never the texture or the shared plain', () => {
    const tex = new Texture()
    const texDispose = vi.spyOn(tex, 'dispose')
    const { result, rerender, unmount } = renderHook(
      ({ spine }) => useCaseFill('#778899', spine),
      { initialProps: { spine: tex } },
    )
    const plain = result.current[1]
    const face = result.current[2]
    const plainDispose = vi.spyOn(plain, 'dispose')
    const faceDispose = vi.spyOn(face, 'dispose')
    rerender({ spine: undefined })
    expect(faceDispose).toHaveBeenCalledTimes(1)
    unmount()
    expect(plainDispose).not.toHaveBeenCalled()
    expect(texDispose).not.toHaveBeenCalled()
  })
})

describe('coverFit', () => {
  it('stretches a cover close to the face shape', () => {
    expect(coverFit(0.75, 1.35 / 1.7)).toEqual({
      repeat: [1, 1],
      offset: [0, 0],
    })
  })

  it('letterboxes a landscape cover top and bottom, centred', () => {
    const { repeat, offset } = coverFit(1.4, 0.8)
    expect(repeat[0]).toBe(1)
    expect(repeat[1]).toBeCloseTo(1.75)
    expect(offset[1]).toBeCloseTo(-0.375)
  })

  it('pillarboxes a very narrow cover, centred', () => {
    const { repeat, offset } = coverFit(0.4, 0.8)
    expect(repeat).toEqual([2, 1])
    expect(offset).toEqual([-0.5, 0])
  })

  it('falls back to a stretch on nonsense input', () => {
    expect(coverFit(NaN, 0.8).repeat).toEqual([1, 1])
  })
})

describe('useCaseFill cover', () => {
  function cover(w, h) {
    const t = new Texture()
    t.image = { width: w, height: h }
    return t
  }

  it('puts the cover on its own +x material and fits it', () => {
    const tex = cover(400, 300)
    const { result } = renderHook(() =>
      useCaseFill('#445566', undefined, tex, 0.8),
    )
    const [front, plain] = result.current
    expect(front).not.toBe(plain)
    expect(front.map).toBe(tex)
    expect(tex.repeat.y).toBeGreaterThan(1)
  })

  it('disposes the cover material on change, never the texture', () => {
    const tex = cover(300, 400)
    const dispose = vi.spyOn(tex, 'dispose')
    const { result, rerender } = renderHook(
      ({ c }) => useCaseFill('#abcdef', undefined, c),
      { initialProps: { c: tex } },
    )
    const front = result.current[0]
    const frontDispose = vi.spyOn(front, 'dispose')
    rerender({ c: null })
    expect(frontDispose).toHaveBeenCalledTimes(1)
    expect(result.current[0]).toBe(result.current[1])
    expect(dispose).not.toHaveBeenCalled()
  })
})
