import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { addDays, honestyLines, weekPieces } from '../lib/closetWeek.js'
import { WEEK_READ } from '../testing/weekFixture.js'
import AdminClosetWeek from './AdminClosetWeek.jsx'

const copy = adminCopy.closetWeek

/** A week of seven days from `start`, with `today`. */
function week(start, today, state = null) {
  return {
    today,
    start,
    days: Array.from({ length: 7 }, (_, i) => ({
      ...WEEK_READ.days[0],
      day: addDays(start, i),
      state: i === 0 ? state : null,
    })),
  }
}

function reply(status, body) {
  return { ok: status < 400, status, json: async () => body }
}

/** Serves `routes` by the request's query string; records the URLs. */
function serve(routes) {
  const fetchMock = vi.fn(async (url) => {
    const query = String(url).split('?')[1] ?? ''
    const answer = routes[query]
    if (answer instanceof Error) throw answer
    return answer ?? reply(500, {})
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function Where() {
  const { search } = useLocation()
  return <p data-testid="search">{search}</p>
}

function renderAt(path = '/admin/closet/week') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AdminClosetWeek />
      <Where />
    </MemoryRouter>,
  )
}

afterEach(() => vi.unstubAllGlobals())

/** The seven day rows (the notes and rows inside them are list items too). */
/** A row's disclosure button: the one in its h2. */
const dayButton = (li) =>
  within(within(li).getByRole('heading', { level: 2 })).getByRole('button')
const ledger = () => Array.from(document.querySelector('.week-ledger').children)

describe('AdminClosetWeek', () => {
  it('reads the week and opens today, the server’s today', async () => {
    const fetchMock = serve({ '': reply(200, WEEK_READ) })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    expect(ledger()).toHaveLength(7)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'This week',
    )
    expect(screen.getByText('Sun, Nov 8 to Sat, Nov 14')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/closet\/week$/)
    const items = ledger()
    expect(items).toHaveLength(7)
    const today = items.find((li) => li.getAttribute('aria-current') === 'date')
    expect(today).toHaveTextContent('Tue, Nov 10')
    expect(today).toHaveTextContent('Today')
    expect(dayButton(today)).toHaveAttribute('aria-expanded', 'true')
    expect(items[3]).toHaveTextContent('Tomorrow')
    // Every day names its state word.
    expect(items[0]).toHaveTextContent('Nothing recorded')
    expect(items[1]).toHaveTextContent('Worn')
    expect(items[5]).toHaveTextContent('Not planned yet')
  })

  it('opens and closes a day with its button', async () => {
    serve({ '': reply(200, WEEK_READ) })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    const buttons = [dayButton(ledger()[0])]
    await userEvent.click(buttons[0])
    expect(buttons[0]).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(buttons[0])
    expect(buttons[0]).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens the ?day= row', async () => {
    const fetchMock = serve({ 'day=2026-11-12': reply(200, WEEK_READ) })
    renderAt('/admin/closet/week?day=2026-11-12')
    await screen.findAllByRole('heading', { level: 2 })
    expect(fetchMock.mock.calls[0][0]).toMatch(/week\?day=2026-11-12$/)
    const open = within(document.querySelector('.week-ledger'))
      .getAllByRole('heading', { level: 2 })
      .map((h) => within(h).getByRole('button'))
      .filter((b) => b.getAttribute('aria-expanded') === 'true')
      .map((b) => b.textContent)
    expect(open).toHaveLength(1)
    expect(open[0]).toContain('Nov 12')
  })

  it('shows the failure with Try again, and the ended session', async () => {
    serve({ '': new Error('network') })
    renderAt()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
    vi.unstubAllGlobals()
    serve({ '': reply(401, {}) })
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/sign/i),
    )
  })

  it('shows the empty state with a link to Today for an empty week', async () => {
    serve({ '': reply(200, week('2026-11-08', '2026-11-10')) })
    renderAt()
    expect(await screen.findByText(copy.emptyTitle)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Today' })).toHaveAttribute(
      'href',
      '/admin/closet/today',
    )
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    // Tomorrow has nothing to open in an empty week.
    expect(
      screen.queryByRole('button', { name: copy.tomorrow }),
    ).not.toBeInTheDocument()
  })

  it('goes back to this week, with a line, on a 422', async () => {
    const fetchMock = serve({
      'day=2030-01-01': reply(422, {}),
      '': reply(200, WEEK_READ),
    })
    renderAt('/admin/closet/week?day=2030-01-01')
    expect(await screen.findByText(copy.outOfRange)).toBeInTheDocument()
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByTestId('search')).toHaveTextContent('')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('opens tomorrow in the same week without another read, focused', async () => {
    const fetchMock = serve({ '': reply(200, WEEK_READ) })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.tomorrow }))
    const tomorrow = ledger()[3]
    const button = dayButton(tomorrow)
    await waitFor(() => expect(button).toHaveFocus())
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('search')).toHaveTextContent('?day=2026-11-11')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reopens tomorrow when ?day= already names it and it was collapsed', async () => {
    serve({ 'day=2026-11-11': reply(200, WEEK_READ) })
    renderAt('/admin/closet/week?day=2026-11-11')
    await screen.findAllByRole('heading', { level: 2 })
    const button = dayButton(ledger()[3])
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(screen.getByRole('button', { name: copy.tomorrow }))
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'true'))
    expect(button).toHaveFocus()
  })

  it('loads next week on a Saturday, then offers Back to this week', async () => {
    const saturday = week('2026-11-08', '2026-11-14', 'projected')
    const next = week('2026-11-15', '2026-11-14', 'projected')
    const fetchMock = serve({
      '': reply(200, saturday),
      'day=2026-11-15': reply(200, next),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    expect(
      screen.queryByRole('button', { name: copy.backToWeek }),
    ).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: copy.tomorrow }))
    await waitFor(() =>
      expect(
        screen.getByText('Sun, Nov 15 to Sat, Nov 21'),
      ).toBeInTheDocument(),
    )
    expect(fetchMock.mock.calls[1][0]).toMatch(/week\?day=2026-11-15$/)
    const first = dayButton(ledger()[0])
    await waitFor(() => expect(first).toHaveFocus())
    expect(first).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.titleNext,
    )
    await userEvent.click(screen.getByRole('button', { name: copy.backToWeek }))
    await waitFor(() =>
      expect(screen.getByText('Sun, Nov 8 to Sat, Nov 14')).toBeInTheDocument(),
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.title,
    )
    expect(screen.getByTestId('search')).toHaveTextContent('')
  })

  it('keeps the week on screen and alerts when the next one fails', async () => {
    const saturday = week('2026-11-08', '2026-11-14', 'projected')
    serve({ '': reply(200, saturday), 'day=2026-11-15': reply(500, {}) })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.tomorrow }))
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.moveFailed)
    expect(ledger()).toHaveLength(7)
  })

  it('counts the pieces in a shut panel, and groups them by first day open', async () => {
    serve({ '': reply(200, WEEK_READ) })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    const pieces = weekPieces(WEEK_READ.days, WEEK_READ.today)
    const panel = screen.getByRole('button', {
      name: new RegExp(copy.piecesTitle),
    })
    expect(panel).toHaveAttribute('aria-expanded', 'false')
    // The controlled body is always mounted, hidden, so aria-controls resolves.
    const body = document.getElementById(panel.getAttribute('aria-controls'))
    expect(body).not.toBeNull()
    expect(body).toBeInTheDocument()
    expect(body.hidden).toBe(true)
    expect(panel).toHaveTextContent(copy.piecesSummary(pieces.length))
    await userEvent.click(panel)
    expect(panel).toHaveAttribute('aria-expanded', 'true')
    expect(body.hidden).toBe(false)
    expect(
      screen.getByRole('heading', { level: 3, name: copy.firstNeededToday }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: copy.firstNeeded('Wednesday'),
      }),
    ).toBeInTheDocument()
  })

  it('prints the honesty lines under the pieces', async () => {
    serve({ '': reply(200, WEEK_READ) })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    const footnote = document.querySelector('footer')
    const lines = honestyLines(WEEK_READ.days, WEEK_READ.today)
    expect(
      Array.from(footnote.querySelectorAll('p')).map((p) => p.textContent),
    ).toEqual(lines)
    expect(footnote).toHaveTextContent(copy.timezone)
  })

  it('records Wore this on today, reads the week again and shows Worn with no Undo', async () => {
    const current = {
      ...WEEK_READ,
      days: WEEK_READ.days.map((d) =>
        d.day === WEEK_READ.today ? { ...d, stale: null } : d,
      ),
    }
    const worn = {
      ...current,
      days: current.days.map((d) =>
        d.day === current.today ? { ...d, state: 'worn' } : d,
      ),
    }
    let reads = 0
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'POST') return reply(201, { worn: {} })
      reads += 1
      return reply(200, reads === 1 ? current : worn)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    // Only today's open row offers it.
    expect(screen.getAllByRole('button', { name: copy.woreThis })).toHaveLength(
      1,
    )
    await userEvent.click(screen.getByRole('button', { name: copy.woreThis }))
    await waitFor(() => expect(reads).toBe(2))
    const today = ledger()[2]
    await waitFor(() =>
      expect(dayButton(today)).toHaveTextContent(copy.state.worn),
    )
    expect(dayButton(today)).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByRole('button', { name: copy.woreThis })).toBeNull()
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull()
    const post = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'POST',
    )
    expect(JSON.parse(post[1].body).source).toBe('planned')
  })

  it('puts a failed Wore this in the page alert and leaves the row as it was', async () => {
    const current = {
      ...WEEK_READ,
      days: WEEK_READ.days.map((d) =>
        d.day === WEEK_READ.today ? { ...d, stale: null } : d,
      ),
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) =>
        init?.method === 'POST' ? reply(500, {}) : reply(200, current),
      ),
    )
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.woreThis }))
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.woreFailed)
    expect(dayButton(ledger()[2])).toHaveTextContent('Pinned')
  })

  it('says the wear was recorded when the week cannot be read again', async () => {
    const current = {
      ...WEEK_READ,
      days: WEEK_READ.days.map((d) =>
        d.day === WEEK_READ.today ? { ...d, stale: null } : d,
      ),
    }
    let posted = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        if (init?.method === 'POST') {
          posted = true
          return reply(201, {})
        }
        return posted ? reply(500, {}) : reply(200, current)
      }),
    )
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.woreThis }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      copy.woreReadFailed,
    )
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeDisabled()
  })

  it('keeps Wore this off after the day is shut and opened again', async () => {
    const current = {
      ...WEEK_READ,
      days: WEEK_READ.days.map((d) =>
        d.day === WEEK_READ.today ? { ...d, stale: null } : d,
      ),
    }
    let posted = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        if (init?.method === 'POST') {
          posted = true
          return reply(201, {})
        }
        return posted ? reply(500, {}) : reply(200, current)
      }),
    )
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.woreThis }))
    await screen.findByRole('alert')
    const today = ledger().find((li) => li.dataset.today === 'true')
    await userEvent.click(dayButton(today))
    await userEvent.click(dayButton(today))
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeDisabled()
  })
})
