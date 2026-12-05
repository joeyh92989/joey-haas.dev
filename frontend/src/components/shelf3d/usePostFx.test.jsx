import { renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state, frame, chains } = vi.hoisted(() => ({
  state: {},
  frame: { fn: null, priority: null },
  chains: [],
}))

vi.mock('@react-three/fiber', () => ({
  useFrame: (fn, priority) => {
    frame.fn = fn
    frame.priority = priority
  },
  useThree: (select) => select(state),
}))
vi.mock('./room/buildPostFx.js', () => ({
  buildPostFx: (options) => {
    const chain = {
      options,
      disposed: 0,
      rendered: [],
      sized: [],
      themes: [],
      targetCount: 14,
      dispose: () => chain.disposed++,
      render: (delta, args) => chain.rendered.push([delta, args]),
      setSize: (s) => chain.sized.push(s),
      setTheme: (t) => chain.themes.push(t),
    }
    chains.push(chain)
    return chain
  },
}))

import { TIERS } from './useQuality.js'
import { grainSeed, usePostFx } from './usePostFx.js'

const focus = { current: { amount: 0, dist: 36 } }

beforeEach(() => {
  chains.length = 0
  Object.assign(state, {
    gl: { render: vi.fn(), getPixelRatio: () => 2, info: { render: {} } },
    scene: {},
    camera: {},
    size: { width: 1280, height: 720 },
    viewport: { dpr: 2 },
    invalidate: vi.fn(),
  })
  state.gl.info.render = { calls: 120, triangles: 90000 }
})

const mount = (props, options = {}) =>
  renderHook((p) => usePostFx({ focus, reduced: false, theme: 'dark', ...p }), {
    initialProps: { tier: TIERS[0], ...props },
    ...options,
  })

describe('usePostFx', () => {
  it('takes over the render at priority 1 and builds the chain at the current size', () => {
    mount()
    expect(frame.priority).toBe(1)
    expect(chains).toHaveLength(1)
    expect(chains[0].options.size).toEqual({
      width: 1280,
      height: 720,
      dpr: 2,
    })
    expect(chains[0].options.tier).toBe(TIERS[0])
  })

  it('disposes the chain on unmount', () => {
    const { unmount } = mount()
    unmount()
    expect(chains.every((c) => c.disposed === 1)).toBe(true)
  })

  it('disposes the old chain and builds a new one on a tier change', () => {
    const { rerender } = mount()
    rerender({ tier: TIERS[1] })
    expect(chains).toHaveLength(2)
    expect(chains[0].disposed).toBe(1)
    expect(chains[1].disposed).toBe(0)
    expect(chains[1].options.tier).toBe(TIERS[1])
    rerender({ tier: TIERS[2] })
    expect(chains[1].disposed).toBe(1)
    expect(chains).toHaveLength(3)
  })

  it('disposes every build exactly once under StrictMode', () => {
    const { rerender, unmount } = mount({}, { wrapper: StrictMode })
    rerender({ tier: TIERS[1] })
    unmount()
    expect(chains.every((c) => c.disposed === 1)).toBe(true)
  })

  it('does not rebuild on a theme change, it retunes', () => {
    const { rerender } = mount()
    rerender({ tier: TIERS[0], theme: 'light' })
    expect(chains).toHaveLength(1)
    expect(chains[0].themes.at(-1)).toBe('light')
  })

  it('resizes with the canvas and the pixel ratio', () => {
    const { rerender } = mount()
    state.size = { width: 800, height: 600 }
    state.viewport = { dpr: 1 }
    rerender({ tier: TIERS[0] })
    expect(chains[0].sized.at(-1)).toEqual({ width: 800, height: 600, dpr: 1 })
  })

  it('renders each frame through the chain with the focus pull, and reports it', () => {
    const onFrame = vi.fn()
    mount({ onFrame })
    focus.current = { amount: 0.5, dist: 10 }
    frame.fn({ camera: state.camera, internal: { frames: 2 } }, 0.016)
    const [delta, args] = chains[0].rendered[0]
    expect(delta).toBe(0.016)
    expect(args).toMatchObject({ amount: 0.5, dist: 10 })
    expect(onFrame).toHaveBeenCalledWith(
      expect.objectContaining({
        chained: true,
        calls: 120,
        triangles: 90000,
        targets: 14,
        pixelRatio: 2,
      }),
    )
    // R3F's real values: 1 is a ticker or event frame's own request.
    frame.fn({ camera: state.camera, internal: { frames: 1 } }, 0.016)
    expect(onFrame.mock.calls[1][0].chained).toBe(false)
    focus.current = { amount: 0, dist: 36 }
  })

  it('never asks for a frame of its own', () => {
    mount()
    state.invalidate.mockClear()
    frame.fn({ camera: state.camera, internal: { frames: 0 } }, 0.016)
    expect(state.invalidate).not.toHaveBeenCalled()
  })

  it('draws plainly in the one frame before the chain exists', () => {
    const { unmount } = mount()
    unmount()
    frame.fn({ camera: state.camera, internal: { frames: 0 } }, 0.016)
    expect(state.gl.render).toHaveBeenCalled()
  })
})

describe('grainSeed', () => {
  it('is steady within a frame and changes about 18 times a second', () => {
    expect(grainSeed(1000, false)).toBe(grainSeed(1000, false))
    expect(grainSeed(1000, false)).not.toBe(grainSeed(1100, false))
    expect(grainSeed(1000, false)).toBe(18)
  })
  it('is frozen at 0 under reduced motion', () => {
    expect(grainSeed(1000, true)).toBe(0)
    expect(grainSeed(99999, true)).toBe(0)
  })
})
