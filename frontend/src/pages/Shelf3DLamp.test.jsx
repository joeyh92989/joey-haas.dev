import '@testing-library/jest-dom'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { scene, media } = vi.hoisted(() => ({
  scene: { props: null },
  media: { touchy: false },
}))
vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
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

beforeEach(() => {
  media.touchy = false
  localStorage.clear()
  document.documentElement.dataset.theme = 'dark'
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const games = [
  ...Array.from({ length: 8 }, (_, i) => ({
    id: `s${i}`,
    title: `Switch ${i}`,
    platform: 'Nintendo Switch',
    status: 'backlog',
  })),
  ...Array.from({ length: 8 }, (_, i) => ({
    id: `n${i}`,
    title: i === 3 ? 'Body Harvest' : `N64 ${i}`,
    platform: 'Nintendo 64',
    status: 'backlog',
    slug: i === 3 ? 'body-harvest' : `n64-${i}`,
    cover_url: `https://example.test/${i}.jpg`,
  })),
]
// The page's sort leaves a Switch game between the N64 games.
const sorted = [games[8], games[0], ...games.slice(9), ...games.slice(1, 8)]
const setAt = vi.fn()
function mount({ at = null, data = sorted, search = '' } = {}) {
  vi.mocked(useGamesShelf).mockReturnValue({
    itemsRead: { data },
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
    at,
    setAt,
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

const KEY = 'shelf.public.room.lamp'

function at(hour) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 18, hour, 0, 0))
}

describe('the lamp switch on the room page (#854, #1257)', () => {
  it.each([
    [9, false],
    [16, true],
    [19, true],
    [23, true],
  ])(
    'at hour %i the unswitched lamp is %s, whatever the theme',
    async (hour, on) => {
      at(hour)
      mount()
      expect(scene.props.lampOn).toBe(on)
      await act(async () => {
        document.documentElement.dataset.theme = 'light'
      })
      expect(scene.props.lampOn).toBe(on)
    },
  )

  it('follows a chosen light preset until switched, and a switch then wins', async () => {
    at(9)
    mount()
    expect(scene.props.lampOn).toBe(false)
    await userEvent.click(screen.getByRole('radio', { name: 'Night' }))
    expect(scene.props.lampOn).toBe(true)
    await userEvent.click(screen.getByRole('radio', { name: 'Morning' }))
    expect(scene.props.lampOn).toBe(false)
    // Flip the effective value: off now, so one switch turns it on.
    act(() => scene.props.onLamp())
    expect(scene.props.lampOn).toBe(true)
    expect(localStorage.getItem(KEY)).toBe('"on"')
    await userEvent.click(screen.getByRole('radio', { name: 'Dusk' }))
    expect(scene.props.lampOn).toBe(true)
    await userEvent.click(screen.getByRole('radio', { name: 'Morning' }))
    expect(scene.props.lampOn).toBe(true)
  })

  it('with ?light=theme there is no preset: the lamp follows the theme', async () => {
    at(9)
    mount({ search: '?light=theme' })
    expect(scene.props.lampOn).toBe(true)
    await act(async () => {
      document.documentElement.dataset.theme = 'light'
    })
    expect(scene.props.lampOn).toBe(false)
  })

  it('a stored choice wins over the theme', () => {
    localStorage.setItem(KEY, JSON.stringify('off'))
    mount()
    expect(scene.props.lampOn).toBe(false)
    localStorage.setItem(KEY, JSON.stringify('on'))
    document.documentElement.dataset.theme = 'light'
    mount()
    expect(scene.props.lampOn).toBe(true)
  })

  it.each([
    [9, false],
    [19, true],
  ])(
    'anything else stored falls back to the light default (hour %i)',
    (hour, on) => {
      at(hour)
      for (const raw of ['"maybe"', 'true', '7', '{not json']) {
        localStorage.setItem(KEY, raw)
        mount()
        expect(scene.props.lampOn).toBe(on)
      }
    },
  )

  it('a switch flips the lamp and is stored as on or off', () => {
    at(19)
    mount()
    act(() => scene.props.onLamp())
    expect(scene.props.lampOn).toBe(false)
    expect(localStorage.getItem(KEY)).toBe('"off"')
    act(() => scene.props.onLamp())
    expect(scene.props.lampOn).toBe(true)
    expect(localStorage.getItem(KEY)).toBe('"on"')
  })

  it('a switched lamp no longer follows the theme', async () => {
    at(19)
    mount()
    act(() => scene.props.onLamp())
    expect(scene.props.lampOn).toBe(false)
    await act(async () => {
      document.documentElement.dataset.theme = 'light'
    })
    expect(scene.props.lampOn).toBe(false)
    // Back in dark the theme default is on: the switch still holds it off.
    await act(async () => {
      document.documentElement.dataset.theme = 'dark'
    })
    expect(scene.props.lampOn).toBe(false)
  })

  it('with storage that throws, it falls back and still toggles for the session', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    at(19)
    mount()
    expect(scene.props.lampOn).toBe(true)
    act(() => scene.props.onLamp())
    expect(scene.props.lampOn).toBe(false)
  })
})
