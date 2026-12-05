import { act, fireEvent, render, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { frame, media, select, made, invalidate } = vi.hoisted(() => ({
  invalidate: vi.fn(),
  frame: { fn: null },
  media: { reduced: false },
  select: vi.fn(),
  made: [],
}))

vi.mock('@react-three/fiber', () => ({
  useFrame: (fn) => {
    frame.fn = fn
  },
  useThree: (pick) =>
    pick({ invalidate, gl: { domElement: document.createElement('canvas') } }),
}))
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    ShaderMaterial: class extends actual.ShaderMaterial {
      constructor(params) {
        super(params)
        made.push(this)
      }
    },
  }
})
vi.mock('../../lib/usePrefersReducedMotion.js', () => ({
  usePrefersReducedMotion: () => media.reduced,
}))
vi.mock('./SelectionContext.jsx', () => ({
  useShelfSelectionActions: () => ({ select }),
}))

import CrtScreen, {
  FLICKER_HZ,
  isSoftwareRenderer,
  activeGame,
  paintIdle,
  paintNowPlaying,
  useCrtFlicker,
  platformLine,
  tickCrt,
} from './CrtScreen.jsx'

const items = [
  { id: 'a', title: 'Alpha', status: 'finished', platform: 'Nintendo 64' },
  {
    id: 'b',
    title: 'Beta Quest',
    status: 'active',
    platform: 'Nintendo Switch 2',
    cover_url: 'https://img/b.jpg',
  },
  { id: 'c', title: 'Gamma', status: 'active' },
]

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  made.length = 0
  media.reduced = false
})
afterEach(() => {
  vi.restoreAllMocks()
  select.mockClear()
  invalidate.mockClear()
  vi.useRealTimers()
  document.body.style.cursor = ''
})

/** The fake 2D context: records text and counts draws. */
function fakeContext() {
  return {
    texts: [],
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    drawImage: vi.fn(),
    fillText(text) {
      this.texts.push(text)
    },
    measureText: (t) => ({ width: t.length * 10 }),
  }
}

/** The props React holds for a rendered element, to see which handlers were attached. */
function reactProps(el) {
  return el[Object.keys(el).find((k) => k.startsWith('__reactProps'))]
}

describe('activeGame', () => {
  it('is the first game that is being played', () => {
    expect(activeGame(items).id).toBe('b')
  })
  it('is undefined when nothing is being played, or there are no items', () => {
    expect(activeGame([items[0]])).toBeUndefined()
    expect(activeGame(undefined)).toBeUndefined()
  })
})

describe('platformLine', () => {
  it('names the console in plain words', () => {
    expect(platformLine({ platform: 'Nintendo Switch 2' })).toBe('SWITCH 2')
    expect(platformLine({ platform: 'Nintendo Switch' })).toBe('SWITCH')
    expect(platformLine({ platform: 'Nintendo 64' })).toBe('CARTRIDGE')
    expect(platformLine({})).toBe('')
  })
})

describe('paintNowPlaying', () => {
  it('writes the label, the title and the catalogue number', () => {
    const g = fakeContext()
    paintNowPlaying(g, items[1], 12, null)
    expect(g.texts).toEqual(
      expect.arrayContaining([
        'NOW PLAYING',
        'Beta Quest',
        'SWITCH 2',
        'NO. 012',
      ]),
    )
    expect(g.drawImage).not.toHaveBeenCalled()
  })
  it('draws the cover once it is there', () => {
    const g = fakeContext()
    paintNowPlaying(g, items[1], 12, { width: 100, height: 150 })
    // the cover itself, and the blurred backdrop is skipped without a 2D canvas
    expect(g.drawImage).toHaveBeenCalled()
  })
})

describe('paintNowPlaying cover fit', () => {
  it('clamps a 16:9 cover to the box and keeps its aspect', () => {
    const g = fakeContext()
    paintNowPlaying(g, items[1], 1, { width: 1600, height: 900 })
    const [, , , w, h] = g.drawImage.mock.calls.at(-1)
    expect(w).toBeLessThanOrEqual(150)
    expect(w / h).toBeCloseTo(16 / 9, 1)
  })
  it('survives a zero-height cover', () => {
    const g = fakeContext()
    expect(() =>
      paintNowPlaying(g, items[1], 1, { width: 100, height: 0 }),
    ).not.toThrow()
    expect(g.drawImage).not.toHaveBeenCalled()
  })
})

describe('paintIdle', () => {
  it('draws bars and no text', () => {
    const g = fakeContext()
    paintIdle(g)
    expect(g.fillRect.mock.calls.length).toBeGreaterThan(7)
    expect(g.texts).toEqual([])
  })
})

describe('CrtScreen', () => {
  it('selects the Playing game when the screen is clicked', () => {
    const { container } = render(<CrtScreen items={items} />)
    fireEvent.click(container.querySelector('primitive'))
    expect(select).toHaveBeenCalledTimes(1)
    expect(select).toHaveBeenCalledWith('b')
  })

  it('attaches no pointer handlers when no game is being played', () => {
    const { container } = render(<CrtScreen items={[items[0]]} />)
    const el = container.querySelector('primitive')
    const props = reactProps(el)
    expect(props.onClick).toBeUndefined()
    expect(props.onPointerOver).toBeUndefined()
    expect(props.onPointerOut).toBeUndefined()
    fireEvent.click(el)
    fireEvent.pointerOver(el)
    expect(select).not.toHaveBeenCalled()
    expect(document.body.style.cursor).toBe('')
  })

  it('takes no click or cursor while a search hides the Playing game', () => {
    const { container, rerender } = render(
      <CrtScreen items={items} matched={new Set(['a'])} />,
    )
    const el = container.querySelector('primitive')
    expect(reactProps(el).onClick).toBeUndefined()
    fireEvent.click(el)
    fireEvent.pointerOver(el)
    expect(select).not.toHaveBeenCalled()
    expect(document.body.style.cursor).toBe('')
    rerender(<CrtScreen items={items} matched={new Set(['b'])} />)
    fireEvent.click(container.querySelector('primitive'))
    expect(select).toHaveBeenCalledWith('b')
  })

  it('clears a hover cursor when the search then hides the game', () => {
    const { container, rerender } = render(<CrtScreen items={items} />)
    fireEvent.pointerOver(container.querySelector('primitive'))
    expect(document.body.style.cursor).toBe('pointer')
    rerender(<CrtScreen items={items} matched={new Set()} />)
    expect(document.body.style.cursor).toBe('')
  })

  it('survives StrictMode and a failed cover', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      fakeContext(),
    )
    const covers = { get: vi.fn(() => Promise.reject(new Error('nope'))) }
    const { container } = render(
      <StrictMode>
        <CrtScreen items={items} covers={covers} />
      </StrictMode>,
    )
    fireEvent.click(container.querySelector('primitive'))
    expect(select).toHaveBeenCalledWith('b')
  })

  it('shows the pointer cursor on hover and clears it on leave and unmount', () => {
    const { container, unmount } = render(<CrtScreen items={items} />)
    const el = container.querySelector('primitive')
    fireEvent.pointerOver(el)
    expect(document.body.style.cursor).toBe('pointer')
    fireEvent.pointerOut(el)
    expect(document.body.style.cursor).toBe('')
    fireEvent.pointerOver(el)
    unmount()
    expect(document.body.style.cursor).toBe('')
  })

  it('asks the cover cache for the Playing game, and no other', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      fakeContext(),
    )
    const covers = { get: vi.fn(() => Promise.resolve(null)) }
    render(<CrtScreen items={items} covers={covers} />)
    expect(covers.get).toHaveBeenCalledTimes(1)
    expect(covers.get).toHaveBeenCalledWith('b', 'https://img/b.jpg')
  })

  it('runs the flicker clock each frame, and stops it under reduced motion', () => {
    render(<CrtScreen items={items} />)
    const [material] = made
    frame.fn({ clock: { elapsedTime: 3.5 } })
    expect(material.uniforms.time.value).toBe(3.5)
    expect(material.uniforms.still.value).toBe(0)
  })

  it('freezes the flicker under reduced motion', () => {
    media.reduced = true
    render(<CrtScreen items={items} />)
    const [material] = made
    frame.fn({ clock: { elapsedTime: 3.5 } })
    frame.fn({ clock: { elapsedTime: 9 } })
    expect(material.uniforms.time.value).toBe(0)
    expect(material.uniforms.still.value).toBe(1)
  })

  it('frees its geometry, material and texture on unmount', () => {
    const { unmount } = render(<CrtScreen items={items} />)
    const [material] = made
    const material_dispose = vi.spyOn(material, 'dispose')
    const texture_dispose = vi.spyOn(material.uniforms.map.value, 'dispose')
    unmount()
    expect(material_dispose).toHaveBeenCalled()
    expect(texture_dispose).toHaveBeenCalled()
  })
})

describe('tickCrt (direct)', () => {
  it('is a pure clock: reduced motion pins time at 0 and still at 1', () => {
    render(<CrtScreen items={items} />)
    const [material] = made
    tickCrt(material, 7, false)
    expect(material.uniforms.time.value).toBe(7)
    tickCrt(material, 8, true)
    expect(material.uniforms.time.value).toBe(0)
    expect(material.uniforms.still.value).toBe(1)
  })
})

describe('useCrtFlicker', () => {
  const canvas = document.createElement('canvas')
  let observers
  beforeEach(() => {
    vi.useFakeTimers()
    observers = []
    globalThis.IntersectionObserver = class {
      constructor(cb) {
        this.cb = cb
        this.disconnect = vi.fn()
        observers.push(this)
      }
      observe() {}
    }
  })
  afterEach(() => {
    delete globalThis.IntersectionObserver
  })
  const show = (isIntersecting) =>
    act(() => observers[0].cb([{ isIntersecting }]))
  const hide = (hidden) => {
    Object.defineProperty(document, 'visibilityState', {
      value: hidden ? 'hidden' : 'visible',
      configurable: true,
    })
    act(() => document.dispatchEvent(new Event('visibilitychange')))
  }

  it('asks for about 12 frames a second only while on screen', () => {
    renderHook(() => useCrtFlicker(canvas, invalidate, false))
    vi.advanceTimersByTime(1000)
    expect(invalidate).not.toHaveBeenCalled()
    show(true)
    vi.advanceTimersByTime(1000)
    expect(invalidate.mock.calls.length).toBeGreaterThanOrEqual(FLICKER_HZ - 1)
    expect(invalidate.mock.calls.length).toBeLessThanOrEqual(FLICKER_HZ)
  })

  it('pauses offscreen and while the tab is hidden, then resumes', () => {
    renderHook(() => useCrtFlicker(canvas, invalidate, false))
    show(true)
    show(false)
    invalidate.mockClear()
    vi.advanceTimersByTime(1000)
    expect(invalidate).not.toHaveBeenCalled()
    show(true)
    hide(true)
    vi.advanceTimersByTime(1000)
    expect(invalidate).not.toHaveBeenCalled()
    hide(false)
    vi.advanceTimersByTime(1000)
    expect(invalidate).toHaveBeenCalled()
  })

  it('runs no timer under reduced motion', () => {
    renderHook(() => useCrtFlicker(canvas, invalidate, true))
    expect(observers).toHaveLength(0)
    vi.advanceTimersByTime(2000)
    expect(invalidate).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops its timer and observer on unmount, and when motion turns off', () => {
    const { unmount, rerender } = renderHook(
      ({ reduced }) => useCrtFlicker(canvas, invalidate, reduced),
      { initialProps: { reduced: false } },
    )
    show(true)
    expect(vi.getTimerCount()).toBe(1)
    rerender({ reduced: true })
    expect(vi.getTimerCount()).toBe(0)
    rerender({ reduced: false })
    observers.at(-1).cb([{ isIntersecting: true }])
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(observers.at(-1).disconnect).toHaveBeenCalled()
  })
})

describe('CrtScreen frames', () => {
  it('asks for a frame once the cover has loaded, and a still one under reduced motion', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      fakeContext(),
    )
    const covers = {
      get: vi.fn(() => Promise.resolve({ image: { width: 10, height: 15 } })),
    }
    render(<CrtScreen items={items} covers={covers} />)
    invalidate.mockClear()
    await act(async () => {})
    expect(invalidate).toHaveBeenCalled()
    media.reduced = true
    invalidate.mockClear()
    render(<CrtScreen items={items} />)
    expect(invalidate).toHaveBeenCalled()
  })
})

describe('isSoftwareRenderer', () => {
  const ctx = (name) => ({
    getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }),
    getParameter: () => name,
  })
  it('spots a CPU rasteriser', () => {
    expect(isSoftwareRenderer(ctx('ANGLE (Google, Vulkan, SwiftShader)'))).toBe(
      true,
    )
    expect(isSoftwareRenderer(ctx('llvmpipe (LLVM 15)'))).toBe(true)
  })
  it('trusts a real GPU, and a context that cannot say', () => {
    expect(isSoftwareRenderer(ctx('Apple M5 Pro'))).toBe(false)
    expect(isSoftwareRenderer(null)).toBe(false)
    expect(isSoftwareRenderer({ getExtension: () => null })).toBe(false)
  })
})
