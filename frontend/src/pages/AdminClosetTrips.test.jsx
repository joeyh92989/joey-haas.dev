import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminClosetTrips from './AdminClosetTrips.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { ownerDay } from '../lib/formatDate.js'

const copy = adminCopy.closetTrips

const DAY_MS = 24 * 3600 * 1000
const shift = (days) =>
  new Date(Date.parse(`${ownerDay()}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10)

function trip(id, name, from, to, extra = {}) {
  return {
    id,
    name,
    starts_on: shift(from),
    ends_on: shift(to),
    planned: true,
    stale: false,
    packed_count: 10,
    checked_count: 4,
    day_count: 3,
    gap_count: 0,
    laundry_every: null,
    created_at: '2026-12-01T00:00:00Z',
    ...extra,
  }
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

function stub(reply) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => reply),
  )
}

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminClosetTrips />
    </MemoryRouter>,
  )

afterEach(() => vi.unstubAllGlobals())

describe('AdminClosetTrips', () => {
  it('says it is loading, then lists upcoming then past trips', async () => {
    stub(
      json([
        trip('p1', 'Test past trip', -20, -17),
        trip('u2', 'Test later trip', 30, 33),
        trip('u1', 'Test soon trip', 2, 4, { stale: true }),
        trip('u3', 'Test bare trip', 10, 12, {
          planned: false,
          packed_count: 0,
          checked_count: 0,
        }),
      ]),
    )
    renderPage()
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    const upcoming = await screen.findByRole('list', { name: copy.upcoming })
    const rows = within(upcoming).getAllByRole('listitem')
    expect(rows.map((r) => within(r).getByRole('link').textContent)).toEqual([
      expect.stringContaining('Test soon trip'),
      expect.stringContaining('Test bare trip'),
      expect.stringContaining('Test later trip'),
    ])
    expect(rows[0]).toHaveTextContent(copy.status.stale)
    expect(rows[0]).toHaveTextContent('4 of 10 checked')
    expect(rows[1]).toHaveTextContent(copy.status.notPlanned)
    expect(rows[1]).toHaveTextContent(copy.noList)
    expect(rows[2]).toHaveTextContent(copy.status.planned)
    expect(within(rows[0]).getByRole('link')).toHaveAttribute(
      'href',
      '/admin/closet/trips/u1',
    )
    const past = screen.getByRole('list', { name: copy.past })
    expect(within(past).getByText(/Test past trip/)).toBeInTheDocument()
  })

  it('offers Plan a trip in the header', async () => {
    stub(json([trip('u1', 'Test soon trip', 2, 4)]))
    renderPage()
    await screen.findByRole('list', { name: copy.upcoming })
    expect(screen.getByRole('link', { name: copy.plan })).toHaveAttribute(
      'href',
      '/admin/closet/trips/new',
    )
  })

  it('shows the empty state with no trips', async () => {
    stub(json([]))
    renderPage()
    expect(await screen.findByText(copy.emptyTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.emptyLine)).toBeInTheDocument()
  })

  it('says so when the read fails, with Try again', async () => {
    stub(json({}, 500))
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.loadFailed)
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
  })

  it('ends the page when the session is gone', async () => {
    stub(json({}, 401))
    renderPage()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})
