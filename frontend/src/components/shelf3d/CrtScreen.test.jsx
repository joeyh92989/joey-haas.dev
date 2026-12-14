import { act, fireEvent, render } from '@testing-library/react'
import { StrictMode } from 'react'
import * as THREE from 'three'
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
  isSoftwareRenderer,
  activeGame,
  paintDaily,
  paintIdle,
  paintNowPlaying,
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

describe('paintDaily', () => {
  it('writes the Daily card’s three lines and draws the little board', () => {
    const g = fakeContext()
    paintDaily(g)
    expect(g.texts).toEqual(
      expect.arrayContaining(['TODAY’S DAILY', 'DAILY GAME']),
    )
    expect(g.texts.join(' ')).toContain('Guess the game')
    // the backdrop and 24 blocks (four columns, six guesses), at the least
    expect(g.fillRect.mock.calls.length).toBeGreaterThan(24)
  })
})

/** A game the Daily can use: every column it grades has a value. */
const poolGame = {
  id: 'p',
  title: 'Pool Game',
  type: 'game',
  status: 'finished',
  platform: 'Nintendo 64',
  year: 1998,
  genres: ['Shooter'],
  time_to_beat_hours: 12,
}

describe('CrtScreen with nothing playing (#855)', () => {
  it('paints the Daily card when the Daily has a pool, the bars when it has none', () => {
    const g = fakeContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(g)
    render(<CrtScreen items={[poolGame]} onDaily={vi.fn()} />)
    expect(g.texts).toContain('TODAY’S DAILY')
    const bars = fakeContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(bars)
    render(<CrtScreen items={[items[0]]} onDaily={vi.fn()} />)
    expect(bars.texts).toEqual([])
  })

  it('repaints the Daily card when the pool arrives after the bars', () => {
    const g = fakeContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(g)
    const { rerender } = render(<CrtScreen items={[items[0]]} />)
    expect(g.texts).not.toContain('TODAY’S DAILY')
    rerender(<CrtScreen items={[items[0], poolGame]} />)
    expect(g.texts).toContain('TODAY’S DAILY')
  })

  it('opens the Daily on a click, with the pointer cursor on hover', () => {
    const onDaily = vi.fn()
    const { container } = render(
      <CrtScreen items={[poolGame]} onDaily={onDaily} />,
    )
    const el = container.querySelector('primitive')
    fireEvent.pointerOver(el)
    expect(document.body.style.cursor).toBe('pointer')
    fireEvent.click(el)
    expect(onDaily).toHaveBeenCalledTimes(1)
    expect(select).not.toHaveBeenCalled()
  })

  it('ignores a drag that ends on the screen', () => {
    const onDaily = vi.fn()
    const { container } = render(
      <CrtScreen items={[poolGame]} onDaily={onDaily} />,
    )
    const el = container.querySelector('primitive')
    reactProps(el).onClick({ delta: 12, stopPropagation: vi.fn() })
    expect(onDaily).not.toHaveBeenCalled()
  })

  it('opens the Daily whatever the search hides (the card is not a game)', () => {
    const onDaily = vi.fn()
    const { container } = render(
      <CrtScreen items={[poolGame]} matched={new Set()} onDaily={onDaily} />,
    )
    fireEvent.click(container.querySelector('primitive'))
    expect(onDaily).toHaveBeenCalledTimes(1)
  })

  it('takes no click without onDaily, or with an empty pool', () => {
    const { container, unmount } = render(<CrtScreen items={[poolGame]} />)
    expect(
      reactProps(container.querySelector('primitive')).onClick,
    ).toBeUndefined()
    unmount()
    const onDaily = vi.fn()
    const empty = render(<CrtScreen items={[items[0]]} onDaily={onDaily} />)
    expect(
      reactProps(empty.container.querySelector('primitive')).onClick,
    ).toBeUndefined()
  })

  it('keeps selecting the Playing game when one is on', () => {
    const onDaily = vi.fn()
    const { container } = render(
      <CrtScreen items={[poolGame, ...items]} onDaily={onDaily} />,
    )
    fireEvent.click(container.querySelector('primitive'))
    expect(select).toHaveBeenCalledWith('b')
    expect(onDaily).not.toHaveBeenCalled()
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

  it('under StrictMode, the screen that stays mounted is never disposed', () => {
    const disposed = new Set()
    const orig = THREE.ShaderMaterial.prototype.dispose
    const spy = vi
      .spyOn(THREE.ShaderMaterial.prototype, 'dispose')
      .mockImplementation(function () {
        disposed.add(this)
        return orig.call(this)
      })
    const { container } = render(
      <StrictMode>
        <CrtScreen items={items} />
      </StrictMode>,
    )
    const mesh = container.querySelector('primitive')
    expect(mesh).toBeTruthy()
    const live = made[made.length - 1]
    expect(made.length).toBeGreaterThan(1)
    expect(disposed.has(live)).toBe(false)
    expect(disposed.size).toBe(made.length - 1)
    spy.mockRestore()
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
