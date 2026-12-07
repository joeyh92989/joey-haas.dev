import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

const { scene } = vi.hoisted(() => ({ scene: { props: null } }))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: () => ({ data: null }),
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({ default: () => null }))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: (props) => {
    scene.props = props
    return <p>room scene</p>
  },
}))
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

const original = { ...FLAGS }
beforeEach(() => {
  FLAGS.shelf3dRoom = 'on'
})
afterEach(() => {
  Object.assign(FLAGS, original)
})

const games = Array.from({ length: 8 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  platform: 'Nintendo Switch',
  status: 'backlog',
}))
const stats = {
  owned: 109,
  by_status: { finished: 58 },
  finished_this_year: 9,
}
const reset = vi.fn()

function mount({
  at = null,
  visible = games,
  query = '',
  withStats = true,
} = {}) {
  vi.mocked(useGamesShelf).mockReturnValue({
    itemsRead: { data: games },
    failed: false,
    liveItems: false,
    retry: vi.fn(),
    items: games,
    visible,
    ordered: games,
    filtered: visible.length !== games.length,
    query,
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
    setAt: vi.fn(),
    search: '',
    groups: [],
    toggles: [],
    reset,
    stats: withStats ? stats : undefined,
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

describe('the room page: figures, strip and empty state (#759)', () => {
  beforeEach(() => reset.mockClear())

  it('gives the canvas and the rail the cards page’s figures', () => {
    mount()
    expect(scene.props.figures).toMatchObject({
      owned: 109,
      finished: 58,
      finishedThisYear: 9,
    })
    expect(
      screen.getByText('109 owned, 58 of them finished, 9 this year'),
    ).toBeInTheDocument()
  })

  it('draws no figures before the stats arrive', () => {
    mount({ withStats: false })
    expect(scene.props.figures).toBeNull()
  })

  it('puts the strip under the stage, outside the canvas box', () => {
    mount()
    const stage = document.getElementById('shelf3d-stage')
    const strip = document.querySelector('[data-room-strip]')
    expect(strip).not.toBeNull()
    expect(stage).not.toContainElement(strip)
    expect(
      stage.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      within(strip).getByRole('link', { name: 'Overview' }),
    ).toHaveAttribute('href', '/shelf/games#overview')
  })

  it('offers Open the overview on the board zoom, and only there', () => {
    const { unmount } = mount({ at: 'board' })
    expect(
      screen.getByRole('link', { name: 'Open the overview' }),
    ).toHaveAttribute('href', '/shelf/games#overview')
    expect(
      screen.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()
    unmount()
    mount({ at: 'tv' })
    expect(screen.queryByRole('link', { name: 'Open the overview' })).toBeNull()
  })

  it('says nothing matches on the stage, with Clear', () => {
    mount({ visible: [] })
    const stage = document.getElementById('shelf3d-stage')
    expect(
      within(stage).getByText('No games match these filters.'),
    ).toBeVisible()
    fireEvent.click(
      within(stage).getByRole('button', { name: 'Clear filters' }),
    )
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('does not announce the stage overlay (the list’s empty state does)', () => {
    mount({ visible: [] })
    const stage = document.getElementById('shelf3d-stage')
    expect(stage.querySelector('[role="status"]')).toBeNull()
  })

  it('names the search in the stage’s empty state', () => {
    mount({ visible: [], query: 'zelda' })
    const stage = document.getElementById('shelf3d-stage')
    expect(within(stage).getByText('No games match “zelda”.')).toBeVisible()
  })

  it('has no empty state on the stage while games match', () => {
    mount()
    expect(document.querySelector('[data-stage-empty]')).toBeNull()
  })
})
