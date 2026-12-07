import '@testing-library/jest-dom'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../../lib/axe.test-util.js'
import RoomSheet from './RoomSheet.jsx'
import { SelectionProvider } from './SelectionContext.jsx'

const item = {
  id: 'abc',
  slug: 'hades',
  title: 'Hades',
  type: 'game',
  status: 'finished',
  rating: 9,
  year: 2020,
  creator: 'Supergiant Games',
  cover_url: null,
}

function setup(props = {}) {
  const handlers = {
    onSelect: vi.fn(),
    onClose: vi.fn(),
    returnFocus: vi.fn(),
  }
  const view = render(
    <MemoryRouter>
      <RoomSheet
        item={item}
        number={7}
        prevId="p"
        nextId="n"
        {...handlers}
        {...props}
      />
    </MemoryRouter>,
  )
  return { ...handlers, ...view }
}

describe('RoomSheet', () => {
  it('is a region labelled by the title with the strip, line and verdict', () => {
    setup({ item: { ...item, favorite: true, release_date: '2020-09-17' } })
    const region = screen.getByRole('region', { name: 'Hades' })
    const strip = region.querySelector('[data-strip]')
    expect(strip).toHaveTextContent('No. 007')
    expect(strip).toHaveTextContent('Finished')
    expect(within(strip).getByRole('img', { name: 'Favorite' })).toBeVisible()
    expect(
      screen.getByRole('heading', { level: 2, name: 'Hades' }),
    ).toBeInTheDocument()
    expect(region).toHaveTextContent('Released Sep 17, 2020 · Supergiant Games')
    expect(screen.getByRole('img', { name: '9 out of 10' })).toBeInTheDocument()
    expect(region.querySelector('img:not([role])')).toBeNull()
  })

  it('reads the year alone, "Coming" for a future date, and omits the heart', () => {
    setup({ item: { ...item, release_date: null } })
    expect(screen.getByRole('region')).toHaveTextContent('Released 2020')
    expect(screen.queryByRole('img', { name: 'Favorite' })).toBeNull()
    cleanup()
    setup({
      item: { ...item, release_date: '2099-03-01', release_precision: 'month' },
    })
    expect(screen.getByRole('region')).toHaveTextContent('Coming March 2099')
  })

  it('shows the take as a quote beside the rating, and hides it when unset', () => {
    setup({ item: { ...item, take: 'Dying is the point.' } })
    expect(screen.getByRole('blockquote')).toHaveTextContent(
      'Dying is the point.',
    )
    cleanup()
    setup()
    expect(screen.queryByRole('blockquote')).toBeNull()
  })

  it('says why there is no rating', () => {
    setup({ item: { ...item, rating: null, status: 'backlog' } })
    expect(screen.getByText('Not played yet')).toBeVisible()
    expect(screen.queryByRole('img', { name: /out of 10/ })).toBeNull()
    cleanup()
    setup({ item: { ...item, rating: null } })
    expect(screen.getByText('Not rated yet')).toBeVisible()
  })

  it('lists at most three facts', () => {
    setup({
      item: {
        ...item,
        platform: 'Nintendo Switch',
        physical_format: 'game_card',
        finished_at: '2026-06-12',
        times_completed: 2,
        last_played_on: '2026-07-01',
        tags: [{ group: 'play_style', tag: 'roguelike' }],
      },
    })
    const terms = screen.getAllByRole('term').map((t) => t.textContent)
    expect(terms).toEqual(['My copy', 'Play style', 'Finished'])
    expect(screen.getByRole('region')).toHaveTextContent(
      'Nintendo Switch, game card',
    )
    expect(screen.getByRole('region')).toHaveTextContent(
      'Jun 12, 2026, 2 times',
    )
  })

  it('is a bottom sheet below lg and a panel from lg, never a dialog', () => {
    setup()
    const region = screen.getByRole('region')
    expect(region).toHaveClass('max-h-[64dvh]', 'fixed', 'lg:w-80')
    expect(region).toHaveClass('pb-[env(safe-area-inset-bottom)]')
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    setup({ placement: 'inline' })
    expect(screen.getByRole('region')).not.toHaveClass('fixed')
  })

  it('has no cover image', () => {
    setup({ item: { ...item, cover_url: 'https://x/y.jpg' } })
    expect(document.querySelector('img')).toBeNull()
  })

  it('links to the game page', () => {
    setup()
    expect(
      screen.getByRole('link', { name: 'Open the game page' }),
    ).toHaveAttribute('href', '/shelf/hades/')
  })

  it('selects Previous and Next, disabled at the ends', () => {
    const { onSelect, rerender } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(onSelect).toHaveBeenLastCalledWith('p')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSelect).toHaveBeenLastCalledWith('n')
    rerender(
      <MemoryRouter>
        <RoomSheet
          item={item}
          number={7}
          prevId={null}
          nextId={null}
          onSelect={onSelect}
          onClose={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('closes on the button and on Escape, then returns focus', () => {
    const { onClose, returnFocus } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(returnFocus).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByRole('region'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(returnFocus).toHaveBeenCalledTimes(2)
  })

  it('moves focus to the heading on mount, not on a game change', () => {
    const { rerender } = setup()
    expect(screen.getByRole('heading', { name: 'Hades' })).toHaveFocus()
    const next = screen.getByRole('button', { name: 'Next' })
    next.focus()
    rerender(
      <MemoryRouter>
        <RoomSheet
          item={{ ...item, id: 'z', slug: 'z', title: 'Zed' }}
          number={8}
          prevId="p"
          nextId="n"
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Zed' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
  })

  it('leaves focus alone when focusOnMount is off', () => {
    setup({ focusOnMount: false })
    expect(screen.getByRole('heading', { name: 'Hades' })).not.toHaveFocus()
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axeViolations(container)).toEqual([])
  })

  it('moves focus to the other nav button when Next becomes disabled', () => {
    const { rerender, onSelect, onClose } = setup()
    screen.getByRole('button', { name: 'Next' }).focus()
    rerender(
      <MemoryRouter>
        <RoomSheet
          item={item}
          number={7}
          prevId="p"
          nextId={null}
          onSelect={onSelect}
          onClose={onClose}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveFocus()
  })

  it('moves focus to the heading when Previous disables and Next is disabled too', () => {
    const { rerender, onSelect, onClose } = setup({ prevId: 'p', nextId: null })
    screen.getByRole('button', { name: 'Previous' }).focus()
    rerender(
      <MemoryRouter>
        <RoomSheet
          item={item}
          number={7}
          prevId={null}
          nextId={null}
          onSelect={onSelect}
          onClose={onClose}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Hades' })).toHaveFocus()
  })

  it('moves focus to Next when Previous becomes disabled at the start', () => {
    const { rerender, onSelect, onClose } = setup()
    screen.getByRole('button', { name: 'Previous' }).focus()
    rerender(
      <MemoryRouter>
        <RoomSheet
          item={item}
          number={7}
          prevId={null}
          nextId="n"
          onSelect={onSelect}
          onClose={onClose}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
  })

  it('Escape closes the sheet and the same press does not zoom out', () => {
    const onZoomOut = vi.fn()
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <SelectionProvider zoomed onZoomOut={onZoomOut}>
          <RoomSheet
            item={item}
            number={7}
            onSelect={() => {}}
            onClose={onClose}
          />
        </SelectionProvider>
      </MemoryRouter>,
    )
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), {
      key: 'Escape',
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onZoomOut).not.toHaveBeenCalled()
  })
})
