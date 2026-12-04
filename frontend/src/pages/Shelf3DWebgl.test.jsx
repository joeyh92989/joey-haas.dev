import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/webgl.js', () => ({ hasWebGL: () => true }))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: ({ layout, items }) => (
    <p>
      scene {layout.slots.length} slots {items.length} items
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
  visible: [],
  numbers: {},
  ...over,
})
const games = [
  { id: 1, platform: 'Nintendo Switch' },
  { id: 2, platform: 'Nintendo 64' },
]

function mount() {
  return render(
    <MemoryRouter>
      <Shelf3D />
    </MemoryRouter>,
  )
}

describe('Shelf3D with WebGL', () => {
  beforeEach(() => retry.mockClear())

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
    expect(screen.getByText('scene 2 slots 2 items')).toBeTruthy()
    expect(screen.queryByText(/needs WebGL/)).toBeNull()
  })
})
