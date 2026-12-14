import '@testing-library/jest-dom'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { scene, media } = vi.hoisted(() => ({
  scene: { props: null },
  media: { narrow: false },
}))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
// `narrow` stands for a phone or a window under 1024 px: no rail, the facts.
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: (query) =>
    media.narrow && !query.startsWith('(min-width') ? true : false,
}))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: () => ({ data: null }),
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

/** Games the Daily can use: every graded column has a value. */
const game = (i, extra = {}) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  type: 'game',
  platform: 'Nintendo Switch',
  status: 'backlog',
  year: 2020,
  genres: ['Platform'],
  time_to_beat_hours: 10,
  ...extra,
})
const switchGames = Array.from({ length: 6 }, (_, i) => game(i))
const n64Game = game(9, {
  title: 'Body Harvest',
  platform: 'Nintendo 64',
  cover_url: 'https://img/bh.jpg',
})
const setFilters = vi.fn()

function mount({
  at = null,
  games = [...switchGames, n64Game],
  filters = { platform: null, status: 'finished' },
} = {}) {
  vi.mocked(useGamesShelf).mockReturnValue({
    itemsRead: { data: games },
    failed: false,
    liveItems: false,
    retry: vi.fn(),
    items: games,
    visible: games,
    ordered: games,
    filtered: false,
    query: '',
    setQuery: vi.fn(),
    filters,
    setFilters,
    sort: { value: 'title', direction: 'asc' },
    setSort: vi.fn(),
    seed: 0,
    setSeed: vi.fn(),
    game: null,
    setGame: () => {},
    at,
    setAt: vi.fn(),
    search: '',
    groups: [],
    toggles: [],
    reset: vi.fn(),
    stats: undefined,
    numbers: new Map(),
  })
  return render(
    <MemoryRouter initialEntries={['/shelf/3d']}>
      <Routes>
        <Route element={<Outlet context={{ session: 'in' }} />}>
          <Route path="/shelf/3d" element={<Shelf3D />} />
          <Route path="/daily" element={<p>daily page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  setFilters.mockClear()
  media.narrow = false
})

describe('the idle TV shows the Daily (#855)', () => {
  it('says so in the rail, and the TV zoom offers the Daily as a link', () => {
    mount({ at: 'tv' })
    const rail = screen.getByRole('navigation', {
      name: 'Zoom to a place in the room',
    })
    expect(within(rail).getByRole('button', { name: /^TV/ })).toHaveTextContent(
      'Nothing on; today’s Daily',
    )
    expect(
      screen.getByRole('link', { name: 'Open today’s Daily' }),
    ).toHaveAttribute('href', '/daily')
  })

  it('offers no Daily while a game is played', () => {
    mount({
      at: 'tv',
      games: [...switchGames, game(7, { status: 'active', title: 'Hades' })],
    })
    expect(
      screen.queryByRole('link', { name: 'Open today’s Daily' }),
    ).toBeNull()
    expect(scene.props.onDaily).toBeUndefined()
    expect(
      within(
        screen.getByRole('navigation', { name: 'Zoom to a place in the room' }),
      ).getByRole('button', {
        name: /^TV/,
      }),
    ).toHaveTextContent('Now playing: Hades')
  })

  it('offers no Daily when the Daily has no pool', () => {
    mount({ at: 'tv', games: [{ id: 'x', title: 'Bare', status: 'backlog' }] })
    expect(
      screen.queryByRole('link', { name: 'Open today’s Daily' }),
    ).toBeNull()
    expect(scene.props.onDaily).toBeUndefined()
  })

  it('lets the CRT open the Daily on the TV zoom, and not on another', () => {
    const { unmount } = mount({ at: 'board' })
    expect(scene.props.onDaily).toBeUndefined()
    unmount()
    // The whole room: the TV's hit box takes the click (it zooms).
    const room = mount()
    expect(scene.props.onDaily).toBeUndefined()
    room.unmount()
    mount({ at: 'tv' })
    expect(scene.props.onDaily).toBeTypeOf('function')
    act(() => scene.props.onDaily())
    expect(screen.getByText('daily page')).toBeInTheDocument()
  })

  it('lets the CRT open the Daily on a staged canvas, and gives the facts the link', () => {
    media.narrow = true
    mount()
    expect(scene.props.onDaily).toBeTypeOf('function')
    const facts = screen.getByRole('region', { name: 'In the room' })
    expect(
      within(facts).getByRole('link', { name: 'today’s Daily' }),
    ).toHaveAttribute('href', '/daily')
  })

  it('keeps the CRT’s Daily click stable across a change (the scene is memoised)', () => {
    const { rerender } = mount({ at: 'tv' })
    const first = scene.props.onDaily
    // A new shelf answer (other filters) re-renders the page.
    vi.mocked(useGamesShelf).mockReturnValue({
      ...vi.mocked(useGamesShelf).mock.results.at(-1).value,
      filters: { platform: null, status: null },
    })
    rerender(
      <MemoryRouter initialEntries={['/shelf/3d']}>
        <Routes>
          <Route element={<Outlet context={{ session: 'in' }} />}>
            <Route path="/shelf/3d" element={<Shelf3D />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    expect(scene.props.onDaily).toBe(first)
  })

  it('takes the CRT’s Daily click away while the want sheet is open', () => {
    media.narrow = true
    mount()
    expect(scene.props.onDaily).toBeTypeOf('function')
    act(() => scene.props.onWant())
    expect(scene.props.onDaily).toBeUndefined()
  })

  it('takes the CRT’s Daily click away while a case is shown on a staged canvas', () => {
    media.narrow = true
    mount()
    expect(scene.props.onDaily).toBeTypeOf('function')
    const list = screen.getByRole('listbox', { name: 'Games on the shelf' })
    fireEvent.click(within(list).getAllByRole('option')[0])
    expect(scene.props.onDaily).toBeUndefined()
  })

  it('takes the CRT’s Daily click away while a case is shown', () => {
    mount({ at: 'tv' })
    expect(scene.props.onDaily).toBeTypeOf('function')
    const list = screen.getByRole('listbox', { name: 'Games on the shelf' })
    fireEvent.click(within(list).getAllByRole('option')[0])
    expect(scene.props.onDaily).toBeUndefined()
  })
})

describe('the N64 zoom’s Show N64 games (#855)', () => {
  it('sets the platform filter and keeps every other filter', () => {
    mount({ at: 'n64' })
    const toggle = screen.getByRole('button', { name: 'Show N64 games' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(setFilters).toHaveBeenCalledWith({
      platform: 'Nintendo 64',
      status: 'finished',
    })
  })

  it('is pressed while the filter is on, and clears it', () => {
    mount({
      at: 'n64',
      filters: { platform: 'Nintendo 64', status: 'finished' },
    })
    const toggle = screen.getByRole('button', { name: 'Show N64 games' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(setFilters).toHaveBeenCalledWith({
      platform: null,
      status: 'finished',
    })
  })

  it('shows only on the N64 zoom, and only with an N64 game', () => {
    const { unmount } = mount({ at: 'tv' })
    expect(screen.queryByRole('button', { name: 'Show N64 games' })).toBeNull()
    unmount()
    mount({ at: 'n64', games: switchGames })
    expect(screen.queryByRole('button', { name: 'Show N64 games' })).toBeNull()
  })

  it('is in the facts without the rail', () => {
    media.narrow = true
    mount()
    const facts = screen.getByRole('region', { name: 'In the room' })
    fireEvent.click(
      within(facts).getByRole('button', { name: 'Show N64 games' }),
    )
    expect(setFilters).toHaveBeenCalledWith({
      platform: 'Nintendo 64',
      status: 'finished',
    })
  })
})
