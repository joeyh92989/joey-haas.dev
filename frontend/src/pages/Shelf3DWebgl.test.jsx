import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/webgl.js', () => ({ hasWebGL: () => true }))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: () => <p>scene</p>,
}))

import Shelf3D from './Shelf3D.jsx'

describe('Shelf3D with WebGL', () => {
  it('renders the scene and no fallback', () => {
    render(
      <MemoryRouter>
        <Shelf3D />
      </MemoryRouter>,
    )
    expect(screen.getByText('scene')).toBeTruthy()
    expect(screen.queryByText(/needs WebGL/)).toBeNull()
  })
})
