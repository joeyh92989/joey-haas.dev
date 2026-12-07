import '@testing-library/jest-dom'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

const sceneProps = vi.hoisted(() => ({ last: null }))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: (props) => {
    sceneProps.last = props
    return <p>scene</p>
  },
}))

const games = [
  { id: 'a', slug: 'a', title: 'Alpha', status: 'finished', type: 'game' },
  { id: 'b', slug: 'b', title: 'Bravo', status: 'active', type: 'game' },
  { id: 'c', slug: 'c', title: 'Charlie', status: 'backlog', type: 'game' },
]
const shown = vi.hoisted(() => ({ ids: null, game: null, setGame: vi.fn() }))
vi.mock('../lib/useGamesShelf.js', () => ({
  useGamesShelf: () => ({
    itemsRead: { data: games },
    failed: false,
    liveItems: null,
    items: games,
    ordered: games,
    visible: shown.ids ? games.filter((g) => shown.ids.includes(g.id)) : games,
    filtered: shown.ids !== null,
    query: '',
    setQuery: () => {},
    filters: {},
    setFilters: () => {},
    sort: { value: 'title', direction: 'asc' },
    setSort: () => {},
    seed: 0,
    setSeed: () => {},
    game: shown.game,
    setGame: shown.setGame,
    search: '',
    groups: [],
    toggles: [],
    reset: () => {},
    numbers: new Map([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]),
  }),
}))

import Shelf3D from './Shelf3D.jsx'

const page = () => (
  <MemoryRouter>
    <Routes>
      <Route element={<Outlet context={{ session: 'out' }} />}>
        <Route path="*" element={<Shelf3D />} />
      </Route>
    </Routes>
  </MemoryRouter>
)

let rerenderPage

function setup() {
  shown.ids = null
  shown.game = null
  shown.setGame.mockClear()
  rerenderPage = render(page()).rerender
  return screen.getByRole('listbox')
}

// These suites cover the old scene, which the flag's off state still serves (#720 deletes it).
const originalFlags = { ...FLAGS }
beforeAll(() => {
  FLAGS.shelf3dRoom = 'off'
})
afterAll(() => {
  Object.assign(FLAGS, originalFlags)
})

describe('Shelf3D list and drawer', () => {
  it('opens the game named by game= in the URL on mount', () => {
    shown.game = null
    shown.setGame.mockClear()
    shown.game = 'b'
    render(page())
    expect(screen.getByRole('region', { name: 'Bravo' })).toBeInTheDocument()
    expect(shown.setGame).not.toHaveBeenCalledWith(null)
  })

  it('drops a game= that names no game, and writes the pick back', () => {
    const list = setup()
    shown.game = 'nope'
    cleanup()
    render(page())
    expect(
      screen.queryByRole('region', { name: /Alpha|Bravo|Charlie/ }),
    ).toBeNull()
    expect(shown.setGame).toHaveBeenLastCalledWith(null)
    shown.game = null
    cleanup()
    render(page())
    const options = screen.getByRole('listbox')
    options.focus()
    fireEvent.keyDown(options, { key: 'ArrowDown' })
    expect(shown.setGame).toHaveBeenLastCalledWith('a')
    expect(list).toBeTruthy()
  })

  it('shows no drawer until a game is selected', () => {
    setup()
    expect(
      screen.queryByRole('region', { name: /Alpha|Bravo|Charlie/ }),
    ).toBeNull()
  })

  it('selects from the list, opens the drawer, and Next moves it', () => {
    const list = setup()
    list.focus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByRole('region', { name: 'Alpha' })).toBeInTheDocument()
    expect(list).toHaveFocus()
    expect(screen.getByRole('option', { name: /Alpha/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('region', { name: 'Bravo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled()
  })

  it('Enter focuses the drawer; Escape closes it and returns focus to the list', () => {
    const list = setup()
    list.focus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(screen.getByRole('heading', { name: 'Alpha' })).toHaveFocus()
    fireEvent.keyDown(
      screen.getByRole('region', { name: /Alpha|Bravo|Charlie/ }),
      { key: 'Escape' },
    )
    expect(
      screen.queryByRole('region', { name: /Alpha|Bravo|Charlie/ }),
    ).toBeNull()
    expect(list).toHaveFocus()
  })

  it('the skip link focuses the list', () => {
    const list = setup()
    fireEvent.click(
      screen.getByRole('link', { name: 'Skip to the list of games' }),
    )
    expect(list).toHaveFocus()
  })

  it('clears the selection when its game leaves the visible list', () => {
    const list = setup()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByRole('region', { name: 'Alpha' })).toBeInTheDocument()
    shown.ids = ['b', 'c']
    rerenderPage(page())
    expect(
      screen.queryByRole('region', { name: /Alpha|Bravo|Charlie/ }),
    ).toBeNull()
    // Alpha returns: a dangling selection would reopen its drawer.
    shown.ids = null
    rerenderPage(page())
    expect(screen.queryByRole('region', { name: 'Alpha' })).toBeNull()
  })

  it('lays out every game and lights only the matches', () => {
    setup()
    expect(sceneProps.last.items.map((g) => g.id)).toEqual(['a', 'b', 'c'])
    expect(sceneProps.last.matched).toBeNull()
    shown.ids = ['b']
    rerenderPage(page())
    // The shelf keeps all three cases; only Bravo is lit and listed.
    expect(sceneProps.last.items.map((g) => g.id)).toEqual(['a', 'b', 'c'])
    expect([...sceneProps.last.matched]).toEqual(['b'])
    expect(
      within(screen.getByRole('listbox')).getAllByRole('option'),
    ).toHaveLength(1)
    expect(screen.getByText(/1 of 3 games/)).toBeInTheDocument()
  })

  it('Next and Previous skip games the search left out', () => {
    const list = setup()
    shown.ids = ['a', 'c']
    rerenderPage(page())
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('region', { name: 'Charlie' })).toBeInTheDocument()
  })

  it('shows an empty line when nothing matches', () => {
    setup()
    shown.ids = []
    rerenderPage(page())
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByText(/0 of 3 games/)).toBeInTheDocument()
  })
})
