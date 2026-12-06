import { act, render } from '@testing-library/react'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const trackers = vi.hoisted(() => [])
const r3f = vi.hoisted(() => ({
  frames: [],
  invalidate: vi.fn(),
  width: 1280,
}))

vi.mock('@react-three/fiber', () => ({
  useFrame: (cb) => {
    r3f.frames.push(cb)
  },
  useThree: (select) =>
    select({
      invalidate: r3f.invalidate,
      size: { width: r3f.width, height: 800 },
    }),
}))
vi.mock('./RoomCases.jsx', () => ({ artFontsReady: () => Promise.resolve() }))
vi.mock('./room/tracker.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createTracker: () => {
      const tracker = actual.createTracker()
      const dispose = vi.fn(tracker.dispose)
      const made = { ...tracker, dispose }
      trackers.push(made)
      return made
    },
  }
})
vi.mock('./room/tagAtlas.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, buildTagAtlas: vi.fn(actual.buildTagAtlas) }
})

import CoverWall, { placeOverlay } from './CoverWall.jsx'
import { SelectionProvider } from './SelectionContext.jsx'
import { layoutWall, wallGame } from './room/coverWall.js'
import { buildTagAtlas } from './room/tagAtlas.js'

const items = Array.from({ length: 8 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  status: i % 2 ? 'finished' : 'backlog',
  rating: i % 2 ? 8 : null,
}))
const wall = layoutWall({
  games: items.map((item) => wallGame(item.id, [1, 1.8, 1.4])),
  aspect: 16 / 9,
})
const numbers = new Map(items.map((item, i) => [item.id, i + 1]))
const status = { current: { amount: 1, landed: true } }
const refs = { cardRef: { current: null }, ringRef: { current: null } }

function tree(props = {}) {
  return (
    <SelectionProvider>
      <CoverWall
        wall={wall}
        items={items}
        numbers={numbers}
        status={status}
        {...refs}
        {...props}
      />
    </SelectionProvider>
  )
}
const settle = () => act(() => Promise.resolve())

beforeEach(() => {
  r3f.frames.length = 0
  r3f.width = 1280
  buildTagAtlas.mockClear()
  trackers.length = 0
})

describe('CoverWall paper', () => {
  it('draws the tag atlas once for a page', async () => {
    render(tree())
    await settle()
    expect(buildTagAtlas).toHaveBeenCalledTimes(1)
  })

  it('does not draw again for a search keystroke or an unrelated render', async () => {
    const { rerender } = render(tree())
    await settle()
    // New item and number objects with the same content, as a keystroke's render makes.
    rerender(
      tree({
        items: items.map((item) => ({ ...item })),
        numbers: new Map(numbers),
      }),
    )
    await settle()
    rerender(tree({ items: items.map((item) => ({ ...item })) }))
    await settle()
    expect(buildTagAtlas).toHaveBeenCalledTimes(1)
  })

  it('draws again when a tag field changes', async () => {
    const { rerender } = render(tree())
    await settle()
    rerender(
      tree({
        items: items.map((item, i) =>
          i === 3 ? { ...item, rating: 3 } : item,
        ),
      }),
    )
    await settle()
    expect(buildTagAtlas).toHaveBeenCalledTimes(2)
  })

  it('reuses one canvas for every redraw', async () => {
    const { rerender } = render(tree())
    await settle()
    rerender(
      tree({
        items: items.map((item, i) =>
          i === 3 ? { ...item, rating: 3 } : item,
        ),
      }),
    )
    await settle()
    const [first, second] = buildTagAtlas.mock.calls.map((c) => c[1].into)
    expect(first).toBeDefined()
    expect(second).toBe(first)
  })

  it('does not redraw on a resize that flips no tag', async () => {
    const { rerender } = render(tree())
    await settle()
    r3f.width = 1290
    rerender(tree())
    await settle()
    expect(buildTagAtlas).toHaveBeenCalledTimes(1)
  })
})

describe('CoverWall mounting', () => {
  it('keeps its meshes through unmount and remount (StrictMode runs the effects twice)', async () => {
    const { container, unmount } = render(<StrictMode>{tree()}</StrictMode>)
    await settle()
    // The first build was torn down by StrictMode's cleanup; the second stands.
    expect(trackers).toHaveLength(2)
    expect(trackers[0].dispose).toHaveBeenCalledTimes(1)
    expect(trackers[1].dispose).not.toHaveBeenCalled()
    expect(container).toBeTruthy()
    // The frame loop finds live parts: it must not throw on a disposed set.
    const frame = r3f.frames.at(-1)
    expect(() =>
      frame({
        camera: { projectionMatrix: undefined },
        size: { width: 1280, height: 800 },
      }),
    ).not.toThrow()
    expect(buildTagAtlas).toHaveBeenCalled()
    unmount()
    expect(trackers[1].dispose).toHaveBeenCalledTimes(1)
    // A second mount after a full unmount builds again.
    buildTagAtlas.mockClear()
    render(tree())
    await settle()
    expect(buildTagAtlas).toHaveBeenCalledTimes(1)
  })
})

describe('placeOverlay', () => {
  const node = () => {
    const el = document.createElement('div')
    Object.defineProperty(el, 'offsetWidth', { value: 240, configurable: true })
    Object.defineProperty(el, 'offsetHeight', {
      value: 100,
      configurable: true,
    })
    return el
  }
  const camera = {
    projectionMatrix: { elements: new Array(16).fill(0) },
    matrixWorldInverse: { elements: new Array(16).fill(0) },
  }

  it('hides both nodes without a slot', () => {
    const card = node()
    const ring = node()
    placeOverlay({ card, ring, slot: null, ringOn: true, camera, size: {} })
    expect(card.style.visibility).toBe('hidden')
    expect(ring.style.visibility).toBe('hidden')
  })
})
