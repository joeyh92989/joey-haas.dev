import { describe, expect, it, vi } from 'vitest'
import { hasWebGL } from './webgl.js'

describe('hasWebGL', () => {
  it('is false when the canvas gives no context (as in jsdom)', () => {
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null)
    expect(hasWebGL()).toBe(false)
    spy.mockRestore()
  })

  it('tries webgl2, then webgl', () => {
    const calls = []
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((kind) => {
        calls.push(kind)
        return kind === 'webgl' ? {} : null
      })
    expect(hasWebGL()).toBe(true)
    expect(calls).toEqual(['webgl2', 'webgl'])
    spy.mockRestore()
  })
})
