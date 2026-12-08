import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

const { scene, media } = vi.hoisted(() => ({
  scene: { props: null },
  media: { coarse: false, wide: true },
}))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
// The page's three queries: a phone (coarse or narrow), the zoom's off switch
// (below 1024 px) and the side panel (from 1024 px).
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: (query) => {
    if (query === '(min-width: 1024px)') return media.wide
    return media.coarse || !media.wide
  },
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({ default: () => null }))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: (props) => {
    scene.props = props
    return <p>room scene</p>
  },
}))
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: () => ({
    data: null,
    failed: false,
    live: false,
    retry: vi.fn(),
  }),
}))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import { withFrom } from '../lib/shelfFrom.js'
import Shelf3D from './Shelf3D.jsx'

const original = { ...FLAGS }
let scrollIntoView
beforeEach(() => {
  media.coarse = false
  media.wide = true
  FLAGS.shelf3dRoom = 'admin'
  scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView
})
afterEach(() => {
  Object.assign(FLAGS, original)
  delete Element.prototype.scrollIntoView
})

// The page's sort interleaves the platforms; the bookcase groups them.
const game = (id, platform) => ({
  id,
  title: `Game ${id}`,
  platform,
  status: 'backlog',
  slug: id,
  type: 'game',
})
const sorted = [
  game('s0', 'Nintendo Switch'),
  game('n0', 'Nintendo 64'),
  game('s1', 'Nintendo Switch'),
  game('n1', 'Nintendo 64'),
]

function mount(search = '') {
  vi.mocked(useGamesShelf).mockReturnValue({
    itemsRead: { data: sorted },
    failed: false,
    liveItems: false,
    retry: vi.fn(),
    items: sorted,
    visible: sorted,
    ordered: sorted,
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
    search,
    groups: [],
    toggles: [],
    reset: vi.fn(),
    numbers: new Map(sorted.map((g, i) => [g.id, i + 1])),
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

const pick = (title) =>
  fireEvent.click(screen.getByRole('option', { name: new RegExp(title) }))
const sheet = () => screen.getByRole('region', { name: /Game/ })

describe('Previous and Next in the room', () => {
  it('walk the bookcase order, not the page sort', () => {
    mount()
    // The page sort is s0 n0 s1 n1; the bookcase stands s0 s1 n0 n1.
    pick('Game s0')
    expect(sheet()).toHaveTextContent('Game s0')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(sheet()).toHaveTextContent('Game s1')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(sheet()).toHaveTextContent('Game n0')
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(sheet()).toHaveTextContent('Game s1')
  })

  it('walk the bookcase order on the phone room too', () => {
    media.coarse = true
    media.wide = false
    mount()
    pick('Game s0')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    // The phone's room stands the games as the scene is given them.
    const given = scene.props.items.map((g) => g.id)
    expect(sheet()).toHaveTextContent(`Game ${given[1]}`)
  })

  it('walk the page sort with the room off', () => {
    FLAGS.shelf3dRoom = 'off'
    mount()
    pick('Game s0')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(sheet()).toHaveTextContent('Game n0')
  })
})

describe('the phone sheet and the stage', () => {
  it('scrolls the stage to the top of the viewport when a pick opens the bottom sheet', () => {
    media.coarse = true
    media.wide = false
    mount()
    act(() => scene.props.onWant())
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'start' }),
    )
  })

  it('does not scroll beside a side panel', () => {
    mount()
    pick('Game s0')
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('leaves a pick made from the list where the reader scrolled', () => {
    media.coarse = true
    media.wide = false
    mount()
    act(() => scene.props.onWant())
    scrollIntoView.mockClear()
    pick('Game s0')
    pick('Game s1')
    expect(scrollIntoView).toHaveBeenCalledTimes(0)
  })
})

describe("the drawer's game link", () => {
  it('carries the shelf as from=, like the cards page does', () => {
    mount('sort=rating&dir=desc')
    pick('Game s0')
    const link = screen.getByRole('link', { name: 'Open the game page' })
    expect(link.getAttribute('href')).toBe(
      withFrom('/shelf/s0/', new URLSearchParams('sort=rating&dir=desc')),
    )
    expect(link.getAttribute('href')).toMatch(/\?from=/)
  })

  it('is the bare game path when the shelf is in its default state', () => {
    mount('')
    pick('Game s0')
    expect(
      screen
        .getByRole('link', { name: 'Open the game page' })
        .getAttribute('href'),
    ).toBe('/shelf/s0/')
  })
})
