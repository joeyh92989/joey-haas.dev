import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import OnTheseLists from './OnTheseLists.jsx'

const LISTS = [
  { slug: 'best-of-2026', title: 'Best of 2026', position: 4, count: 5 },
  {
    slug: 'n64-oddities',
    title: 'N64 oddities',
    position: 1,
    count: 6,
    entry_note: 'The blue cart one.',
  },
  { slug: 'a b', title: 'Odd slug', position: 2, count: 2, entry_note: null },
]

function draw(lists) {
  return render(
    <MemoryRouter>
      <OnTheseLists lists={lists} />
    </MemoryRouter>,
  )
}

describe('OnTheseLists', () => {
  it('underlines its links and gives them the phone hit height (#791)', () => {
    draw(LISTS)
    const link = screen.getByRole('link', { name: 'Best of 2026' })
    expect(link).toHaveClass('underline', 'max-[700px]:min-h-11')
  })

  it('draws a row per list: position of count, and a link to the list', () => {
    draw(LISTS)
    expect(
      screen.getByRole('heading', { level: 2, name: 'On these lists' }),
    ).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByText('4 of 5')).toBeInTheDocument()
    expect(
      within(rows[0]).getByRole('link', { name: 'Best of 2026' }),
    ).toHaveAttribute('href', '/shelf/lists/best-of-2026/')
    expect(within(rows[1]).getByText('1 of 6')).toBeInTheDocument()
    // The entry's own note sits under its row; a row without one adds nothing.
    expect(within(rows[1]).getByText('The blue cart one.')).toBeInTheDocument()
    expect(rows[0]).not.toHaveTextContent('blue cart')
    expect(
      within(rows[2]).getByRole('link', { name: 'Odd slug' }),
    ).toHaveAttribute('href', '/shelf/lists/a%20b/')
  })

  it('draws nothing when the game is on no list, or the field is absent', () => {
    const { container, unmount } = draw([])
    expect(container).toBeEmptyDOMElement()
    unmount()
    const again = draw(undefined)
    expect(again.container).toBeEmptyDOMElement()
  })
})
