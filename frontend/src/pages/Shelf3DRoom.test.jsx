import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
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
    game: null,
    setGame: () => {},
    search: '',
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

  it('gives the view links and the search field a 44 px target on a phone (#791)', () => {
    mount()
    const links = screen.getByRole('group', { name: /view/i })
    expect(links.className).toMatch(/max-\[700px\]:\[&_a\]:min-w-11/)
    // SHELF_LINKS already sets the 44 px height under 700 px.
    expect(links.className).toMatch(/max-\[700px\]:\[&_a\]:min-h-11/)
    expect(screen.getByRole('searchbox').className).toMatch(
      /max-\[700px\]:min-h-11/,
    )
  })

  it('renders the room for a signed-out visitor (flag on)', () => {
    mount({ session: 'out' })
    expect(screen.getByText('room scene')).toBeInTheDocument()
    expect(screen.queryByText('old scene')).toBeNull()
  })

  it('stays on the old scene for a signed-out visitor with the flag on admin', () => {
    FLAGS.shelf3dRoom = 'admin'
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

  it('lays the room out as a full-width 16:9 stage with the list below it', () => {
    mount({ session: 'in' })
    const stage = document.getElementById('shelf3d-stage')
    expect(stage.className).toContain('md:aspect-video')
    expect(stage.className).toContain('aspect-[3/4]')
    expect(stage.className).not.toContain('max-h-[75vh]')
    const list = screen.getByRole('listbox')
    expect(
      stage.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // the list is not a column beside the stage
    expect(
      stage.closest('.md\\:grid-cols-\\[minmax\\(0\\,1fr\\)_22rem\\]'),
    ).toBeNull()
    expect(screen.getByRole('link', { name: /skip/i })).toHaveAttribute(
      'href',
      '#shelf3d-list',
    )
  })

  it('keeps the old two columns and 4:3 stage with the flag off', () => {
    FLAGS.shelf3dRoom = 'off'
    mount()
    const stage = document.getElementById('shelf3d-stage')
    expect(stage.className).toContain('md:aspect-[4/3]')
    expect(stage.closest('[class*="md:grid-cols"]')).not.toBeNull()
  })

  it('shows neither scene, nor presets, while the admin check runs (admin flag)', () => {
    FLAGS.shelf3dRoom = 'admin'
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
