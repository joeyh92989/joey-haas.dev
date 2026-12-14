import { render, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

const { builds, scene, invalidate } = vi.hoisted(() => ({
  invalidate: vi.fn(),
  builds: [],
  scene: {
    added: [],
    add(...o) {
      this.added.push(...o)
    },
    remove(...o) {
      this.added = this.added.filter((x) => !o.includes(x))
    },
  },
}))

const frame = vi.hoisted(() => ({ fn: null }))
const crt = vi.hoisted(() => ({ props: null }))
vi.mock('@react-three/fiber', () => ({
  useThree: (select) => select({ scene, invalidate }),
  useFrame: (fn) => {
    frame.fn = fn
  },
}))
vi.mock('./CrtScreen.jsx', () => ({
  default: (props) => {
    crt.props = props
    return null
  },
}))
// The room's shared cache resolves decoded images; a fake one stands in.
const covers = {
  get: vi.fn((id, url) => Promise.resolve(url ? { url } : null)),
}
const make = (kind, extra = {}) => {
  const b = {
    kind,
    group: { kind },
    disposed: 0,
    dispose: () => b.disposed++,
    ...extra,
  }
  builds.push(b)
  return b
}
vi.mock('./room/buildProps.js', () => ({
  buildProps: () => make('props', { setTheme: vi.fn() }),
}))
vi.mock('./room/buildN64.js', () => ({
  buildN64: () => make('n64', { setLabel: vi.fn() }),
}))
vi.mock('./room/buildSwitchDock.js', () => ({
  buildSwitchDock: () => make('dock'),
}))
const paints = []
vi.mock('./room/buildTallyBoard.js', () => ({
  buildTallyBoard: () =>
    make('board', {
      paint: vi.fn((figures, theme, force) => {
        paints.push([figures, theme, force])
        return true
      }),
    }),
}))

const counts = []
vi.mock('./room/buildWantBox.js', () => ({
  buildWantBox: () =>
    make('want', {
      group: { kind: 'want', visible: true },
      setCounts: vi.fn((next) => {
        counts.push(next)
        return true
      }),
    }),
}))

import RoomProps, { cartridgeGame } from './RoomProps.jsx'
import { BOOKCASE_FRONT_X, VIEWS } from './room/targets.js'

describe('cartridgeGame', () => {
  it('is the first N64 game with a cover', () => {
    const items = [
      { id: 1, platform: 'Nintendo Switch', cover_url: 'x' },
      { id: 2, platform: 'Nintendo 64', cover_url: null },
      { id: 3, platform: 'Nintendo 64', cover_url: 'y' },
    ]
    expect(cartridgeGame(items).id).toBe(3)
    expect(cartridgeGame([])).toBeUndefined()
  })
  it('picks the N64 game played most recently, by either date', () => {
    const items = [
      {
        id: 1,
        platform: 'Nintendo 64',
        cover_url: 'a',
        last_played_on: '2026-03-01',
      },
      {
        id: 2,
        platform: 'Nintendo 64',
        cover_url: 'b',
        playing_since: '2026-05-01',
        last_played_on: '2026-04-01',
      },
      {
        id: 3,
        platform: 'Nintendo 64',
        cover_url: 'c',
        finished_at: '2026-12-01',
      },
      {
        id: 4,
        platform: 'Nintendo Switch',
        cover_url: 'd',
        last_played_on: '2026-12-01',
      },
    ]
    expect(cartridgeGame(items).id).toBe(2)
  })
  it('falls back to Body Harvest when no N64 game has a play date', () => {
    const items = [
      {
        id: 1,
        title: 'Banjo-Kazooie',
        platform: 'Nintendo 64',
        cover_url: 'x',
      },
      { id: 2, title: 'Body Harvest', platform: 'Nintendo 64', cover_url: 'y' },
    ]
    expect(cartridgeGame(items).id).toBe(2)
    const bySlug = [
      { id: 5, title: 'Other', platform: 'Nintendo 64', cover_url: 'x' },
      {
        id: 6,
        slug: 'body-harvest',
        title: 'BH',
        platform: 'Nintendo 64',
        cover_url: 'y',
      },
    ]
    expect(cartridgeGame(bySlug).id).toBe(6)
  })
  it('keeps the old rule when there is no play date and no Body Harvest', () => {
    const items = [
      { id: 1, title: 'Star Fox 64', platform: 'Nintendo 64', cover_url: 'x' },
      {
        id: 2,
        title: 'Banjo-Kazooie',
        platform: 'Nintendo 64',
        cover_url: 'y',
      },
    ]
    expect(cartridgeGame(items).id).toBe(2)
    expect(cartridgeGame(items.slice(0, 1)).id).toBe(1)
  })
  it('prefers Banjo-Kazooie when it is in the collection', () => {
    const items = [
      { id: 1, title: 'Star Fox 64', platform: 'Nintendo 64', cover_url: 'x' },
      {
        id: 2,
        title: 'Banjo-Kazooie',
        platform: 'Nintendo 64',
        cover_url: 'y',
      },
    ]
    expect(cartridgeGame(items).id).toBe(2)
  })
})

describe('RoomProps', () => {
  it('disposes each build exactly once under StrictMode, and keeps the live one', () => {
    builds.length = 0
    const { rerender, unmount } = render(
      <StrictMode>
        <RoomProps theme="dark" items={[]} />
      </StrictMode>,
    )
    const live = builds.filter((b) => b.disposed === 0)
    expect(live.map((b) => b.kind).sort()).toEqual([
      'board',
      'dock',
      'n64',
      'props',
      'want',
    ])
    expect(builds.filter((b) => b.disposed > 1)).toEqual([])
    expect(scene.added.length).toBe(5)

    // a theme flip retunes the props; it does not rebuild
    const before = builds.length
    rerender(
      <StrictMode>
        <RoomProps theme="light" items={[]} />
      </StrictMode>,
    )
    expect(builds.length).toBe(before)
    const props = live.find((b) => b.kind === 'props')
    expect(props.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ lampI: 0 }),
    )

    unmount()
    expect(builds.every((b) => b.disposed === 1)).toBe(true)
    expect(scene.added).toEqual([])
  })
})

describe('RoomProps CRT', () => {
  it('hands the CRT its onDaily (#855)', () => {
    const onDaily = vi.fn()
    render(<RoomProps theme="dark" items={[]} onDaily={onDaily} />)
    expect(crt.props.onDaily).toBe(onDaily)
  })
})

describe('RoomProps want box', () => {
  it('restacks only when a count changes, and draws the defaults with none', () => {
    counts.length = 0
    const { rerender } = render(
      <RoomProps theme="dark" items={[]} wantCounts={null} />,
    )
    expect(counts).toEqual([null])
    const next = { buy_now: 8, preorders: 13, later: 11 }
    rerender(<RoomProps theme="dark" items={[]} wantCounts={next} />)
    expect(counts.at(-1)).toEqual(next)
    const before = counts.length
    rerender(<RoomProps theme="dark" items={[]} wantCounts={{ ...next }} />)
    rerender(<RoomProps theme="light" items={[]} wantCounts={{ ...next }} />)
    expect(counts).toHaveLength(before)
  })
})

describe('RoomProps tally board', () => {
  const figures = { owned: 109, finished: 58, finishedThisYear: 9 }
  const board = () => builds.filter((b) => b.kind === 'board').at(-1)

  it('paints the figures, and repaints only when a number or the theme changes', () => {
    builds.length = 0
    paints.length = 0
    const { rerender } = render(
      <RoomProps theme="dark" items={[]} figures={figures} />,
    )
    expect(paints).toEqual([[figures, 'dark', undefined]])
    // a new object with the same numbers is no change
    rerender(<RoomProps theme="dark" items={[]} figures={{ ...figures }} />)
    expect(paints).toHaveLength(1)
    rerender(
      <RoomProps
        theme="dark"
        items={[]}
        figures={{ ...figures, finished: 59 }}
      />,
    )
    expect(paints).toHaveLength(2)
    expect(paints.at(-1)[0].finished).toBe(59)
    rerender(
      <RoomProps
        theme="light"
        items={[]}
        figures={{ ...figures, finished: 59 }}
      />,
    )
    expect(paints.at(-1)[1]).toBe('light')
    expect(board().paint).toHaveBeenCalledTimes(3)
  })

  it('hands finishedOwned to the board, so its "N of M owned" line can draw', () => {
    paints.length = 0
    const withOwned = { ...figures, finishedOwned: 41 }
    const { rerender } = render(
      <RoomProps theme="dark" items={[]} figures={withOwned} />,
    )
    expect(paints.at(-1)[0].finishedOwned).toBe(41)
    rerender(
      <RoomProps
        theme="dark"
        items={[]}
        figures={{ ...withOwned, finishedOwned: 42 }}
      />,
    )
    expect(paints.at(-1)[0].finishedOwned).toBe(42)
  })

  it('repaints once more, past the dedupe, when the fonts are ready', async () => {
    let ready
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: new Promise((resolve) => (ready = resolve)) },
    })
    try {
      builds.length = 0
      paints.length = 0
      const { unmount } = render(
        <RoomProps theme="dark" items={[]} figures={figures} />,
      )
      expect(paints).toEqual([[figures, 'dark', undefined]])
      ready()
      await waitFor(() => expect(paints).toHaveLength(2))
      expect(paints[1]).toEqual([figures, 'dark', true])
      unmount()
    } finally {
      delete document.fonts
    }
  })

  it('does not repaint for fonts after it unmounted', async () => {
    let ready
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: new Promise((resolve) => (ready = resolve)) },
    })
    try {
      builds.length = 0
      paints.length = 0
      const { unmount } = render(
        <RoomProps theme="dark" items={[]} figures={figures} />,
      )
      unmount()
      ready()
      await Promise.resolve()
      await Promise.resolve()
      expect(paints).toHaveLength(1)
    } finally {
      delete document.fonts
    }
  })

  it('paints dashes before the figures arrive', () => {
    builds.length = 0
    paints.length = 0
    render(<RoomProps theme="dark" items={[]} />)
    expect(paints).toEqual([[null, 'dark', undefined]])
  })
})

describe('RoomProps cartridge label', () => {
  const n64 = (id, url) => ({
    id,
    title: `Game ${id}`,
    platform: 'Nintendo 64',
    cover_url: url,
  })
  const live = () =>
    builds.filter((b) => b.kind === 'n64' && !b.disposed).at(-1)

  it('wears the cover, and goes blank when that game disappears', async () => {
    builds.length = 0
    const { rerender } = render(
      <RoomProps theme="dark" items={[n64(1, 'u1')]} covers={covers} />,
    )
    await waitFor(() =>
      expect(live().setLabel).toHaveBeenLastCalledWith({ url: 'u1' }),
    )
    invalidate.mockClear()
    rerender(<RoomProps theme="dark" items={[]} covers={covers} />)
    expect(live().setLabel).toHaveBeenLastCalledWith(null)
    expect(invalidate).toHaveBeenCalled()
  })

  it('blanks the label before a different game cover arrives', async () => {
    builds.length = 0
    const { rerender } = render(
      <RoomProps theme="dark" items={[n64(1, 'u1')]} covers={covers} />,
    )
    await waitFor(() =>
      expect(live().setLabel).toHaveBeenLastCalledWith({ url: 'u1' }),
    )
    invalidate.mockClear()
    rerender(<RoomProps theme="dark" items={[n64(2, 'u2')]} covers={covers} />)
    const calls = live().setLabel.mock.calls.map(([v]) => v)
    expect(calls.at(-1)).toBeNull()
    await waitFor(() =>
      expect(live().setLabel).toHaveBeenLastCalledWith({ url: 'u2' }),
    )
    expect(invalidate).toHaveBeenCalled()
  })
})

describe('RoomProps want box and the camera (#780)', () => {
  const lookingAt = (tx) => {
    const camera = new THREE.PerspectiveCamera(17, 1.6, 6, 140)
    camera.position.set(tx - 30, 8, 12)
    camera.lookAt(tx, 6, 8)
    // Put the look-at point exactly CAMERA_DISTANCE along the view axis.
    const dir = new THREE.Vector3(tx, 6, 8).sub(camera.position).normalize()
    camera.position.set(tx, 6, 8).addScaledVector(dir, -36)
    camera.lookAt(tx, 6, 8)
    camera.updateMatrixWorld()
    return { camera }
  }

  it('hides the box while the camera looks at the bookcase front, and shows it again', () => {
    builds.length = 0
    render(<RoomProps theme="dark" items={[]} />)
    const want = builds.find((b) => b.kind === 'want')
    frame.fn(lookingAt(BOOKCASE_FRONT_X))
    expect(want.group.visible).toBe(false)
    frame.fn(lookingAt(VIEWS.room.tx))
    expect(want.group.visible).toBe(true)
  })
})
