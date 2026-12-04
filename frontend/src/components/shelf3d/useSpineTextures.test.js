import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useSpineTextures } from './useSpineTextures.js'

const tokens = {
  surface: '#111',
  line: '#222',
  text: '#eee',
  statusActive: '#0a0',
}
const fonts = { mono: 'JetBrains Mono', display: 'Source Serif 4' }
const items = [
  { id: 1, title: 'A', status: 'active', year: 2001 },
  { id: 2, title: 'B', status: 'backlog', year: null },
]
const numbers = new Map([
  [1, 1],
  [2, 2],
])

function options(extra = {}) {
  const live = new Set()
  const make = vi.fn((canvas) => {
    const tex = { canvas }
    live.add(tex)
    return tex
  })
  const dispose = vi.fn((tex) => live.delete(tex))
  const draw = vi.fn()
  const createCanvas = () => ({ width: 0, height: 0, getContext: () => ({}) })
  return {
    live,
    make,
    dispose,
    draw,
    opts: {
      items,
      numbers,
      theme: 'dark',
      tokens,
      fonts,
      make,
      dispose,
      draw,
      createCanvas,
      ...extra,
    },
  }
}

describe('useSpineTextures', () => {
  it('builds a texture per item once fonts are ready', async () => {
    const { opts, make, draw } = options()
    const { result } = renderHook((p) => useSpineTextures(p), {
      initialProps: opts,
    })
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(make).toHaveBeenCalledTimes(2)
    expect(draw).toHaveBeenCalledTimes(2)
    expect(draw.mock.calls[0][1]).toMatchObject({ number: 1, tokens, fonts })
    expect(draw.mock.calls[0][1].size).toEqual({ width: 46, height: 512 })
    expect(result.current.getTexture(1)).toBeDefined()
  })

  it('rebuilds on a theme change without leaking', async () => {
    const { opts, live } = options()
    const { result, rerender } = renderHook((p) => useSpineTextures(p), {
      initialProps: opts,
    })
    await waitFor(() => expect(result.current.ready).toBe(true))
    for (let i = 0; i < 10; i += 1) {
      const theme = i % 2 === 0 ? 'light' : 'dark'
      rerender({ ...opts, theme })
      await waitFor(() => expect(result.current.getTexture(1)).toBeDefined())
    }
    expect(live.size).toBe(2)
  })

  it('disposes everything on unmount', async () => {
    const { opts, live } = options()
    const { result, unmount } = renderHook((p) => useSpineTextures(p), {
      initialProps: opts,
    })
    await waitFor(() => expect(result.current.ready).toBe(true))
    unmount()
    expect(live.size).toBe(0)
  })

  it('waits for document.fonts.ready before drawing', async () => {
    let release
    const ready = new Promise((r) => (release = r))
    const original = document.fonts
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready, load: () => Promise.resolve([]) },
    })
    try {
      const { opts, draw } = options()
      const { result } = renderHook((p) => useSpineTextures(p), {
        initialProps: opts,
      })
      await act(async () => {})
      expect(draw).not.toHaveBeenCalled()
      await act(async () => release())
      await waitFor(() => expect(result.current.ready).toBe(true))
      expect(draw).toHaveBeenCalledTimes(2)
    } finally {
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: original,
      })
    }
  })

  it('redraws a spine whose status changed and disposes the old texture', async () => {
    const { opts, live, make } = options()
    const { result, rerender } = renderHook((p) => useSpineTextures(p), {
      initialProps: opts,
    })
    await waitFor(() => expect(result.current.ready).toBe(true))
    const old = result.current.getTexture(1)
    rerender({
      ...opts,
      items: [{ ...items[0], status: 'finished' }, items[1]],
    })
    await waitFor(() => expect(result.current.getTexture(1)).not.toBe(old))
    expect(make).toHaveBeenCalledTimes(3)
    expect(live.has(old)).toBe(false)
    expect(live.size).toBe(2)
  })

  it('paints an item swapped for another within the same theme', async () => {
    const { opts, live } = options()
    const { result, rerender } = renderHook((p) => useSpineTextures(p), {
      initialProps: opts,
    })
    await waitFor(() => expect(result.current.ready).toBe(true))
    const swapped = { id: 3, title: 'C', status: 'backlog', year: 1999 }
    rerender({
      ...opts,
      items: [items[0], swapped],
      numbers: new Map([
        [1, 1],
        [3, 3],
      ]),
    })
    await waitFor(() => expect(result.current.getTexture(3)).toBeDefined())
    expect(result.current.getTexture(2)).toBeUndefined()
    expect(live.size).toBe(2)
  })
})
