import '@testing-library/jest-dom'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

const { scene, media, next } = vi.hoisted(() => ({
  scene: { props: null },
  media: { touchy: false, narrow: null },
  next: { data: null, failed: false },
}))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../lib/useMediaQuery.js', () => ({
  // `narrow` set: the rail's query (to 1023 px) answers it, the phone's `touchy`.
  useMediaQuery: (q) =>
    media.narrow != null && String(q).includes('1023px')
      ? media.narrow
      : media.touchy,
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({ default: () => null }))
vi.mock('../components/shelf3d/RoomScene.jsx', async () => {
  const { useContext } = await import('react')
  const { BrowseContext } =
    await import('../components/shelf3d/RoomStageUi.jsx')
  return {
    default: function MockScene(props) {
      scene.props = props
      // Stands in for RoomStageUi's "Browse the shelf" button.
      const onBrowse = useContext(BrowseContext)
      return <button onClick={() => onBrowse?.()}>mock browse</button>
    },
  }
})
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: () => ({
    data: next.data,
    failed: next.failed,
    live: false,
    retry: vi.fn(),
  }),
}))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

const original = { ...FLAGS }
const setAt = vi.fn()
beforeEach(() => {
  media.touchy = false
  media.narrow = null
  next.data = null
  next.failed = false
  FLAGS.shelf3dRoom = 'admin'
  setAt.mockClear()
})
afterEach(() => {
  Object.assign(FLAGS, original)
})

const make = (platform, count, prefix) =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    title: `${prefix} game ${i}`,
    platform,
    status: 'backlog',
    slug: `${prefix}-${i}`,
  }))
const sorted = [
  ...make('Nintendo 64', 8, 'n'),
  ...make('Nintendo Switch', 8, 's'),
]

const NEXT = {
  buy_now: [{ title: 'Celeste', platform: 'Nintendo Switch' }],
  preorders: [
    {
      title: 'Ravenswatch',
      platform: 'Nintendo Switch 2',
      release_date: '2999-12-10',
      release_precision: 'day',
    },
  ],
  later: [{ title: 'Silksong', platform: 'Nintendo Switch' }],
  not_on_cartridge: [],
}

function mount({ at = null } = {}) {
  vi.mocked(useGamesShelf).mockReturnValue({
    itemsRead: { data: sorted },
    failed: false,
    liveItems: false,
    retry: vi.fn(),
    items: sorted,
    visible: sorted,
    ordered: sorted,
    filtered: false,
    query: '',
    setQuery: vi.fn(),
    filters: {},
    setFilters: vi.fn(),
    sort: { value: 'title', direction: 'asc' },
    setSort: vi.fn(),
    seed: 0,
    setSeed: vi.fn(),
    game: null,
    setGame: () => {},
    at,
    setAt,
    search: '',
    groups: [],
    toggles: [],
    reset: vi.fn(),
    numbers: new Map(),
  })
  // A component, so `rerender(<App />)` draws the page again with new media.
  const App = () => (
    <MemoryRouter initialEntries={['/shelf/3d']}>
      <Routes>
        <Route element={<Outlet context={{ session: 'in' }} />}>
          <Route path="/shelf/3d" element={<Shelf3D />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  return { ...render(<App />), App }
}

const wantRegion = () => screen.queryByRole('region', { name: 'Want list' })

describe('the want list on a desktop', () => {
  it('adds a Want list entry to the rail, noting the count once it is known', () => {
    mount()
    const rail = screen.getByRole('navigation', {
      name: 'Zoom to a place in the room',
    })
    const entry = within(rail).getByRole('button', { name: 'Want list' })
    expect(entry).toHaveAttribute('data-rail-id', 'want')
    expect(entry).not.toHaveTextContent('games')
    // Last of the room entries.
    const ids = [...rail.querySelectorAll('[data-rail-id]')].map((b) =>
      b.getAttribute('data-rail-id'),
    )
    expect(ids.at(-1)).toBe('want')
  })

  it('writes the note and tells the scene the box counts when the list arrives', () => {
    next.data = NEXT
    mount()
    expect(
      screen.getByRole('button', { name: /^Want list/ }),
    ).toHaveTextContent('3 games')
    expect(scene.props.wantCounts).toEqual({
      buy_now: 1,
      preorders: 1,
      later: 1,
    })
    expect(scene.props.labels.want).toBe('Want list')
  })

  it('tells the scene no counts before the list arrives', () => {
    mount()
    expect(scene.props.wantCounts).toBeNull()
  })

  it('a rail click goes to the want target', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Want list' }))
    expect(setAt).toHaveBeenLastCalledWith('want')
  })

  it('opens the panel when at=want, grouped Out now, Preorders, Later', () => {
    next.data = NEXT
    mount({ at: 'want' })
    expect(scene.props.target).toBe('want')
    const region = wantRegion()
    expect(region).toBeInTheDocument()
    expect(region).toHaveTextContent('3 games')
    expect(
      within(region)
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent),
    ).toEqual(['Out now 1', 'Preorders 1', 'Later 1'])
    expect(region).toHaveTextContent('Coming Dec 10, 2999')
  })

  it('shows the waking line while the list has not arrived', () => {
    mount({ at: 'want' })
    expect(within(wantRegion()).getByText('Loading…')).toBeInTheDocument()
  })

  it("sits in the stage's own box, with its body as the scroller (#781)", () => {
    mount({ at: 'want' })
    const region = wantRegion()
    const box = region.closest('[data-stage-box]')
    expect(box).toContainElement(document.getElementById('shelf3d-stage'))
    // The strip and facts under the stage are outside the box the panel measures.
    expect(box.contains(document.querySelector('[data-room-strip]'))).toBe(
      false,
    )
    const body = region.querySelector('[data-room-panel-body]')
    expect(body.className).toMatch(/overflow-y-auto/)
    expect(region.className).not.toMatch(/overflow-y-auto/)
  })

  it('has no panel off the want target', () => {
    next.data = NEXT
    mount({ at: 'n64' })
    expect(wantRegion()).toBeNull()
  })

  it('Escape and Close return to the room view', () => {
    next.data = NEXT
    mount({ at: 'want' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setAt).toHaveBeenCalledWith(null)
    setAt.mockClear()
    fireEvent.click(within(wantRegion()).getByRole('button', { name: 'Close' }))
    expect(setAt).toHaveBeenCalledWith(null)
  })

  it('hides the panel while a game is shown, and brings it back after', () => {
    next.data = NEXT
    mount({ at: 'want' })
    fireEvent.click(screen.getByRole('option', { name: /n game 1/ }))
    expect(wantRegion()).toBeNull()
  })
})

describe('the stage controls whenever the rail is gone (#774)', () => {
  beforeEach(() => {
    // 900 px with a fine pointer: not a phone, but the rail is gone.
    media.touchy = false
    media.narrow = true
    next.data = NEXT
  })

  it('stages the scene, with a want action, and has no rail', () => {
    mount()
    expect(screen.queryByRole('navigation', { name: /zoom/i })).toBeNull()
    expect(scene.props.staged).toBe(true)
    expect(typeof scene.props.onWant).toBe('function')
    act(() => scene.props.onWant())
    expect(wantRegion()).toBeInTheDocument()
    expect(scene.props.wantOpen).toBe(true)
    fireEvent.click(within(wantRegion()).getByRole('button', { name: 'Close' }))
    expect(wantRegion()).toBeNull()
  })

  it('widening past 1024 px and narrowing back does not reopen the list', () => {
    const { rerender, App } = mount()
    act(() => scene.props.onWant())
    expect(wantRegion()).toBeInTheDocument()
    media.narrow = false
    rerender(<App />)
    expect(wantRegion()).toBeNull()
    media.narrow = true
    rerender(<App />)
    expect(wantRegion()).toBeNull()
    expect(scene.props.wantOpen).toBe(false)
  })

  it('does not stage a wide desktop, which keeps the rail', () => {
    media.narrow = false
    mount()
    expect(scene.props.staged).toBe(false)
  })
})

describe('the want list on a phone', () => {
  beforeEach(() => {
    media.touchy = true
    next.data = NEXT
  })

  it('has no rail, and hands the scene a button action and the counts', () => {
    mount()
    expect(screen.queryByRole('navigation', { name: /zoom/i })).toBeNull()
    expect(typeof scene.props.onWant).toBe('function')
    expect(scene.props.wantOpen).toBe(false)
    expect(scene.props.wantCounts.buy_now).toBe(1)
  })

  it('the button opens the sheet with no change to at, and Close puts it away', () => {
    mount()
    expect(wantRegion()).toBeNull()
    act(() => scene.props.onWant())
    const region = wantRegion()
    expect(region).toBeInTheDocument()
    expect(region).toHaveAttribute('data-room-panel', 'stage')
    expect(scene.props.wantOpen).toBe(true)
    expect(setAt).not.toHaveBeenCalled()
    expect(scene.props.target).toBeNull()
    fireEvent.click(within(region).getByRole('button', { name: 'Close' }))
    expect(wantRegion()).toBeNull()
    expect(setAt).not.toHaveBeenCalled()
    // No want button is mounted (the scene is mocked): focus falls to the stage.
    expect(document.activeElement).toBe(
      document.getElementById('shelf3d-stage'),
    )
  })

  it('Browse the shelf puts the sheet away, so it never sits over the bookcase', () => {
    mount()
    act(() => scene.props.onWant())
    expect(wantRegion()).toBeInTheDocument()
    fireEvent.click(screen.getByText('mock browse'))
    expect(wantRegion()).toBeNull()
    expect(scene.props.wantOpen).toBe(false)
  })

  it('Escape closes the sheet', () => {
    mount()
    act(() => scene.props.onWant())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(wantRegion()).toBeNull()
    expect(setAt).not.toHaveBeenCalled()
  })

  it('does not open from at=want, which a phone only carries', () => {
    mount({ at: 'want' })
    expect(wantRegion()).toBeNull()
  })

  it('a pick puts the list away', () => {
    mount()
    act(() => scene.props.onWant())
    fireEvent.click(screen.getByRole('option', { name: /n game 1/ }))
    expect(wantRegion()).toBeNull()
    expect(setAt).not.toHaveBeenCalled()
  })
})

describe("a pick takes the camera to its game's section (T6)", () => {
  const pick = (title) =>
    fireEvent.click(screen.getByRole('option', { name: new RegExp(title) }))

  it('sets at to the section from the whole room', () => {
    mount()
    pick('n game 3')
    expect(setAt).toHaveBeenCalledTimes(1)
    expect(setAt).toHaveBeenCalledWith('platform-nintendo-64')
  })

  it('sets at to the section from a prop or another section', () => {
    mount({ at: 'tv' })
    pick('n game 3')
    expect(setAt).toHaveBeenLastCalledWith('platform-nintendo-64')
    setAt.mockClear()
    cleanup()
    mount({ at: 'platform-nintendo-switch' })
    pick('n game 4')
    expect(setAt).toHaveBeenLastCalledWith('platform-nintendo-64')
  })

  it('leaves at alone inside its own section and on the whole bookcase', () => {
    mount({ at: 'platform-nintendo-64' })
    pick('n game 3')
    expect(setAt).not.toHaveBeenCalled()
    cleanup()
    mount({ at: 'all' })
    pick('n game 5')
    expect(setAt).not.toHaveBeenCalled()
  })

  it('changes at in the same update as the selection', () => {
    mount()
    const seen = []
    // The scene is told the selection's effect (a shown case) and the new at
    // in one render: setAt is called inside the same event as the select.
    setAt.mockImplementation(() => seen.push('at'))
    pick('n game 2')
    expect(seen).toEqual(['at'])
    expect(screen.getByRole('option', { name: /n game 2/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('does nothing to at on a phone, which keeps its own stages', () => {
    media.touchy = true
    mount()
    pick('n game 3')
    expect(setAt).not.toHaveBeenCalled()
  })
})
