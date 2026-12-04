import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Texture } from 'three'
import { useCaseFill } from './caseFill.js'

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
