import { afterEach, describe, expect, it, vi } from 'vitest'
import { hasWebGL, isSoftwareGL, resetSoftwareGL } from './webgl.js'

function stubContext(impl) {
  return vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(impl)
}

afterEach(() => {
  vi.restoreAllMocks()
  resetSoftwareGL()
})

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

describe('isSoftwareGL', () => {
  const ctx = (name, loseContext = vi.fn()) => ({
    getExtension: (ext) =>
      ext === 'WEBGL_lose_context'
        ? { loseContext }
        : { UNMASKED_RENDERER_WEBGL: 1 },
    getParameter: () => name,
  })

  it('is true on a CPU rasteriser, and releases the probe context', () => {
    const loseContext = vi.fn()
    stubContext(() => ctx('ANGLE (Google, Vulkan, SwiftShader)', loseContext))
    expect(isSoftwareGL()).toBe(true)
    expect(loseContext).toHaveBeenCalledOnce()
  })

  it('is false on a real GPU, and where there is no WebGL', () => {
    stubContext(() => ctx('Apple M5 Pro'))
    expect(isSoftwareGL()).toBe(false)
    vi.restoreAllMocks()
    stubContext(() => null)
    expect(isSoftwareGL()).toBe(false)
  })
  it('probes once and keeps the answer', () => {
    const spy = stubContext(() => ctx('llvmpipe'))
    expect(isSoftwareGL()).toBe(true)
    expect(isSoftwareGL()).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
