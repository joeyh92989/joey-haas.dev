import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PosterGrid from './PosterGrid.jsx'

const ITEMS = [
  { id: '1', title: 'Hades' },
  { id: '2', title: 'Celeste' },
]

describe('PosterGrid', () => {
  it('renders renderCard for every item, one list item each', () => {
    render(
      <PosterGrid
        items={ITEMS}
        size="comfortable"
        renderCard={(item) => <span>card {item.title}</span>}
      />,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('card Hades')).toBeInTheDocument()
    expect(screen.getByText('card Celeste')).toBeInTheDocument()
  })

  it('sets data-size for the stylesheet', () => {
    render(<PosterGrid items={ITEMS} size="compact" renderCard={() => null} />)
    expect(screen.getByRole('list')).toHaveAttribute('data-size', 'compact')
  })
})

describe('PosterGrid paged', () => {
  // No ResizeObserver here, so a page is seven columns of four rows (28).
  const MANY = Array.from({ length: 70 }, (_, index) => ({
    id: String(index),
    title: `T${index}`,
  }))
  const grid = (props = {}) => (
    <PosterGrid
      items={MANY}
      size="comfortable"
      renderCard={(item) => <span>{item.title}</span>}
      paged
      {...props}
    />
  )

  it('shows whole rows, then more on request', async () => {
    render(grid())
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(28)
    expect(screen.getByText('Showing 28 of 70')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show 28 more' }))
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(56)
    await userEvent.click(screen.getByRole('button', { name: 'Show 14 more' }))
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(70)
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument()
  })

  it('shows everything on Show all', async () => {
    render(grid())
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(70)
  })

  it('returns to the first page when resetKey changes', async () => {
    const { rerender } = render(grid({ resetKey: 'a' }))
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }))
    rerender(grid({ resetKey: 'b' }))
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(28)
  })

  it('moves focus to the first revealed card, even when the button goes', async () => {
    const withLinks = (props = {}) =>
      grid({
        renderCard: (item) => <a href={`#${item.id}`}>{item.title}</a>,
        ...props,
      })
    render(withLinks())
    await userEvent.click(screen.getByRole('button', { name: 'Show 28 more' }))
    expect(screen.getByRole('link', { name: 'T28' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Show 14 more' }))
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'T56' })).toHaveFocus()
  })

  it('moves focus to the first revealed card on Show all', async () => {
    render(
      grid({ renderCard: (item) => <a href={`#${item.id}`}>{item.title}</a> }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getByRole('link', { name: 'T28' })).toHaveFocus()
  })

  it('pages nothing without the prop', () => {
    render(grid({ paged: false }))
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(70)
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument()
  })
})

describe('PosterGrid layouts', () => {
  it('is the loose posters unless told otherwise', () => {
    render(
      <PosterGrid items={ITEMS} size="comfortable" renderCard={() => null} />,
    )
    expect(screen.getByRole('list')).not.toHaveAttribute('data-layout')
  })

  it('widens its columns for numbered cards', () => {
    render(
      <PosterGrid
        items={ITEMS}
        size="comfortable"
        layout="records"
        renderCard={() => null}
      />,
    )
    const list = screen.getByRole('list')
    expect(list).toHaveAttribute('data-layout', 'records')
    expect(list.className).toContain('[--poster-min:12rem]')
  })

  it('lays spines out on a 3, 4, 6 and 12 column rail', () => {
    render(
      <PosterGrid
        items={ITEMS}
        size="comfortable"
        layout="spines"
        renderCard={() => null}
      />,
    )
    const list = screen.getByRole('list')
    expect(list).toHaveAttribute('data-layout', 'spines')
    expect(list.className).toContain('grid-cols-3')
    expect(list.className).toContain('min-[430px]:grid-cols-4')
    expect(list.className).toContain('min-[701px]:grid-cols-6')
    expect(list.className).toContain('min-[981px]:grid-cols-12')
  })
})

describe('PosterGrid column re-measure on a layout switch', () => {
  const MANY = Array.from({ length: 100 }, (_, index) => ({
    id: String(index),
    title: `T${index}`,
  }))

  afterEach(() => vi.unstubAllGlobals())

  it('re-reads the columns when layout changes without a resize', () => {
    // A ResizeObserver that never fires: the container's width is unchanged.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    // The grid's column count follows its layout class, as the real CSS does.
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => ({
      gridTemplateColumns: element.className.includes('grid-cols-12')
        ? Array(12).fill('1fr').join(' ')
        : Array(5).fill('1fr').join(' '),
    }))
    const grid = (layout) => (
      <PosterGrid
        items={MANY}
        size="comfortable"
        renderCard={(item) => <span>{item.title}</span>}
        paged
        layout={layout}
      />
    )
    const { rerender } = render(grid('records'))
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(20)
    rerender(grid('spines'))
    expect(document.querySelectorAll('.poster-grid li')).toHaveLength(48)
  })
})
