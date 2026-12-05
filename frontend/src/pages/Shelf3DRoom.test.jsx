import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

vi.mock('../lib/webgl.js', () => ({ hasWebGL: () => true }))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: () => <p>old scene</p>,
}))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: () => <p>room scene</p>,
}))
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

const original = { ...FLAGS }
afterEach(() => {
  Object.assign(FLAGS, original)
  vi.unstubAllEnvs()
})

const games = [{ id: 1, platform: 'Nintendo Switch' }]
function mount({ session = 'out', url = '/shelf/3d' } = {}) {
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
    groups: [],
    toggles: [],
    reset: vi.fn(),
    numbers: new Map(),
  })
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Outlet context={{ session }} />}>
          <Route path="/shelf/3d" element={<Shelf3D />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('Shelf3D shelf3dRoom flag', () => {
  it('renders the old scene and the camera presets with the flag off', () => {
    FLAGS.shelf3dRoom = 'off'
    mount()
    expect(screen.getByText('old scene')).toBeInTheDocument()
    expect(screen.queryByText('room scene')).toBeNull()
    expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument()
  })

  it('stays on the old scene for a signed-out visitor (admin flag)', () => {
    mount({ session: 'out' })
    expect(screen.getByText('old scene')).toBeInTheDocument()
  })

  it('renders the room, with no camera presets, for a signed-in admin', () => {
    mount({ session: 'in' })
    expect(screen.getByText('room scene')).toBeInTheDocument()
    expect(screen.queryByText('old scene')).toBeNull()
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
    expect(screen.queryByRole('group', { name: /camera/i })).toBeNull()
  })

  it('shows neither scene, nor presets, while the admin check runs', () => {
    mount({ session: 'checking' })
    expect(screen.queryByText('old scene')).toBeNull()
    expect(screen.queryByText('room scene')).toBeNull()
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
    expect(document.getElementById('shelf3d-stage')).not.toBeNull()
  })

  it('takes the dev override ?flags=shelf3dRoom', () => {
    mount({ url: '/shelf/3d?flags=shelf3dRoom' })
    expect(screen.getByText('room scene')).toBeInTheDocument()
  })
})
