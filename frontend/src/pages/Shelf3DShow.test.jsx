import '@testing-library/jest-dom'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/webgl.js', () => ({
  hasWebGL: () => true,
  isSoftwareGL: () => false,
}))
vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))
vi.mock('../components/shelf3d/Scene.jsx', () => ({ default: () => null }))
vi.mock('../components/shelf3d/RoomScene.jsx', () => ({ default: () => null }))
vi.mock('../lib/snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(async (name) =>
    name === 'items'
      ? [
          { id: 'o', type: 'game', title: 'Owned', status: 'backlog' },
          {
            id: 's',
            type: 'game',
            title: 'Sold',
            status: 'finished',
            wanted: true,
          },
        ]
      : null,
  ),
}))

import Shelf3D from './Shelf3D.jsx'

function Where() {
  return <output data-testid="where">{useLocation().search}</output>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Shelf3D ignores the Want list tab', () => {
  it('drops show=want and want=1 from its URL, and the Cards link lands on Owned', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    render(
      <MemoryRouter initialEntries={['/shelf/3d?show=want&want=1&sort=title']}>
        <Where />
        <Routes>
          <Route element={<Outlet context={{ session: 'out' }} />}>
            <Route path="/shelf/3d" element={<Shelf3D />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe('?sort=title'),
    )
    const cards = screen.getByRole('link', { name: /cards/i })
    expect(cards.getAttribute('href')).not.toMatch(/show=|want=/)
  })
})
