import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({ default: () => null }))

const game = (id) => ({
  id,
  slug: id,
  title: `Game ${id}`,
  status: 'backlog',
  type: 'game',
})
const read = vi.hoisted(() => ({
  games: [],
  live: false,
  failed: false,
  game: null,
  setGame: vi.fn(),
}))
vi.mock('../lib/useGamesShelf.js', () => ({
  useGamesShelf: () => ({
    itemsRead: { data: read.games },
    failed: read.failed,
    liveItems: read.live,
    retry: () => {},
    items: read.games,
    ordered: read.games,
    visible: read.games,
    filtered: false,
    query: '',
    setQuery: () => {},
    filters: {},
    setFilters: () => {},
    sort: { value: 'title', direction: 'asc' },
    setSort: () => {},
    seed: 0,
    setSeed: () => {},
    game: read.game,
    setGame: read.setGame,
    search: '',
    groups: [],
    toggles: [],
    reset: () => {},
    numbers: new Map(read.games.map((g, i) => [g.id, i + 1])),
  }),
}))

import Shelf3D from './Shelf3D.jsx'

const original = { ...FLAGS }
beforeAll(() => {
  FLAGS.shelf3dRoom = 'off'
})
afterAll(() => {
  Object.assign(FLAGS, original)
})

const page = () => (
  <MemoryRouter initialEntries={['/shelf/3d']}>
    <Routes>
      <Route element={<Outlet context={{ session: 'in' }} />}>
        <Route path="/shelf/3d" element={<Shelf3D />} />
      </Route>
    </Routes>
  </MemoryRouter>
)

describe('a game= newer than the build snapshot', () => {
  it('waits for the live items, then picks the game', () => {
    read.games = [game('a')]
    read.live = false
    read.failed = false
    read.game = 'new'
    read.setGame.mockClear()
    const { rerender } = render(page())
    // Snapshot only: the param is not dropped.
    expect(read.setGame).not.toHaveBeenCalled()
    read.games = [game('a'), game('new')]
    read.live = true
    rerender(page())
    expect(screen.getByRole('region', { name: 'Game new' })).toBeInTheDocument()
    expect(read.setGame).not.toHaveBeenCalledWith(null)
    cleanup()
  })

  it('drops the param once live items settled without it', () => {
    read.games = [game('a')]
    read.live = false
    read.game = 'new'
    read.setGame.mockClear()
    const { rerender } = render(page())
    expect(read.setGame).not.toHaveBeenCalled()
    read.live = true
    rerender(page())
    expect(read.setGame).toHaveBeenLastCalledWith(null)
    cleanup()
  })

  it('drops the param when the live read failed', () => {
    read.games = [game('a')]
    read.live = false
    read.failed = false
    read.game = 'new'
    read.setGame.mockClear()
    const { rerender } = render(page())
    read.failed = true
    rerender(page())
    expect(read.setGame).toHaveBeenLastCalledWith(null)
    cleanup()
  })

  describe('when the visitor picks a game while the live items are pending', () => {
    const start = () => {
      read.games = [game('a')]
      read.live = false
      read.failed = false
      read.game = 'new'
      read.setGame.mockClear()
      const view = render(page())
      fireEvent.click(screen.getByRole('option', { name: /Game a/ }))
      return view
    }

    it('writes their pick to the URL, not swallows it', () => {
      start()
      expect(read.setGame).toHaveBeenLastCalledWith('a')
      cleanup()
    })

    it('keeps their game when live items land without the URL game', () => {
      const { rerender } = start()
      read.live = true
      rerender(page())
      expect(read.setGame).not.toHaveBeenCalledWith(null)
      expect(screen.getByRole('region', { name: 'Game a' })).toBeInTheDocument()
      cleanup()
    })

    it('keeps their game when live items land with the URL game', () => {
      const { rerender } = start()
      read.games = [game('a'), game('new')]
      read.live = true
      rerender(page())
      expect(screen.getByRole('region', { name: 'Game a' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Game new' })).toBeNull()
      cleanup()
    })

    it('does not pick the URL game after they picked and closed', () => {
      const { rerender } = start()
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      read.games = [game('a'), game('new')]
      read.live = true
      rerender(page())
      expect(screen.queryByRole('region', { name: /Game/ })).toBeNull()
      cleanup()
    })
  })
})
