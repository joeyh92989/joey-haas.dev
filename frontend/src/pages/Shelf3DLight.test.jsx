import '@testing-library/jest-dom'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { scene, media, gl } = vi.hoisted(() => ({
  scene: { props: null },
  media: { touchy: false },
  gl: { software: false },
}))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => gl.software,
}))
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: () => media.touchy,
}))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({
  default: (props) => {
    scene.props = props
    return <p>room scene</p>
  },
}))
vi.mock('../lib/useGamesShelf.js', () => ({ useGamesShelf: vi.fn() }))

import { useGamesShelf } from '../lib/useGamesShelf.js'
import Shelf3D from './Shelf3D.jsx'

const KEY = 'shelf.public.room.light'

beforeEach(() => {
  media.touchy = false
  gl.software = false
  scene.props = null
  localStorage.clear()
  document.documentElement.dataset.theme = 'dark'
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const games = Array.from({ length: 6 }, (_, i) => ({
  id: `s${i}`,
  title: `Switch ${i}`,
  platform: 'Nintendo Switch',
  status: 'backlog',
}))
function mount({ search = '' } = {}) {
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
    numbers: new Map(),
  })
  return render(
    <MemoryRouter initialEntries={[`/shelf/3d${search}`]}>
      <Routes>
        <Route element={<Outlet context={{ session: 'in' }} />}>
          <Route path="/shelf/3d" element={<Shelf3D />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('the Light control on the room page (#856)', () => {
  it('sits between the stage and the strip, and the scene gets the resolved preset', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 18, 19, 0, 0))
    const { container } = mount()
    const row = container.querySelector('[data-light-row]')
    const stage = container.querySelector('[data-stage-box]')
    expect(row).toBeInTheDocument()
    expect(stage.compareDocumentPosition(row)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(scene.props.light).toBe('dusk')
    expect(row.textContent).toContain('Light: Auto (Dusk)')
  })

  it('a choice reaches the scene and is stored', async () => {
    mount()
    await userEvent.click(screen.getByRole('radio', { name: 'Night' }))
    expect(scene.props.light).toBe('night')
    expect(localStorage.getItem(KEY)).toBe('"night"')
  })

  it('a stored preset is the starting choice', () => {
    localStorage.setItem(KEY, JSON.stringify('morning'))
    mount()
    expect(scene.props.light).toBe('morning')
    expect(screen.getByRole('radio', { name: 'Morning' })).toBeChecked()
  })

  it('junk in storage is Auto', () => {
    localStorage.setItem(KEY, '"sunrise"')
    mount()
    expect(screen.getByRole('radio', { name: /^Auto/ })).toBeChecked()
  })

  it('with storage that throws, a choice still holds for the visit', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    mount()
    await userEvent.click(screen.getByRole('radio', { name: 'Dusk' }))
    expect(scene.props.light).toBe('dusk')
  })

  it('Auto follows the clock while the page is open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 18, 14, 59, 30))
    mount()
    expect(scene.props.light).toBe('morning')
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(scene.props.light).toBe('golden')
  })

  it('?light=theme gives the scene the theme own look (null) from first load, and hides the row', () => {
    const { container } = mount({ search: '?light=theme' })
    expect(scene.props.light).toBeNull()
    expect(container.querySelector('[data-light-row]')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Light' })).toBeNull()
  })

  it('goes away with the canvas once the WebGL context is lost', () => {
    const { container } = mount()
    expect(container.querySelector('[data-light-row]')).toBeInTheDocument()
    expect(typeof scene.props.onLost).toBe('function')
    act(() => scene.props.onLost())
    expect(container.querySelector('[data-light-row]')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Light' })).toBeNull()
  })

  it('is not shown with the poster', () => {
    const { container } = mount({ search: '?poster=1' })
    expect(container.querySelector('[data-light-row]')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Light' })).toBeNull()
  })
})
