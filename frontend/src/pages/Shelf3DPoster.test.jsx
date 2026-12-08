import '@testing-library/jest-dom'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLAGS } from '../lib/flags.js'

const { gl, scene } = vi.hoisted(() => ({
  gl: { ok: true, software: false },
  scene: { props: null },
}))

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => gl.ok,
  isSoftwareGL: () => gl.software,
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: () => <p>old scene</p>,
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

const original = { ...FLAGS }
afterEach(() => {
  Object.assign(FLAGS, original)
  gl.ok = true
  gl.software = false
  scene.props = null
})

const games = [
  { id: 1, title: 'Alpha', platform: 'Nintendo Switch' },
  { id: 2, title: 'Beta', platform: 'Nintendo 64' },
]
function mount({ session = 'in', search = '' } = {}) {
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
    <MemoryRouter initialEntries={[`/shelf/3d${search}`]}>
      <Routes>
        <Route element={<Outlet context={{ session }} />}>
          <Route path="/shelf/3d" element={<Shelf3D />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('the room page: poster routing', () => {
  it('shows the room, not the poster, by default', () => {
    mount()
    expect(screen.getByText('room scene')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /cozy bedroom/ })).toBeNull()
  })

  it('draws no poster image or "3D is off" line while the live canvas starts (#788)', () => {
    const { container } = mount()
    expect(screen.queryByText(/3D is off on this device/)).toBeNull()
    expect(container.querySelector('img[src*="room-"]')).toBeNull()
    expect(container.querySelector('figure')).toBeNull()
  })

  it('shows the poster and the list when there is no WebGL', () => {
    gl.ok = false
    mount()
    const poster = screen.getByRole('img', { name: /cozy bedroom at dusk/ })
    expect(poster).toHaveAttribute('src', '/shelf3d/room-dark.webp')
    expect(screen.queryByText('room scene')).toBeNull()
    expect(screen.queryByText(/needs WebGL/)).toBeNull()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(screen.getByText(/3D is off on this device/)).toBeInTheDocument()
  })

  it('keeps the old no-WebGL page when the room flag is off', () => {
    FLAGS.shelf3dRoom = 'off'
    gl.ok = false
    mount({ session: 'out' })
    expect(screen.getByText(/needs WebGL/)).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /cozy bedroom/ })).toBeNull()
  })

  it('shows the poster with ?poster=1, even with WebGL', () => {
    mount({ search: '?poster=1' })
    expect(
      screen.getByRole('img', { name: /cozy bedroom/ }),
    ).toBeInTheDocument()
    expect(screen.queryByText('room scene')).toBeNull()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
  })

  it('shows the poster once the canvas runs below the lowest tier', () => {
    mount()
    expect(scene.props.onPoster).toBeTypeOf('function')
    act(() => scene.props.onPoster())
    expect(
      screen.getByRole('img', { name: /cozy bedroom/ }),
    ).toBeInTheDocument()
    expect(screen.queryByText('room scene')).toBeNull()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
  })

  it('does not show the poster to a visitor without the room flag', () => {
    FLAGS.shelf3dRoom = 'admin'
    mount({ session: 'out', search: '?poster=1' })
    expect(screen.getByText('old scene')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /cozy bedroom/ })).toBeNull()
  })

  it('hands the scene ?quality= and ?hud=1', () => {
    mount({ search: '?quality=low&hud=1' })
    expect(scene.props.quality).toEqual({
      pinned: 2,
      hud: true,
      poster: false,
    })
  })

  it('leaves the HUD off without ?hud=1', () => {
    mount()
    expect(scene.props.quality.hud).toBe(false)
  })

  it('shows the poster and the list on a software renderer, building no canvas', () => {
    gl.software = true
    mount()
    expect(
      screen.getByRole('img', { name: /cozy bedroom/ }),
    ).toBeInTheDocument()
    expect(screen.queryByText('room scene')).toBeNull()
    expect(scene.props).toBeNull()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
  })

  it('lets ?quality= bring the live room back on a software renderer', () => {
    gl.software = true
    mount({ search: '?quality=high' })
    expect(screen.getByText('room scene')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /cozy bedroom/ })).toBeNull()
  })

  it('does not treat ?q= (the search box) as a quality switch', () => {
    gl.software = true
    mount({ search: '?q=high' })
    expect(screen.queryByText('room scene')).toBeNull()
  })
})
