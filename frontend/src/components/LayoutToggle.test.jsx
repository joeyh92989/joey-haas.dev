import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import LayoutToggle from './LayoutToggle.jsx'

function mount(props) {
  render(
    <MemoryRouter>
      <LayoutToggle layout="cards" onChange={vi.fn()} {...props} />
    </MemoryRouter>,
  )
}

describe('LayoutToggle', () => {
  it('is two pressed buttons and no link without threeD', () => {
    mount()
    expect(screen.getAllByRole('button')).toHaveLength(2)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('adds a 3D chip that links to the 3D shelf', () => {
    mount({ threeD: true })
    expect(screen.getAllByRole('button')).toHaveLength(2)
    expect(screen.getByRole('link', { name: '3D' })).toHaveAttribute(
      'href',
      '/shelf/3d',
    )
  })

  it('carries the search into the 3D link', () => {
    mount({ threeD: true, query: 'zelda link' })
    expect(screen.getByRole('link', { name: '3D' })).toHaveAttribute(
      'href',
      '/shelf/3d?q=zelda+link',
    )
  })

  it('leaves a blank search out of the link', () => {
    mount({ threeD: true, query: '  ' })
    expect(screen.getByRole('link', { name: '3D' })).toHaveAttribute(
      'href',
      '/shelf/3d',
    )
  })
})
