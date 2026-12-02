import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import ShelfCardActions from './ShelfCardActions.jsx'

vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: vi.fn() }))

const ITEM = {
  id: 'a',
  title: 'Star Fox',
  status: 'backlog',
  rating: 4,
  favorite: false,
  is_public: false,
}

/** Stubs the pointer query; every other query is false. */
function pointer(hover) {
  vi.mocked(useMediaQuery).mockImplementation(
    (query) => hover && query === '(hover: hover)',
  )
}

function renderActions(item = ITEM) {
  const handlers = {
    onRate: vi.fn(),
    onFavorite: vi.fn(),
    onStatus: vi.fn(),
    onPublish: vi.fn(),
    onPin: vi.fn(),
  }
  render(
    <div>
      <ShelfCardActions item={item} {...handlers} />
      <p>outside</p>
    </div>,
  )
  return handlers
}

// jsdom has no showModal; the touch sheet is a native modal dialog (Sheet).
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  vi.mocked(useMediaQuery).mockReset()
})

describe('ShelfCardActions on a pointer device', () => {
  it('renders the panel in place, with no menu button', () => {
    pointer(true)
    renderActions()
    expect(
      screen.getByRole('radiogroup', { name: 'Rating' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /actions for/i })).toBeNull()
    expect(document.querySelector('.shelf-actions')).toHaveAttribute(
      'data-mode',
      'hover',
    )
  })

  it('passes the item and the new value to each callback', async () => {
    pointer(true)
    const handlers = renderActions()

    await userEvent.click(
      screen.getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    expect(handlers.onRate).toHaveBeenCalledWith(ITEM, 8)

    await userEvent.click(screen.getByRole('radio', { name: 'Clear rating' }))
    expect(handlers.onRate).toHaveBeenLastCalledWith(ITEM, null)

    await userEvent.click(screen.getByRole('button', { name: 'Favorite' }))
    expect(handlers.onFavorite).toHaveBeenCalledWith(ITEM, true)

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Status for Star Fox' }),
      'finished',
    )
    expect(handlers.onStatus).toHaveBeenCalledWith(ITEM, 'finished')

    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Public: Star Fox' }),
    )
    expect(handlers.onPublish).toHaveBeenCalledWith(ITEM, true)

    await userEvent.click(screen.getByRole('button', { name: 'Up next' }))
    expect(handlers.onPin).toHaveBeenCalledWith(ITEM, true)
  })

  it('shows Up next as pressed, and unpins', async () => {
    pointer(true)
    const pinned = { ...ITEM, pinned_at: '2026-10-30T20:00:00Z' }
    const handlers = renderActions(pinned)
    const pin = screen.getByRole('button', { name: 'Up next' })
    expect(pin).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(pin)
    expect(handlers.onPin).toHaveBeenCalledWith(pinned, false)
  })

  // The server refuses to pin a game that is only wanted.
  it('offers no Up next for a want-list row', () => {
    pointer(true)
    renderActions({ ...ITEM, owned_format: 'none' })
    expect(screen.queryByRole('button', { name: 'Up next' })).toBeNull()
  })

  it('shows the favourite as pressed, and unfavourites', async () => {
    pointer(true)
    const handlers = renderActions({ ...ITEM, favorite: true })
    const heart = screen.getByRole('button', { name: 'Favorite' })
    expect(heart).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(heart)
    expect(handlers.onFavorite).toHaveBeenCalledWith(
      { ...ITEM, favorite: true },
      false,
    )
  })
})

describe('ShelfCardActions when four favourites are set', () => {
  function renderFull(item = ITEM) {
    const handlers = {
      onRate: vi.fn(),
      onFavorite: vi.fn(),
      onStatus: vi.fn(),
      onPublish: vi.fn(),
    }
    render(<ShelfCardActions item={item} favoritesFull {...handlers} />)
    return handlers
  }

  // aria-disabled rather than disabled: the heart stays focusable, so a
  // keyboard user can reach it and hear why it is unavailable.
  it('marks the empty heart unavailable, and says why', () => {
    pointer(true)
    renderFull()
    const heart = screen.getByRole('button', { name: 'Favorite' })
    expect(heart).toHaveAttribute('aria-disabled', 'true')
    expect(heart).not.toBeDisabled()
    expect(heart).toHaveAccessibleDescription(
      'Four favorites already set. Remove one first.',
    )
  })

  // The page decides what a blocked click does; the card only reports it.
  it('still reports a click on the unavailable heart', async () => {
    pointer(true)
    const handlers = renderFull()
    await userEvent.click(screen.getByRole('button', { name: 'Favorite' }))
    expect(handlers.onFavorite).toHaveBeenCalledWith(ITEM, true)
  })

  it('leaves a favourite’s own heart available, so it can be unfavourited', () => {
    pointer(true)
    renderFull({ ...ITEM, favorite: true })
    const heart = screen.getByRole('button', { name: 'Favorite' })
    expect(heart).not.toHaveAttribute('aria-disabled')
    expect(heart).not.toHaveAccessibleDescription()
  })

  it('is unaffected while there is room', () => {
    pointer(true)
    renderActions()
    expect(
      screen.getByRole('button', { name: 'Favorite' }),
    ).not.toHaveAttribute('aria-disabled')
  })
})

describe('ShelfCardActions public link', () => {
  it('points View public page at the slug (#647)', () => {
    pointer(true)
    render(
      <MemoryRouter>
        <ShelfCardActions
          item={{ ...ITEM, is_public: true, slug: 'star-fox' }}
          onRate={vi.fn()}
          onFavorite={vi.fn()}
          onStatus={vi.fn()}
          onPublish={vi.fn()}
          onPin={vi.fn()}
        />
      </MemoryRouter>,
    )
    expect(
      screen.getByRole('link', { name: 'View public page' }),
    ).toHaveAttribute('href', '/shelf/star-fox/')
  })
})

describe('ShelfCardActions on a touch device', () => {
  it('collapses to one button that opens the panel as a sheet', async () => {
    pointer(false)
    renderActions()

    const button = screen.getByRole('button', { name: 'Actions for Star Fox' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('radiogroup')).toBeNull()

    await userEvent.click(button)

    expect(button).toHaveAttribute('aria-expanded', 'true')
    const sheet = screen.getByRole('dialog', { name: 'Actions for Star Fox' })
    expect(sheet).toContainElement(screen.getByRole('radiogroup'))
  })

  it('closes on Escape and returns focus to the button', async () => {
    pointer(false)
    renderActions()
    const button = screen.getByRole('button', { name: 'Actions for Star Fox' })
    await userEvent.click(button)

    fireEvent(
      screen.getByRole('dialog'),
      new Event('cancel', { cancelable: true }),
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button).toHaveFocus()
  })

  it('closes on a click outside, and stays open on a click inside', async () => {
    pointer(false)
    const handlers = renderActions()
    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Star Fox' }),
    )

    await userEvent.click(
      screen.getByRole('radio', { name: 'Rate 6 out of 10' }),
    )
    expect(handlers.onRate).toHaveBeenCalledWith(ITEM, 6)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    // A press on the backdrop is a click on the dialog itself.
    await userEvent.click(screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('ShelfCardActions status entries', () => {
  it('names the move out of a finished game as Replay with its hint', () => {
    pointer(true)
    renderActions({
      ...ITEM,
      status: 'finished',
      times_completed: 2,
      playthroughs: [
        { number: 1, outcome: 'finished' },
        { number: 2, outcome: 'finished' },
      ],
    })
    expect(
      screen.getByRole('option', { name: 'Replay, starts playthrough 3' }),
    ).toHaveValue('active')
    expect(screen.getByRole('option', { name: 'Finished' })).toHaveValue(
      'finished',
    )
  })

  it('offers the same entries in the touch sheet', async () => {
    pointer(false)
    renderActions({ ...ITEM, status: 'active', playthroughs: [] })
    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Star Fox' }),
    )
    expect(
      screen.getByRole('option', { name: 'Pause, keeps the date' }),
    ).toHaveValue('paused')
    expect(
      screen.getByRole('option', { name: 'Finish, dated today' }),
    ).toHaveValue('finished')
  })
})

describe('ShelfCardActions play button', () => {
  it('starts a backlog game in one click', async () => {
    pointer(true)
    const handlers = renderActions()
    const button = screen.getByRole('button', {
      name: 'Start playing, dated today',
    })
    expect(button).toHaveTextContent('Start playing')

    await userEvent.click(button)

    expect(handlers.onStatus).toHaveBeenCalledWith(ITEM, 'active')
  })

  it.each([
    [
      {
        status: 'paused',
        playthroughs: [{ number: 1, paused_on: '2026-08-12' }],
      },
      'Resume, since Aug 2026',
    ],
    [
      { status: 'finished', times_completed: 2 },
      'Replay, starts playthrough 3',
    ],
    [{ status: 'abandoned' }, 'Try again, starts playthrough 1'],
    [{ status: 'backlog', type: 'comic' }, 'Start reading, dated today'],
  ])('names the move from %o', (overrides, name) => {
    pointer(true)
    renderActions({ ...ITEM, ...overrides })
    expect(screen.getByRole('button', { name })).toBeInTheDocument()
  })

  it('is absent while the game is playing', () => {
    pointer(true)
    renderActions({ ...ITEM, status: 'active' })
    expect(screen.queryByRole('button', { name: /^Start playing/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Resume|^Replay/ })).toBeNull()
  })

  it('is reachable by keyboard on a pointer device', async () => {
    pointer(true)
    renderActions()
    const button = screen.getByRole('button', {
      name: 'Start playing, dated today',
    })
    for (let i = 0; i < 20 && document.activeElement !== button; i += 1) {
      await userEvent.tab()
    }
    expect(button).toHaveFocus()
  })

  // Deliberate: the status menu already offers Playing on a want-list row,
  // and a wanted game can be played without an owned copy. Only Up next,
  // which the server refuses for one, is hidden.
  it('stays on a want-list row, where Up next is hidden', () => {
    pointer(true)
    renderActions({ ...ITEM, owned_format: 'none' })
    expect(
      screen.getByRole('button', { name: 'Start playing, dated today' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Up next' })).toBeNull()
  })

  it('is in the touch sheet', async () => {
    pointer(false)
    const handlers = renderActions()
    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Star Fox' }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Start playing, dated today' }),
    )
    expect(handlers.onStatus).toHaveBeenCalledWith(ITEM, 'active')
  })
})

describe('ShelfCardActions Delete and Redo', () => {
  function stubPreview() {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              items: 1,
              playthroughs: 2,
              play_sessions: 0,
              comic_issues: 0,
              pick_events: 0,
              titles: ['Star Fox'],
            }),
        }),
      ),
    )
  }

  afterEach(() => vi.unstubAllGlobals())

  it('offers neither unless the page wires them', () => {
    pointer(true)
    renderActions()
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Redo/ })).toBeNull()
  })

  it('deletes only after a confirm that names the row and what goes', async () => {
    pointer(true)
    stubPreview()
    const onDelete = vi.fn()
    render(<ShelfCardActions item={ITEM} onDelete={onDelete} />)

    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox' }),
    )
    expect(onDelete).not.toHaveBeenCalled()
    expect(
      await screen.findByText('“Star Fox” goes with 2 playthroughs.'),
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox for good' }),
    )

    expect(onDelete).toHaveBeenCalledWith(ITEM)
  })

  it('sends a row back through Add after its own confirm', async () => {
    pointer(false)
    stubPreview()
    const onRedo = vi.fn()
    render(<ShelfCardActions item={ITEM} onRedo={onRedo} />)

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Star Fox' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Redo Star Fox' }))
    await screen.findByText(/goes with 2 playthroughs/)
    await userEvent.click(
      screen.getByRole('button', { name: 'Yes, redo, Star Fox' }),
    )

    expect(onRedo).toHaveBeenCalledWith(ITEM)
  })
})
