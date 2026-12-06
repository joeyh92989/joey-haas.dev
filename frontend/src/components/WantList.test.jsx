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

  it('drops a shelf row What’s next already lists, and copes with no body', () => {
    const groups = wantGroups(
      { buy_now: [{ title: 'Hollow Knight', item_id: '7' }] },
      MARKED,
    )
    expect(groups.map((g) => g.key)).toEqual(['buy_now'])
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
    ).toBe('Coming Jan 2027')
    expect(
      comingWords({ release_date: '2027-01-01', release_precision: 'year' }),
    ).toBe('Coming 2027')
    expect(
      comingWords({ release_date: '2018-01-25', release_precision: 'day' }),
    ).toBeNull()
    expect(comingWords({ release_date: null })).toBeNull()
  })
})

describe('WantList', () => {
  it('draws a heading and count per group, and a Coming line for the future', () => {
    show(wantGroups(NEXT, MARKED))
    const out = screen.getByRole('region', { name: /^Out now/ })
    expect(within(out).getByText('Celeste')).toBeInTheDocument()
    expect(within(out).getByText('Nintendo Switch')).toBeInTheDocument()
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
