import '@testing-library/jest-dom'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WAKING } from '../../content/status.js'
import { axeViolations } from '../../lib/axe.test-util.js'
import { wantGroups } from '../../lib/wantGroups.js'
import RoomWantList from './RoomWantList.jsx'
import { SelectionProvider, useShelfSelection } from './SelectionContext.jsx'
import { useState } from 'react'

const NEXT = {
  buy_now: [
    {
      title: 'Celeste',
      platform: 'Nintendo Switch',
      release_date: '2018-01-25',
      release_precision: 'day',
      igdb_url: 'https://www.igdb.com/games/celeste',
      cover_url: 'https://example.test/celeste.jpg',
    },
    {
      title: 'Oaken',
      platform: 'Nintendo Switch',
      item_id: 'abc',
      item_slug: 'oaken',
      release_date: '2025-02-01',
      release_precision: 'day',
    },
  ],
  preorders: [
    {
      title: 'Ravenswatch',
      platform: 'Nintendo Switch 2',
      release_date: '2026-12-10',
      release_precision: 'day',
    },
  ],
  later: [
    {
      title: 'Hollow Knight: Silksong DLC',
      platform: 'Nintendo Switch',
      release_date: '2027-01-01',
      release_precision: 'quarter',
    },
  ],
  not_on_cartridge: [{ title: 'Terranigma', platform: 'SNES' }],
}

const KEYS = ['buy_now', 'preorders', 'later']
function wantFrom(next, extra = {}) {
  const groups = wantGroups(next, []).filter((g) => KEYS.includes(g.key))
  return {
    groups,
    total: groups.reduce((n, g) => n + g.rows.length, 0),
    counts: null,
    notOnCartridge: next?.not_on_cartridge?.length ?? 0,
    loading: false,
    failed: false,
    hasData: next != null,
    retry: vi.fn(),
    ...extra,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-06T12:00:00'))
})
afterEach(() => vi.useRealTimers())

function setup(want = wantFrom(NEXT), props = {}) {
  const onClose = vi.fn()
  const view = render(
    <MemoryRouter>
      <RoomWantList want={want} onClose={onClose} {...props} />
    </MemoryRouter>,
  )
  return { onClose, ...view }
}

describe('RoomWantList', () => {
  it('is a region labelled "Want list", with the strip and the game count', () => {
    setup()
    const region = screen.getByRole('region', { name: 'Want list' })
    expect(region.querySelector('[data-strip]')).toHaveTextContent(
      'Want list4 games',
    )
    expect(region).toHaveAttribute('data-room-panel', 'stage')
    // A region, never a dialog: the scene stays usable.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists Out now, Preorders and Later with their counts, and no other group', () => {
    setup()
    const heads = screen.getAllByRole('heading', { level: 2 })
    expect(heads.map((h) => h.textContent)).toEqual([
      'Out now 2',
      'Preorders 1',
      'Later 1',
    ])
    const out = screen.getByRole('region', { name: /^Out now/ })
    expect(within(out).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByText('Terranigma')).toBeNull()
    expect(screen.getByText('1 more is not on cartridge yet.')).toBeVisible()
  })

  it('reads the platform and "Coming <date>" for a release still ahead', () => {
    setup()
    expect(
      screen.getByText('Nintendo Switch 2 · Coming Dec 10, 2026'),
    ).toBeVisible()
    expect(screen.getByText('Nintendo Switch · Coming Q1 2027')).toBeVisible()
    // Out now has no coming words, just the platform.
    const row = screen.getByRole('link', { name: /Celeste/ })
    expect(row).toHaveTextContent('Celeste')
    expect(row).toHaveTextContent('Nintendo Switch')
    expect(row).not.toHaveTextContent('Coming')
  })

  it("links a row as the cards page's do", () => {
    setup()
    expect(screen.getByRole('link', { name: /Celeste/ })).toHaveAttribute(
      'href',
      'https://www.igdb.com/games/celeste',
    )
    expect(screen.getByRole('link', { name: /Oaken/ })).toHaveAttribute(
      'href',
      '/shelf/oaken/',
    )
    // No item and no IGDB page: not a link.
    expect(screen.queryByRole('link', { name: /Ravenswatch/ })).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Open the want list' }),
    ).toHaveAttribute('href', '/shelf/games?show=want')
  })

  it("shows the waking line while What's next has not arrived", () => {
    vi.useFakeTimers()
    setup(wantFrom(null, { loading: true, hasData: false }))
    expect(screen.getByText('Loading…')).toBeVisible()
    act(() => vi.advanceTimersByTime(3500))
    expect(screen.getByText(WAKING)).toBeVisible()
    expect(screen.queryByText(/games$/)).toBeNull()
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0)
  })

  it('offers Try again when the read failed with nothing to show', () => {
    const want = wantFrom(null, { failed: true, hasData: false })
    setup(want)
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(want.retry).toHaveBeenCalled()
  })

  it('says so when the list is empty, in the shared empty state', () => {
    const { container } = setup(
      wantFrom({ buy_now: [], preorders: [], later: [] }),
    )
    expect(screen.getByText('Nothing on the want list.')).toBeVisible()
    expect(container.querySelector('.empty-state')).not.toBeNull()
  })

  it('marks an IGDB link as outside, and an inert row takes no hover', () => {
    setup()
    const igdb = screen.getByRole('link', { name: /Celeste/ })
    expect(igdb).toHaveTextContent('↗')
    expect(igdb).toHaveAccessibleName(/opens IGDB/)
    expect(igdb.className).toContain('hover:')
    const inert = screen.getByText('Ravenswatch').closest('div.flex')
    expect(inert).not.toBeNull()
    expect(inert.className).not.toContain('hover:')
    expect(inert.className).not.toContain('focus-visible')
    // The game's own page is not outside: no mark.
    expect(screen.getByRole('link', { name: /Oaken/ })).not.toHaveTextContent(
      '↗',
    )
  })

  it('closes on Escape and on Close, but not on Escape in a text field or when handled', () => {
    const { onClose } = setup()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
    const input = document.createElement('input')
    document.body.append(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    input.remove()
    expect(onClose).toHaveBeenCalledTimes(2)
    const handled = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    })
    handled.preventDefault()
    act(() => {
      window.dispatchEvent(handled)
    })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('moves focus to its title on mount, unless told not to', () => {
    setup()
    expect(screen.getByText('Want list')).toHaveFocus()
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axeViolations(container)).toEqual([])
  })
})

describe('Escape under another layer', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('leaves the want list open while a dialog is open', () => {
    const { onClose } = setup()
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.append(dialog)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('ignores an expanded control in a header that is not the site masthead', () => {
    const { onClose } = setup()
    const header = document.createElement('header')
    const button = document.createElement('button')
    button.setAttribute('aria-expanded', 'true')
    header.append(button)
    document.body.append(header)
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('leaves it open while the masthead More menu is expanded', () => {
    const { onClose } = setup()
    const header = document.createElement('header')
    header.className = 'mast'
    const button = document.createElement('button')
    button.setAttribute('aria-expanded', 'true')
    header.append(button)
    document.body.append(header)
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    button.setAttribute('aria-expanded', 'false')
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('Escape with a pulled case', () => {
  it('closes the panel and leaves the pulled case: one press, one layer', () => {
    const onClose = vi.fn()
    function Probe() {
      const { hoveredId, hover } = useShelfSelection()
      const [open, setOpen] = useState(false)
      return (
        <>
          <p data-testid="h">{String(hoveredId)}</p>
          <button onClick={() => hover('g1')}>pull</button>
          <button onClick={() => setOpen(true)}>open</button>
          {open && <RoomWantList want={wantFrom(NEXT)} onClose={onClose} />}
        </>
      )
    }
    render(
      <MemoryRouter>
        <SelectionProvider>
          <Probe />
        </SelectionProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByText('pull'))
    // The panel mounts after the provider's listener, the worse order.
    fireEvent.click(screen.getByText('open'))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('h').textContent).toBe('g1')
  })
})
