import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
const seen = vi.hoisted(() => ({ props: [] }))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: () => <p>old scene</p>,
}))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: (props) => {
    seen.props.push(props)
    return <p>room scene</p>
  },
}))
vi.mock('../lib/shelf3dLayout.js', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, layoutShelf: vi.fn(real.layoutShelf) }
})
vi.mock(
  '../components/shelf3d/room/buildBookcase.js',
  async (importOriginal) => {
    const real = await importOriginal()
    return { ...real, planBookcase: vi.fn(real.planBookcase) }
  },
)
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))

import { layoutShelf } from '../lib/shelf3dLayout.js'
import { planBookcase } from '../components/shelf3d/room/buildBookcase.js'
import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

const original = { ...FLAGS }
afterEach(() => {
  Object.assign(FLAGS, original)
  seen.props = []
  vi.clearAllMocks()
})

const games = [{ id: 1, platform: 'Nintendo Switch', status: 'finished' }]
const shelf = {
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
}

function mount() {
  vi.mocked(useGamesShelf).mockReturnValue(shelf)
  return render(
    <MemoryRouter initialEntries={['/shelf/3d']}>
      <Routes>
        <Route element={<Outlet context={{ session: 'out' }} />}>
          <Route path="/shelf/3d" element={<Shelf3D />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('Shelf3D work in the room', () => {
  it('skips the flat scene layout and plans the bookcase once', () => {
    mount()
    expect(layoutShelf).not.toHaveBeenCalled()
    expect(planBookcase).toHaveBeenCalledTimes(1)
  })

  it('hands the room the plan and no unused layout', () => {
    mount()
    const props = seen.props.at(-1)
    expect(props).not.toHaveProperty('layout')
    expect(props.plan?.entries).toHaveLength(1)
  })

  it('still lays the flat scene out when the room is off', () => {
    FLAGS.shelf3dRoom = 'off'
    mount()
    expect(layoutShelf).toHaveBeenCalled()
  })
})
