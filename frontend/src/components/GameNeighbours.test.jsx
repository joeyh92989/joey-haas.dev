import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import GameNeighbours from './GameNeighbours.jsx'

const game = (slug, title) => ({ id: slug, slug, title })

function draw(neighbours, from = 'sort=rating') {
  return render(
    <MemoryRouter>
      <GameNeighbours neighbours={neighbours} from={from} />
    </MemoryRouter>,
  )
}

describe('GameNeighbours', () => {
  it('names the place and links both ways, keeping from', () => {
    draw({
      position: 4,
      total: 16,
      previous: game('a', 'Alpha'),
      next: game('b', 'Beta'),
    })
    expect(screen.getByRole('navigation')).toHaveTextContent('4 of 16')
    expect(screen.getByRole('link', { name: /Previous/ })).toHaveAttribute(
      'href',
      '/shelf/a/?from=sort%3Drating',
    )
    expect(screen.getByRole('link', { name: /Next/ })).toHaveAttribute(
      'href',
      '/shelf/b/?from=sort%3Drating',
    )
  })

  it('names the game each link goes to for a screen reader', () => {
    draw({ position: 2, total: 3, previous: game('a', 'Alpha'), next: null })
    expect(
      screen.getByRole('link', { name: 'Previous: Alpha' }),
    ).toBeInTheDocument()
  })

  it('leaves out the link that has nowhere to go', () => {
    draw({ position: 1, total: 3, previous: null, next: game('b', 'Beta') })
    expect(screen.queryByRole('link', { name: /Previous/ })).toBeNull()
    expect(screen.getByRole('link', { name: /Next/ })).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    const { container } = draw({
      position: 2,
      total: 3,
      previous: game('a', 'Alpha'),
      next: game('b', 'Beta'),
    })
    expect(await axeViolations(container)).toEqual([])
  })
})
