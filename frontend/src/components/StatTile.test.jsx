import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import StatTile, { StatTiles } from './StatTile.jsx'

describe('StatTile', () => {
  it('pairs each label with its figure and detail', () => {
    render(
      <StatTiles label="Shelf">
        <StatTile label="Owned" value={107} detail="70 public · 37 hidden" />
        <StatTile label="Finished" value={13} />
      </StatTiles>,
    )
    const terms = screen.getAllByRole('term').map((term) => term.textContent)
    const values = screen
      .getAllByRole('definition')
      .map((value) => value.textContent)
    expect(terms).toEqual(['Owned', 'Finished'])
    expect(values).toEqual(['107', '70 public · 37 hidden', '13'])
  })

  it('wraps the list in a named group only when given a label', () => {
    const { rerender } = render(
      <StatTiles label="Shelf">
        <StatTile label="Owned" value={1} />
      </StatTiles>,
    )
    expect(screen.getByRole('group', { name: 'Shelf' })).toBeInTheDocument()
    rerender(
      <StatTiles>
        <StatTile label="Owned" value={1} />
      </StatTiles>,
    )
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.getByRole('term')).toHaveTextContent('Owned')
  })

  it('draws a tile as a flat card, with the figure in the serif and the label a kicker (mono in CSS)', () => {
    const { container } = render(
      <StatTiles>
        <StatTile label="Owned" value={107} detail="70 public" />
      </StatTiles>,
    )
    const tile = container.querySelector('.stat-tile')
    expect(tile.className).toContain('border-border')
    expect(tile.className).toContain('bg-card')
    expect(tile.className).not.toMatch(/shadow|rounded-4xl/)
    expect(container.querySelector('.stat-value').className).toContain(
      'font-heading',
    )
    expect(container.querySelector('dt')).toHaveClass('kicker')
  })

  it('keeps the composite tile on the same card', () => {
    const { container } = render(
      <StatTiles figures>
        <StatTile label="Rating">4 of 5</StatTile>
      </StatTiles>,
    )
    const tile = container.querySelector('.stat-tile-figures')
    expect(tile).toHaveClass('stat-tile')
    expect(tile.className).toContain('bg-card')
  })

  it('keeps the old inherited size and colour, and the figures tile its 12px padding', () => {
    const { container } = render(
      <StatTiles figures>
        <StatTile label="Rating">4 of 5</StatTile>
        <StatTile label="Owned" value={1} />
      </StatTiles>,
    )
    for (const tile of container.querySelectorAll('.stat-tile')) {
      expect(tile.className).toContain('text-[1rem]')
      expect(tile.className).toContain('text-muted-foreground')
    }
    expect(container.querySelector('.stat-tile-figures').className).toContain(
      'py-3',
    )
    expect(container.querySelector('dt').className).not.toMatch(/text-/)
  })

  it.each([
    [3, 'grid-cols-[repeat(3,minmax(0,1fr))]'],
    [6, 'grid-cols-[repeat(3,minmax(0,1fr))]'],
    [5, 'grid-cols-[repeat(5,minmax(0,1fr))]'],
    [7, 'grid-cols-[repeat(4,minmax(0,1fr))]'],
    [8, 'grid-cols-[repeat(4,minmax(0,1fr))]'],
  ])('balances %i tiles across the desktop row (#653)', (count, column) => {
    const { container } = render(
      <StatTiles balanced>
        {Array.from({ length: count }, (_, n) => (
          <StatTile key={n} label={`L${n}`} value={n} />
        ))}
      </StatTiles>,
    )
    const list = container.querySelector('dl')
    expect(list.className).toContain(column)
    expect(list.className).toContain('nth-child(odd)]:col-span-2')
    expect(list.parentElement.className).toContain('@container')
    if (count === 7) {
      expect(list.className).toContain(
        '@min-[48rem]:[&>:last-child:nth-child(odd)]:col-span-2',
      )
    }
  })
})
