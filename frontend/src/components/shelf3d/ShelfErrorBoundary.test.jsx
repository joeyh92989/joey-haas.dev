import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ShelfErrorBoundary from './ShelfErrorBoundary.jsx'

function Boom() {
  throw new Error('no context')
}

afterEach(() => vi.restoreAllMocks())

describe('ShelfErrorBoundary', () => {
  it('renders its children when nothing throws', () => {
    render(
      <ShelfErrorBoundary fallback={<p>fallback</p>}>
        <p>scene</p>
      </ShelfErrorBoundary>,
    )
    expect(screen.getByText('scene')).toBeTruthy()
  })

  it('renders the fallback when a child throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ShelfErrorBoundary fallback={<p>fallback</p>}>
        <Boom />
      </ShelfErrorBoundary>,
    )
    expect(screen.getByText('fallback')).toBeTruthy()
  })
})
