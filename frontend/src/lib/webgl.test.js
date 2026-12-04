import { afterEach, describe, expect, it, vi } from 'vitest'
import { hasWebGL } from './webgl.js'

function stubContext(impl) {
  return vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(impl)
}

afterEach(() => vi.restoreAllMocks())

describe('hasWebGL', () => {
  it('is false when the canvas gives no context (as in jsdom)', () => {
    stubContext(() => null)
    expect(hasWebGL()).toBe(false)
  })

  it('is false with WebGL 1 only', () => {
    const spy = stubContext((kind) => (kind === 'webgl' ? {} : null))
    expect(hasWebGL()).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith('webgl2')
  })

  it('is true with WebGL 2, and releases the probe context', () => {
    const loseContext = vi.fn()
    stubContext(() => ({ getExtension: () => ({ loseContext }) }))
    expect(hasWebGL()).toBe(true)
    expect(loseContext).toHaveBeenCalledOnce()
  })

  it('is true when the lose-context extension is missing', () => {
    stubContext(() => ({ getExtension: () => null }))
    expect(hasWebGL()).toBe(true)
  })
})
