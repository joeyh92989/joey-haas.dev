import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { spine } from '../../content/spine.js'
import { STALE_HOURS } from '../../lib/nightly.js'

const { reads, pool } = vi.hoisted(() => ({
  reads: {},
  pool: { n: 1 },
}))
vi.mock('../../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: (name) => ({ data: reads[name] ?? null }),
}))
vi.mock('../../lib/daily.js', () => ({ dailyPool: () => Array(pool.n) }))

import RoomStrip from './RoomStrip.jsx'

const status = {
  titles: 5724,
  stores_watched: 12,
  refreshed_at: '2026-10-21T20:00:00Z',
}

function mount() {
  return render(
    <MemoryRouter>
      <RoomStrip items={[]} />
    </MemoryRouter>,
  )
}
afterEach(() => {
  for (const k of Object.keys(reads)) delete reads[k]
  pool.n = 1
  vi.useRealTimers()
})

describe('RoomStrip', () => {
  it('gives the Tour link a 44px phone width (#791)', () => {
    mount()
    expect(screen.getByRole('link', { name: 'Tour' })).toHaveClass(
      'max-[700px]:min-w-11',
    )
  })

  it('has the cards page links: Tonight, the daily game and the overview', () => {
    mount()
    const links = document.querySelector('.shelf-links')
    expect(
      within(links).getByRole('link', { name: spine.next.band.lead }),
    ).toHaveAttribute('href', '/shelf/next')
    expect(
      within(links).getByRole('link', { name: 'Today’s daily game →' }),
    ).toHaveAttribute('href', '/daily')
    // The charts are on the cards page: the link goes there.
    expect(
      within(links).getByRole('link', { name: 'Overview' }),
    ).toHaveAttribute('href', '/shelf/games#overview')
  })

  it('names tonight’s pick when the next read has one, as the cards page does', () => {
    reads.next = { tonight: { picks: [{ title: 'Hades' }] } }
    mount()
    expect(
      screen.getByRole('link', { name: /Tonight’s pick: Hades/ }),
    ).toBeInTheDocument()
  })

  it('leaves the daily link out when no game can be the daily', () => {
    pool.n = 0
    mount()
    expect(screen.queryByRole('link', { name: /daily/i })).toBeNull()
  })

  it('has the catalogue line with the Tour link, and no warning while fresh', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-21T21:00:00Z'))
    reads.status = status
    mount()
    const line = screen.getByText(/Catalog of 5,724 titles/)
    expect(line).toHaveTextContent('12 stores watched')
    expect(line).toHaveTextContent('refreshed October 21, 2026')
    expect(line).not.toHaveTextContent('not refreshed')
    expect(within(line).getByRole('link', { name: 'Tour' })).toHaveAttribute(
      'href',
      '/shelf/how',
    )
  })

  it('says in words when the catalogue is stale', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-25T00:00:00Z'))
    reads.status = status
    mount()
    expect(screen.getByText(/Catalog of 5,724 titles/)).toHaveTextContent(
      spine.shelf.behindStale,
    )
    expect(spine.shelf.behindStale).toContain(String(STALE_HOURS))
  })

  it('shows the lead-in and Tour before the status arrives', () => {
    mount()
    expect(screen.getByText(spine.shelf.behind)).toBeInTheDocument()
    expect(screen.queryByText(/Catalog of/)).toBeNull()
  })
})
