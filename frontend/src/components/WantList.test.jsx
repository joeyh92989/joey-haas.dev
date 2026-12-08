import { POSTER_ART } from './shelf-classes.js'
import '@testing-library/jest-dom'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { comingWords, wantGroups } from '../lib/wantGroups.js'
import WantList from './WantList.jsx'

const NEXT = {
  buy_now: [
    {
      title: 'Celeste',
      platform: 'Nintendo Switch',
      release_date: '2018-01-25',
      release_precision: 'day',
      igdb_url: 'https://www.igdb.com/games/celeste',
    },
  ],
  preorders: [
    {
      title: 'Ravenswatch',
      platform: 'Nintendo Switch 2',
      release_date: '2026-12-10',
      release_precision: 'day',
      igdb_url: null,
    },
  ],
  later: [],
  not_on_cartridge: [
    { title: 'Terranigma', platform: 'SNES', release_date: null },
  ],
}
const MARKED = [
  { id: '7', title: 'Hollow Knight', platforms: ['Nintendo Switch'] },
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-06T12:00:00'))
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function show(groups, props = {}) {
  return render(
    <MemoryRouter>
      <WantList
        groups={groups}
        loading={false}
        failed={false}
        hasData
        onRetry={() => {}}
        {...props}
      />
    </MemoryRouter>,
  )
}

describe('wantGroups', () => {
  it('orders the groups, leaves empty ones out and puts shelf rows last', () => {
    const groups = wantGroups(NEXT, MARKED)
    expect(groups.map((g) => [g.label, g.rows.length])).toEqual([
      ['Out now', 1],
      ['Preorders', 1],
      ['Not on cartridge yet', 1],
      ['Marked on the shelf', 1],
    ])
  })

  it('copes with no body', () => {
    expect(wantGroups(null, [])).toEqual([])
  })
})

describe('comingWords', () => {
  it('reads as precisely as the date is known, and only for the future', () => {
    expect(
      comingWords({ release_date: '2026-12-10', release_precision: 'day' }),
    ).toBe('Coming Dec 10, 2026')
    expect(
      comingWords({ release_date: '2027-01-01', release_precision: 'month' }),
    ).toBe('Coming January 2027')
    expect(
      comingWords({ release_date: '2027-01-01', release_precision: 'year' }),
    ).toBe('Coming 2027')
    expect(
      comingWords({ release_date: '2018-01-25', release_precision: 'day' }),
    ).toBeNull()
    expect(comingWords({ release_date: null })).toBeNull()
  })

  it('compares the period end, not its start', () => {
    const q4 = { release_date: '2026-10-01', release_precision: 'quarter' }
    expect(comingWords(q4, '2026-12-06')).toBe('Coming Q4 2026')
    expect(comingWords(q4, '2026-12-30')).toBe('Coming Q4 2026')
    expect(comingWords(q4, '2027-01-01')).toBeNull()
    const month = { release_date: '2026-12-01', release_precision: 'month' }
    expect(comingWords(month, '2026-12-06')).toBe('Coming December 2026')
    expect(comingWords(month, '2027-01-01')).toBeNull()
    const year = { release_date: '2026-01-01', release_precision: 'year' }
    expect(comingWords(year, '2026-12-06')).toBe('Coming 2026')
    const day = { release_date: '2026-12-05', release_precision: 'day' }
    expect(comingWords(day, '2026-12-06')).toBeNull()
    expect(comingWords(day, '2026-12-05')).toBeNull()
  })
})

describe('WantList', () => {
  it('draws a heading and count per group, and a Coming line for the future', () => {
    show(wantGroups(NEXT, MARKED))
    const out = screen.getByRole('region', { name: /^Out now/ })
    expect(within(out).getByText('Celeste')).toBeInTheDocument()
    expect(within(out).queryByText(/Coming/)).toBeNull()
    const pre = screen.getByRole('region', { name: /^Preorders/ })
    expect(within(pre).getByText('Coming Dec 10, 2026')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /^Later/ })).toBeNull()
  })

  it('links to IGDB where it has a link, to the game page for a shelf row, else nowhere', () => {
    show(wantGroups(NEXT, MARKED))
    const igdb = screen.getByRole('link', { name: /Celeste/ })
    expect(igdb).toHaveAttribute('href', 'https://www.igdb.com/games/celeste')
    expect(igdb).toHaveAttribute('rel', 'noreferrer noopener')
    expect(screen.getByRole('link', { name: /Hollow Knight/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/shelf/7'),
    )
    expect(screen.queryByRole('link', { name: /Ravenswatch/ })).toBeNull()
    expect(screen.getByText('Ravenswatch')).toBeInTheDocument()
  })

  it('lifts only the cards that link, and marks the IGDB link as outside (#792)', () => {
    const { container } = show(wantGroups(NEXT, MARKED))
    const card = (name) => screen.getByText(name).closest('.poster-card')
    expect(card('Ravenswatch').className).not.toContain('translateY')
    // No link: no hover or focus darkening of the cover either.
    expect(card('Ravenswatch')).toHaveAttribute('data-static')
    expect(card('Celeste')).not.toHaveAttribute('data-static')
    expect(POSTER_ART).toContain('.poster-card:not([data-static]):hover_&')
    expect(POSTER_ART).not.toContain('[.poster-card:hover_&]')
    expect(card('Celeste').className).toContain('translateY')
    const igdb = screen.getByRole('link', { name: /Celeste/ })
    expect(igdb).toHaveTextContent('↗')
    expect(igdb).toHaveTextContent('opens IGDB')
    // The mark sits outside the two-line clamp, so a long title cannot clip it.
    expect(igdb.querySelector('.poster-title')).not.toHaveTextContent('↗')
    expect(igdb.querySelector('.poster-outside')).toHaveTextContent('↗')
    expect(
      screen.getByRole('link', { name: /Hollow Knight/ }),
    ).not.toHaveTextContent('↗')
    expect(container.querySelectorAll('.poster-card').length).toBeGreaterThan(2)
  })

  it('links any row with an item_id to its game page, not IGDB', () => {
    show(
      wantGroups(
        {
          buy_now: [
            {
              title: 'Hades',
              platform: 'Nintendo Switch',
              item_id: 'abc',
              item_slug: 'hades',
              igdb_url: 'https://www.igdb.com/games/hades',
            },
          ],
        },
        [],
      ),
    )
    expect(screen.getByRole('link', { name: /Hades/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/shelf/'),
    )
    expect(
      screen.getByRole('link', { name: /Hades/ }).getAttribute('href'),
    ).not.toContain('igdb')
  })

  it('draws every card once when a title repeats across platforms', () => {
    const twin = (platform) => ({ title: 'Hades', platform, igdb_url: null })
    const { container } = show(
      wantGroups(
        { buy_now: [twin('Nintendo Switch'), twin('Nintendo Switch 2')] },
        [],
      ),
    )
    expect(container.querySelectorAll('.poster-card')).toHaveLength(2)
  })

  it('gives an out-now card a release line beside its platform', () => {
    show(wantGroups(NEXT, MARKED))
    expect(
      screen.getByText('Nintendo Switch · Jan 25, 2018'),
    ).toBeInTheDocument()
  })

  it('shows numbers as the figures, not a catalogue number or status', () => {
    show(wantGroups(NEXT, MARKED))
    expect(screen.getByText('On the list')).toBeInTheDocument()
    expect(document.querySelectorAll('.stat-tile')).toHaveLength(5)
    expect(screen.queryByText(/^No\./)).toBeNull()
  })

  it('says the list is empty once loaded, and waits while loading', () => {
    const { unmount } = show([])
    expect(screen.getByText('Nothing on the want list.')).toBeInTheDocument()
    unmount()
    show([], { loading: true, hasData: false })
    expect(screen.queryByText('Nothing on the want list.')).toBeNull()
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    const { container } = show(wantGroups(NEXT, MARKED))
    expect(await axeViolations(container)).toEqual([])
  })
})
