import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: ({ items }) => <p>scene {items.length} items</p>,
}))
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

const retry = vi.fn()
const shelf = (over = {}) => ({
  itemsRead: { data: null },
  failed: false,
  liveItems: false,
  retry,
  items: [],
  visible: [],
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
  setGame: vi.fn(),
  search: '',
  groups: [],
  toggles: [],
  reset: vi.fn(),
  numbers: new Map(),
  ...over,
  ordered: over.ordered ?? over.visible ?? [],
})
const games = [
  { id: 1, platform: 'Nintendo Switch' },
  { id: 2, platform: 'Nintendo 64' },
]

function mount(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Outlet context={{ session: 'out' }} />}>
          <Route path="*" element={<Shelf3D />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('Shelf3D with WebGL', () => {
  beforeEach(() => retry.mockClear())

  it('links back to Cards and Spines, and does not ask to be unindexed', () => {
    vi.mocked(useGamesShelf).mockReturnValue(shelf({ itemsRead: { data: [] } }))
    mount()
    const group = screen.getByRole('group', {
      name: 'Other views of this shelf',
    })
    expect(
      within(group).getByRole('link', {
        name: 'Cards view of the games shelf',
      }),
    ).toHaveAttribute('href', '/shelf/games')
    expect(
      within(group).getByRole('link', {
        name: 'Spines view of the games shelf',
      }),
    ).toHaveAttribute('href', '/shelf/games?view=spines')
    expect(group).toHaveTextContent('Cards · Spines')
    expect(document.querySelector('meta[name="robots"]')).toBeNull()
  })

  it('carries the whole query into the Cards and Spines links', () => {
    vi.mocked(useGamesShelf).mockReturnValue(
      shelf({
        itemsRead: { data: [] },
        search: '?q=zelda+link&status=finished',
      }),
    )
    mount()
    const group = screen.getByRole('group', {
      name: 'Other views of this shelf',
    })
    expect(
      within(group).getByRole('link', { name: /Cards view/ }),
    ).toHaveAttribute('href', '/shelf/games?q=zelda+link&status=finished')
    expect(
      within(group).getByRole('link', { name: /Spines view/ }),
    ).toHaveAttribute(
      'href',
      '/shelf/games?q=zelda+link&status=finished&view=spines',
    )
  })

  it('shows the loading line, not the scene, until the items arrive', () => {
    vi.mocked(useGamesShelf).mockReturnValue(shelf())
    mount()
    expect(screen.getByRole('status').textContent).toMatch(/loading/i)
    expect(screen.queryByText(/scene/)).toBeNull()
    expect(screen.queryByText(/needs WebGL/)).toBeNull()
  })

  it('shows the failure with Try again when nothing loaded', () => {
    vi.mocked(useGamesShelf).mockReturnValue(shelf({ failed: true }))
    mount()
    expect(screen.getByRole('alert')).toBeTruthy()
    screen.getByRole('button', { name: /try again/i }).click()
    expect(retry).toHaveBeenCalled()
    expect(screen.queryByText(/scene/)).toBeNull()
  })

  it('hands the games to the scene once loaded', () => {
    vi.mocked(useGamesShelf).mockReturnValue(
      shelf({ itemsRead: { data: games }, visible: games }),
    )
    mount()
    expect(screen.getByText('scene 2 items')).toBeTruthy()
    expect(screen.queryByText(/needs WebGL/)).toBeNull()
  })
})
