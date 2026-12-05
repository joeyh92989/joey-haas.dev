import { render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => false,
  isSoftwareGL: () => false,
}))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: () => <p>scene</p>,
}))

vi.mock('../lib/useGamesShelf.js', () => ({
  useGamesShelf: () => ({
    itemsRead: { data: null },
    failed: false,
    ordered: [],
    visible: [],
    filtered: false,
    numbers: {},
  }),
}))

import Shelf3D from './Shelf3D.jsx'

describe('Shelf3D without WebGL', () => {
  it('shows the empty state and the spines link, not the scene', () => {
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<Outlet context={{ session: 'out' }} />}>
            <Route path="*" element={<Shelf3D />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: '3D shelf' })).toBeTruthy()
    expect(screen.getByText(/needs WebGL/)).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Open the spines view' }),
    ).toHaveProperty(
      'href',
      expect.stringMatching(/\/shelf\/games\?view=spines$/),
    )
    expect(screen.queryByText('scene')).toBeNull()
  })
})
