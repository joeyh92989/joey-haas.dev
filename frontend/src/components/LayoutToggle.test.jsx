import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import LayoutToggle from './LayoutToggle.jsx'

function mount(props, path = '/shelf/games') {
  render(
    <MemoryRouter initialEntries={[path]}>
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

  it('carries the whole query into the 3D link, without view', () => {
    mount(
      { threeD: true },
      '/shelf/games?q=zelda+link&status=finished&sort=title&dir=asc&view=spines&game=mario',
    )
    expect(screen.getByRole('link', { name: '3D' })).toHaveAttribute(
      'href',
      '/shelf/3d?q=zelda+link&status=finished&sort=title&dir=asc&game=mario',
    )
  })

  it('gives the 3D link the same chip look as an unpressed sibling', () => {
    mount({ threeD: true })
    const link = screen.getByRole('link', { name: '3D' })
    const sibling = screen.getByRole('button', { name: 'Cards' })
    expect(link).not.toHaveAttribute('aria-pressed')
    for (const cls of [
      'chip',
      'inline-flex',
      'border-line-card',
      'bg-transparent',
    ]) {
      expect(link).toHaveClass(cls)
      expect(sibling).toHaveClass(cls)
    }
    expect(link.className).toContain('tap-phone')
  })
})
