import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import RecordHeader from './RecordHeader.jsx'

const ITEM = {
  type: 'game',
  title: 'Body Harvest',
  year: 1998,
  release_date: '1998-09-30',
  creator: 'DMA Design',
  cover_url: null,
  status: 'finished',
  rating: 8,
  favorite: false,
  shelf_number: 81,
}

function draw(overrides = {}, children = null) {
  const item = { ...ITEM, ...overrides }
  return render(
    <MemoryRouter>
      <RecordHeader item={item} statusWords="Finished · Nov 2026">
        {children}
      </RecordHeader>
    </MemoryRouter>,
  )
}

describe('RecordHeader', () => {
  it('draws the catalogue number in the strip when the item has one', () => {
    draw()
    expect(document.querySelector('[data-strip]')).toHaveTextContent('No. 081')
  })

  it('draws no number when the item has none, as on a snapshot preview', () => {
    draw({ shelf_number: undefined })
    expect(screen.queryByText(/No\./)).toBeNull()
    expect(document.querySelector('[data-strip]')).toHaveTextContent(
      'Finished · Nov 2026',
    )
  })

  it('draws the status mark with its word', () => {
    draw()
    const mark = document.querySelector('[data-slot="status-mark-square"]')
    expect(mark).toHaveAttribute('data-filled', 'true')
    expect(screen.getByText('Finished · Nov 2026')).toBeInTheDocument()
  })

  it('draws the heart only for a favourite', () => {
    const { unmount } = draw()
    expect(screen.queryByRole('img', { name: 'Favorite' })).toBeNull()
    unmount()
    draw({ favorite: true })
    expect(screen.getByRole('img', { name: 'Favorite' })).toHaveTextContent('♥')
  })

  it('says Released with the full date and the studio', () => {
    draw()
    expect(
      screen.getByText('Released Sep 30, 1998 · DMA Design'),
    ).toBeInTheDocument()
  })

  it('says the year alone when only a year is known', () => {
    draw({ release_date: null })
    expect(screen.getByText('Released 1998 · DMA Design')).toBeInTheDocument()
  })

  it('says Coming for a date still ahead', () => {
    draw({ release_date: '2999-12-10', year: 2999, status: 'backlog' })
    expect(
      screen.getByText('Coming Dec 10, 2999 · DMA Design'),
    ).toBeInTheDocument()
  })

  it('draws the rating large, and Not rated without one', () => {
    const { unmount } = draw()
    const rating = screen.getByRole('img', { name: '8 out of 10' })
    expect(rating).toHaveTextContent('★8')
    expect(screen.getByText('out of 10')).toHaveAttribute('aria-hidden', 'true')
    unmount()
    draw({ rating: null })
    expect(screen.getByText('Not rated')).toBeInTheDocument()
  })

  it('puts the title in the h1 and the children under the rating', () => {
    draw({}, <a href="/edit">Edit</a>)
    expect(
      within(document.querySelector('header.page-header')).getByRole(
        'heading',
        { level: 1, name: 'Body Harvest' },
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit' })).toBeInTheDocument()
  })

  it('draws the take as a quote beside the rating', () => {
    draw({ take: 'Ugly and clumsy, and years ahead of its time.' })
    const quote = screen.getByText(
      'Ugly and clumsy, and years ahead of its time.',
    )
    expect(quote.closest('blockquote')).not.toBeNull()
    expect(quote.closest('.item-rating')).not.toBeNull()
  })

  it('draws the take beside Not rated too', () => {
    draw({ rating: null, take: 'Not for me.' })
    expect(screen.getByText('Not rated')).toBeInTheDocument()
    expect(screen.getByText('Not for me.')).toBeInTheDocument()
  })

  it('draws no quote without a take', () => {
    draw({ take: null })
    expect(document.querySelector('blockquote')).toBeNull()
    draw()
    expect(document.querySelector('blockquote')).toBeNull()
  })

  it('keeps the heading row to its content so the rating sits under the title', () => {
    draw({ take: null })
    const grid = document.querySelector('.item-heading').parentElement
    expect(grid.className).toContain('min-[701px]:grid-rows-[auto_1fr]')
    expect(document.querySelector('.item-cover').className).toContain(
      'min-[701px]:row-span-2',
    )
  })
})
