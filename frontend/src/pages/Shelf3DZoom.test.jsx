import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { scene, media } = vi.hoisted(() => ({
  scene: { props: null },
  media: { touchy: false },
}))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: () => media.touchy,
}))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: (props) => {
    scene.props = props
    return <p>room scene</p>
  },
}))
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

beforeEach(() => {
  media.touchy = false
})

const games = [
  ...Array.from({ length: 8 }, (_, i) => ({
    id: `s${i}`,
    title: `Switch ${i}`,
    platform: 'Nintendo Switch',
    status: 'backlog',
  })),
  ...Array.from({ length: 8 }, (_, i) => ({
    id: `n${i}`,
    title: i === 3 ? 'Body Harvest' : `N64 ${i}`,
    platform: 'Nintendo 64',
    status: 'backlog',
    slug: i === 3 ? 'body-harvest' : `n64-${i}`,
    cover_url: `https://example.test/${i}.jpg`,
  })),
]
// The page's sort leaves a Switch game between the N64 games.
const sorted = [games[8], games[0], ...games.slice(9), ...games.slice(1, 8)]
const setAt = vi.fn()
function mount({ at = null, data = sorted } = {}) {
  vi.mocked(useGamesShelf).mockReturnValue({
    itemsRead: { data },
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
  return render(
    <MemoryRouter initialEntries={['/shelf/3d']}>
      <Routes>
        <Route element={<Outlet context={{ session: 'in' }} />}>
          <Route path="/shelf/3d" element={<Shelf3D />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('the Lamp toggle while zoomed (#854)', () => {
  // The unswitched lamp follows the local hour (#1257): pin an evening one.
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 18, 19, 0, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
  })

  it('unzoomed, the scene draws the toggle itself', () => {
    mount()
    expect(scene.props.lampInBar).toBe(false)
    expect(screen.queryByRole('button', { name: 'Lamp' })).toBeNull()
  })

  it('zoomed, the scene leaves it out and the Back bar holds the one toggle', () => {
    mount({ at: 'n64' })
    expect(scene.props.lampInBar).toBe(true)
    const lamps = screen.getAllByRole('button', { name: 'Lamp' })
    expect(lamps).toHaveLength(1)
    const back = screen.getByRole('button', { name: 'Back to the room' })
    expect(lamps[0].parentElement).toBe(back.parentElement)
    // After Back, and the same state as the scene's.
    expect(back.compareDocumentPosition(lamps[0])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(lamps[0]).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(lamps[0])
    expect(lamps[0]).toHaveAttribute('aria-pressed', 'false')
    expect(scene.props.lampOn).toBe(false)
  })
})

describe('the room page on a desktop (#757)', () => {
  beforeEach(() => setAt.mockClear())

  it('stands the bookcase platform first, then the sort; sections follow', () => {
    mount()
    const platforms = scene.props.items.map((i) => i.platform)
    expect(platforms.slice(0, 8)).toEqual(Array(8).fill('Nintendo 64'))
    expect(
      scene.props.items.filter((i) => i.platform === 'Nintendo 64')[0].id,
    ).toBe('n0')
    expect(scene.props.sections.map((s) => s.id)).toEqual([
      'platform-nintendo-64',
      'platform-nintendo-switch',
    ])
    expect(scene.props.labels.n64).toBe('Console')
    expect(scene.props.labels.dock).toBeUndefined()
    expect(scene.props.labels.hoth).toBeUndefined()
    expect(scene.props.labels.rug).toBeUndefined()
  })

  it('draws the rail beside the stage, with the cartridge game in text', () => {
    mount()
    expect(
      screen.getByRole('navigation', { name: 'Zoom to a place in the room' }),
    ).toBeInTheDocument()
    expect(screen.getByText('In the console: Body Harvest')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Whole room' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(
      screen.queryByRole('button', { name: 'Back to the room' }),
    ).toBeNull()
    expect(scene.props.target).toBeNull()
  })

  it('opens on the target in the URL: rail current, scene told, Back shown', () => {
    mount({ at: 'n64' })
    expect(scene.props.target).toBe('n64')
    expect(
      document.querySelector('[data-rail-id][aria-current]'),
    ).toHaveAttribute('data-rail-id', 'n64')
    expect(
      screen.getByRole('button', { name: 'Back to the room' }),
    ).toBeInTheDocument()
  })

  it('opens on a section by its id', () => {
    mount({ at: 'platform-nintendo-64' })
    expect(scene.props.target).toBe('platform-nintendo-64')
  })

  it('takes a target the room does not have as the whole room', () => {
    mount({ at: 'nowhere' })
    expect(scene.props.target).toBeNull()
  })

  it('a rail click writes the target to the URL state', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /^Console/ }))
    expect(setAt).toHaveBeenLastCalledWith('n64')
  })

  it('a click in the room (a proxy) writes it too', () => {
    mount()
    act(() => scene.props.onTarget('board'))
    expect(setAt).toHaveBeenLastCalledWith('board')
  })

  it('Back to the room and Escape both clear the target', () => {
    mount({ at: 'tv' })
    fireEvent.click(screen.getByRole('button', { name: 'Back to the room' }))
    expect(setAt).toHaveBeenLastCalledWith(null)
    setAt.mockClear()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setAt).toHaveBeenCalledWith(null)
  })

  it('Escape does nothing in the whole room', () => {
    mount()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setAt).not.toHaveBeenCalled()
  })
})

describe('the room page below lg and on a phone', () => {
  it('keeps the page sort for the scene, with no clickable places', () => {
    media.touchy = true
    mount()
    expect(scene.props.items.map((i) => i.id)).toEqual(sorted.map((i) => i.id))
    expect(scene.props.onTarget).toBeUndefined()
  })

  it('does not drop an at that it is only carrying', () => {
    media.touchy = true
    setAt.mockClear()
    mount({ at: 'platform-gone' })
    expect(setAt).not.toHaveBeenCalled()
  })
})

describe('an at= that names nothing', () => {
  beforeEach(() => setAt.mockClear())
  it('is removed from the URL once the games are known', () => {
    mount({ at: 'platform-gone' })
    expect(setAt).toHaveBeenCalledWith(null)
  })

  it('is kept while the games are still loading', () => {
    mount({ at: 'platform-nintendo-64', data: null })
    expect(setAt).not.toHaveBeenCalled()
  })

  it('is kept when it names a section or a prop that exists', () => {
    mount({ at: 'platform-nintendo-64' })
    expect(setAt).not.toHaveBeenCalled()
    mount({ at: 'board' })
    expect(setAt).not.toHaveBeenCalled()
  })

  it('falls back to the room for the removed dock, snow scene and rug', () => {
    for (const at of ['dock', 'hoth', 'rug']) {
      setAt.mockClear()
      mount({ at })
      expect(setAt).toHaveBeenCalledWith(null)
    }
  })
})

describe('the room page on a phone', () => {
  it('has no rail, and ignores the target in the URL', () => {
    media.touchy = true
    mount({ at: 'n64' })
    expect(screen.queryByRole('navigation', { name: /zoom/i })).toBeNull()
    expect(scene.props.target).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Back to the room' }),
    ).toBeNull()
  })
})
