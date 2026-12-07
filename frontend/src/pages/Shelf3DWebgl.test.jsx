import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { FLAGS } from '../lib/flags.js'

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: ({ layout, items, preset }) => (
    <p>
      scene {layout.slots.length} slots {items.length} items preset{' '}
      {preset ? `${preset.name}#${preset.n}` : 'none'}
    </p>
  ),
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

// These suites cover the old scene, which the flag's off state still serves (#720 deletes it).
const originalFlags = { ...FLAGS }
beforeAll(() => {
  FLAGS.shelf3dRoom = 'off'
})
afterAll(() => {
  Object.assign(FLAGS, originalFlags)
})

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

  it('lays the visible games out in the scene once loaded', () => {
    vi.mocked(useGamesShelf).mockReturnValue(
      shelf({ itemsRead: { data: games }, visible: games }),
    )
    mount()
    expect(screen.getByText('scene 2 slots 2 items preset none')).toBeTruthy()
    expect(screen.queryByText(/needs WebGL/)).toBeNull()
  })

  it('disables a preset with no games and says why', () => {
    vi.mocked(useGamesShelf).mockReturnValue(
      shelf({ itemsRead: { data: games }, visible: games }),
    )
    mount()
    expect(screen.getByRole('button', { name: 'All' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'Playing' }).disabled).toBe(true)
    expect(screen.getByText('Nothing is being played right now.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Favorites' }).disabled).toBe(
      true,
    )
    expect(screen.getByText('No favorites yet.')).toBeTruthy()
  })

  it('sends a preset request to the scene, a new one per click', () => {
    const played = [{ ...games[0], status: 'active' }, games[1]]
    vi.mocked(useGamesShelf).mockReturnValue(
      shelf({ itemsRead: { data: played }, visible: played }),
    )
    mount()
    const playing = screen.getByRole('button', { name: 'Playing' })
    expect(playing.disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'All' }).ariaPressed).toBe('true')
    expect(playing.ariaPressed).toBe('false')
    fireEvent.click(playing)
    expect(playing.ariaPressed).toBe('true')
    expect(screen.getByText(/preset playing#1/)).toBeTruthy()
    fireEvent.click(playing)
    expect(screen.getByText(/preset playing#2/)).toBeTruthy()
  })
})
