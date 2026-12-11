import '@testing-library/jest-dom'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

const { media } = vi.hoisted(() => ({
  media: { touchy: false, narrow: false },
}))
const { gl } = vi.hoisted(() => ({ gl: { ok: true } }))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => gl.ok,
  isSoftwareGL: () => false,
}))
vi.mock('../lib/useMediaQuery.js', () => ({
  // The rail's query (to 1023 px) answers `narrow`, the phone's `touchy`.
  useMediaQuery: (q) =>
    String(q).includes('1023px') ? media.narrow : media.touchy,
}))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: () => ({ data: null }),
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({ default: () => null }))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: () => <p>room scene</p>,
}))
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

const original = { ...FLAGS }
beforeEach(() => {
  FLAGS.shelf3dRoom = 'on'
  media.touchy = false
  media.narrow = false
  gl.ok = true
})
afterEach(() => {
  cleanup()
  Object.assign(FLAGS, original)
})

const games = Array.from({ length: 8 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  platform: 'Nintendo Switch',
  status: i === 0 ? 'active' : 'backlog',
}))
const stats = {
  owned: 109,
  by_status: { finished: 58 },
  finished_this_year: 9,
}

function mount() {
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
    filters: {},
    setFilters: vi.fn(),
    sort: { value: 'title', direction: 'asc' },
    setSort: vi.fn(),
    seed: 0,
    setSeed: vi.fn(),
    game: null,
    setGame: () => {},
    at: null,
    setAt: vi.fn(),
    search: '',
    groups: [],
    toggles: [],
    reset: vi.fn(),
    stats,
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

const facts = () => screen.queryByRole('region', { name: 'In the room' })
const line = '109 owned, 58 of them finished, 9 this year'

describe('the room text without the rail (#778)', () => {
  it('shows at 900 px, under the stage and after the strip', () => {
    media.narrow = true
    mount()
    const block = facts()
    expect(block).toHaveTextContent(line)
    expect(block).toHaveTextContent('Now playing')
    expect(block).toHaveTextContent('Game 0')
    const stage = document.getElementById('shelf3d-stage')
    const strip = document.querySelector('[data-room-strip]')
    expect(
      stage.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      strip.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('shows on a phone', () => {
    media.narrow = true
    media.touchy = true
    mount()
    expect(facts()).toHaveTextContent(line)
  })

  it('is not there at 1024 px and up, where the rail says it', () => {
    mount()
    expect(
      screen.getByRole('navigation', { name: 'Zoom to a place in the room' }),
    ).toBeInTheDocument()
    expect(facts()).toBeNull()
  })

  it('shows beside the poster when there is no WebGL, at 1024 px and up too', () => {
    gl.ok = false
    mount()
    expect(
      screen.getByRole('img', { name: /cozy bedroom at dusk/ }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('navigation', { name: 'Zoom to a place in the room' }),
    ).toBeNull()
    expect(facts()).toHaveTextContent(line)
  })

  it('is not rendered when the room flag is off (the old scene)', () => {
    FLAGS.shelf3dRoom = 'off'
    media.narrow = true
    mount()
    expect(facts()).toBeNull()
    expect(document.querySelector('[data-room-facts]')).toBeNull()
  })

  it('links the playing game to its page and the board to the overview (#794)', () => {
    media.narrow = true
    mount()
    const block = facts()
    expect(within(block).getByRole('link', { name: 'Game 0' })).toHaveAttribute(
      'href',
      '/shelf/g0/',
    )
    expect(
      within(block).getByRole('link', { name: 'Overview' }),
    ).toHaveAttribute('href', '/shelf/games#overview')
  })

  it('draws the shelf header band, with Games as the current tab (#794)', () => {
    mount()
    expect(
      screen.getByRole('navigation', { name: /sections/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Games' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      screen.getByRole('heading', { level: 1, name: '3D shelf' }),
    ).toBeInTheDocument()
  })
})
