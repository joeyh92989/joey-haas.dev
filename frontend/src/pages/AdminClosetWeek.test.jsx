import '@testing-library/jest-dom'
import process from 'node:process'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { addDays, honestyLines, weekPieces } from '../lib/closetWeek.js'
import answers from '../../../backend/tests/fixtures/whatif.json'
import { WEEK_READ } from '../testing/weekFixture.js'
import AdminClosetWeek from './AdminClosetWeek.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'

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
  const go = useNavigate()
  return (
    <>
      <p data-testid="search">{search}</p>
      <button
        type="button"
        onClick={() => go('/admin/closet/week?day=2026-11-18')}
      >
        test-go-next-week
      </button>
      <button type="button" onClick={() => go(-1)}>
        test-go-back
      </button>
    </>
  )
}

function renderAt(path = '/admin/closet/week') {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={[path]}>
      <AdminClosetWeek />
      <Where />
    </MemoryRouter>,
  )
}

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
  vi.unstubAllGlobals()
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
})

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

  it('links Plan a trip to the new-trip form from the header', async () => {
    serve({ '': reply(200, WEEK_READ) })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    expect(
      screen.getByRole('link', { name: adminCopy.closetTrips.plan }),
    ).toHaveAttribute('href', '/admin/closet/trips/new')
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

  describe('the wash (#831)', () => {
    const withToday = (over) => ({
      ...WEEK_READ,
      days: WEEK_READ.days.map((d) =>
        d.day === WEEK_READ.today ? { ...d, ...over(d) } : d,
      ),
    })
    const todayRow = () =>
      ledger().find((li) => li.getAttribute('aria-current') === 'date')

    it('says "a piece is in the wash" on a stale pinned day, and keeps Wore this', async () => {
      serve({
        '': reply(
          200,
          withToday(() => ({ stale: 'laundry' })),
        ),
      })
      renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      expect(todayRow()).toHaveTextContent('a piece in it is in the wash')
      expect(todayRow()).toHaveTextContent(copy.state.pinned)
      expect(
        screen.getByRole('button', { name: copy.woreThis }),
      ).toBeInTheDocument()
    })

    it('still hides Wore this on a day out of date for another reason', async () => {
      serve({
        '': reply(
          200,
          withToday(() => ({ stale: 'inactive' })),
        ),
      })
      renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      expect(screen.queryByRole('button', { name: copy.woreThis })).toBeNull()
    })

    it('hints, softly, when a Build-around piece is in the hamper', async () => {
      const lead = WEEK_READ.days[2].plan.lead.garments[0]
      const body = withToday((d) => ({
        stale: null,
        plan: { ...d.plan, lock: lead.id },
      }))
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url) =>
          String(url).includes('/api/closet/garments')
            ? reply(200, {
                garments: [
                  {
                    id: lead.id,
                    status: 'active',
                    in_hamper_since: '2026-12-09T15:00:00Z',
                    in_hamper: true,
                  },
                ],
              })
            : reply(200, body),
        ),
      )
      renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      await waitFor(() =>
        expect(todayRow()).toHaveTextContent(
          'The piece you built this around is in the wash.',
        ),
      )
    })

    it('says nothing, and draws no error, when the hamper cannot be read', async () => {
      const lead = WEEK_READ.days[2].plan.lead.garments[0]
      const body = withToday((d) => ({
        stale: null,
        plan: { ...d.plan, lock: lead.id },
      }))
      const fetchMock = vi.fn(async (url) =>
        String(url).includes('/api/closet/garments')
          ? reply(500, {})
          : reply(200, body),
      )
      vi.stubGlobal('fetch', fetchMock)
      renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      // Wait for the garments read to be made and to settle, then assert.
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(([u]) =>
            String(u).includes('/api/closet/garments'),
          ),
        ).toBe(true),
      )
      await act(async () => {
        await Promise.all(fetchMock.mock.results.map((r) => r.value))
      })
      expect(todayRow()).not.toHaveTextContent('built this around')
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('does not read the garments when no day is locked', async () => {
      const fetchMock = vi.fn(async (url) => {
        if (String(url).includes('/api/closet/garments'))
          throw new Error('the hamper must not be read without a lock')
        return reply(200, WEEK_READ)
      })
      vi.stubGlobal('fetch', fetchMock)
      renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      await act(async () => {})
      expect(
        fetchMock.mock.calls.filter(([u]) =>
          String(u).includes('/api/closet/garments'),
        ),
      ).toHaveLength(0)
    })

    it('reads the garments once while the set of locked pieces is unchanged', async () => {
      const lead = WEEK_READ.days[2].plan.lead.garments[0]
      const body = withToday((d) => ({
        stale: null,
        plan: { ...d.plan, lock: lead.id },
      }))
      const fetchMock = vi.fn(async (url) =>
        String(url).includes('/api/closet/garments')
          ? reply(200, { garments: [] })
          : reply(200, body),
      )
      vi.stubGlobal('fetch', fetchMock)
      renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      // Opening and shutting a day sets no week; a new read of the same week would.
      await userEvent.click(dayButton(ledger()[3]))
      await userEvent.click(dayButton(ledger()[3]))
      await act(async () => {})
      expect(
        fetchMock.mock.calls.filter(([u]) =>
          String(u).includes('/api/closet/garments'),
        ),
      ).toHaveLength(1)
    })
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

// ---- Editing (#563) -------------------------------------------------------

const QUOTA = "Gemini's daily quota is used up"
const BIG = { ...WEEK_READ, edit_until: '2026-11-24', plan_budget: 4 }
const clone = (value) => structuredClone(value)

/** A router over method and path. `state.week` is what GET /week answers. */
function editServer(state, routes = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const method = init.method ?? 'GET'
      const path = String(url)
        .split('?')[0]
        .replace(/^.*\/api\/closet/, '')
      const body = init.body ? JSON.parse(init.body) : undefined
      calls.push({ method, path, query: String(url).split('?')[1], body })
      if (method === 'GET' && path === '/week') return reply(200, state.week)
      const handler = routes[`${method} ${path}`]
      if (handler) return handler(body, state)
      return reply(200, {})
    }),
  )
  return calls
}

const mutate = (state, day, patch) => {
  state.week = clone(state.week)
  const entry = state.week.days.find((item) => item.day === day)
  Object.assign(entry, patch)
  return entry
}
const sent = (calls) => calls.map((c) => `${c.method} ${c.path}`)

async function openWednesday() {
  renderAt('/admin/closet/week?day=2026-11-11')
  await screen.findAllByRole('heading', { level: 2 })
}

describe('AdminClosetWeek editing', () => {
  it('pins and unpins, then undoes', async () => {
    const state = { week: clone(BIG) }
    const calls = editServer(state, {
      'POST /plans/2026-11-10/pin': (body) => {
        mutate(state, '2026-11-10', {
          state: body.pinned ? 'pinned' : 'projected',
        })
        return reply(200, {})
      },
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Unpin' }))
    expect(
      (await screen.findAllByText('Unpinned Tuesday. A redo can change it.'))
        .length,
    ).toBeGreaterThan(0)
    expect(calls.find((c) => c.path.endsWith('/pin')).body).toEqual({
      pinned: false,
    })
    expect(
      screen.getByRole('button', { name: 'Pin this day' }),
    ).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Unpin' })).toBeInTheDocument(),
    )
    expect(calls.filter((c) => c.path.endsWith('/pin')).at(-1).body).toEqual({
      pinned: true,
    })
  })

  it('puts an override, plans with fill, names the moved day, and undoes with a DELETE', async () => {
    const state = { week: clone(BIG) }
    const calls = editServer(state, {
      'PUT /days/2026-11-11': () => {
        const entry = mutate(state, '2026-11-11', {
          occasion: 'date',
          override: { occasion: 'date', bike: null },
        })
        entry.plan.lead.garments[2] = {
          ...entry.plan.lead.garments[2],
          id: 'new-top',
          name: 'silk shirt',
        }
        return reply(200, { unpinned: false })
      },
      'POST /week/plan': () =>
        reply(200, { days: [], moved: ['2026-11-14'], queued: [] }),
      'DELETE /days/2026-11-11': () => {
        mutate(state, '2026-11-11', { occasion: 'office', override: null })
        return reply(204, null)
      },
    })
    await openWednesday()
    await userEvent.click(screen.getByRole('button', { name: 'Date' }))
    const line =
      'Wednesday is now Date. 1 piece changed. Saturday moved too, so it does not repeat Wednesday.'
    expect((await screen.findAllByText(line)).length).toBeGreaterThan(0)
    expect(calls.find((c) => c.method === 'PUT').body).toEqual({
      occasion: 'date',
      bike: null,
    })
    expect(calls.find((c) => c.path === '/week/plan').body).toEqual({
      start: '2026-11-11',
      days: 1,
      mode: 'fill',
      rekeyed: true,
    })
    // The moved day carries its note, and the changed piece "in for the".
    expect(
      screen.getByText('Moved so it does not repeat Wednesday.'),
    ).toBeInTheDocument()
    expect(screen.getByText('in for the top 1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(
      (await screen.findAllByText('Undone. Saturday stays as re-planned.'))
        .length,
    ).toBeGreaterThan(0)
    expect(sent(calls)).toContain('DELETE /days/2026-11-11')
  })

  it.each([
    ['a pinned day', 'pinned', true],
    ['an unpinned day', 'projected', false],
  ])('infers the unpin from a DELETE on %s', async (_label, held, unpinned) => {
    const state = { week: clone(BIG) }
    mutate(state, '2026-11-11', {
      occasion: 'date',
      state: held,
      override: { occasion: 'date', bike: null },
    })
    const calls = editServer(state, {
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
      'DELETE /days/2026-11-11': () => {
        mutate(state, '2026-11-11', {
          occasion: 'office',
          state: 'projected',
          override: null,
        })
        return reply(204, null)
      },
    })
    await openWednesday()
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to the usual Wednesday' }),
    )
    await waitFor(() =>
      expect(sent(calls)).toContain('DELETE /days/2026-11-11'),
    )
    const lines = await screen.findAllByText(/is back on the usual week/)
    expect(lines.length).toBeGreaterThan(0)
    expect(/Wednesday was unpinned\./.test(lines[0].textContent)).toBe(unpinned)
  })

  it('swaps through the sheet, pins, and undoes by swapping back and unpinning', async () => {
    const state = { week: clone(BIG) }
    const tile = {
      ...BIG.days[3].plan.lead.garments[2],
      id: 'pick',
      name: 'plain tee',
    }
    const calls = editServer(state, {
      'GET /candidates': () => reply(200, { candidates: [tile] }),
      'POST /plans/2026-11-11/swap': (body) => {
        const entry = mutate(state, '2026-11-11', { state: 'pinned' })
        if (body.garment_id === 'pick') entry.plan.lead.garments[2] = tile
        return reply(200, { moved: [] })
      },
      'POST /plans/2026-11-11/pin': () => {
        mutate(state, '2026-11-11', { state: 'projected' })
        return reply(200, {})
      },
    })
    await openWednesday()
    await userEvent.click(
      screen.getByRole('button', { name: 'Swap the top 1 on Wednesday' }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: /plain tee/ }),
    )
    expect(calls.find((c) => c.path === '/candidates').query).toContain(
      'day=2026-11-11',
    )
    expect(
      (
        await screen.findAllByText(
          'Swapped and pinned the top on Wednesday: plain tee in for the top 1.',
        )
      ).length,
    ).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(
        sent(calls).filter((c) => c === 'POST /plans/2026-11-11/swap'),
      ).toHaveLength(2),
    )
    await waitFor(() =>
      expect(sent(calls)).toContain('POST /plans/2026-11-11/pin'),
    )
    expect(
      calls.findLast((c) => c.path.endsWith('/swap')).body.garment_id,
    ).toBe(BIG.days[3].plan.lead.garments[2].id)
  })

  it('answers on a pinned day: feedback with the day, unpin, replace; Undo deletes and plans again', async () => {
    const state = { week: clone(BIG) }
    const calls = editServer(state, {
      'POST /feedback': () => reply(201, { id: 'fb1' }),
      'POST /plans/2026-11-10/pin': () => {
        mutate(state, '2026-11-10', { state: 'projected' })
        return reply(200, {})
      },
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
      'DELETE /feedback/fb1': () => reply(204, null),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(
      screen.getByRole('button', { name: 'Not today, top 0' }),
    )
    expect(
      (await screen.findAllByText(/Tuesday was unpinned\./)).length,
    ).toBeGreaterThan(0)
    expect(sent(calls).filter((c) => c !== 'GET /week')).toEqual([
      'POST /feedback',
      'POST /plans/2026-11-10/pin',
      'POST /week/plan',
    ])
    expect(calls.find((c) => c.path === '/feedback').body).toEqual({
      garment_id: BIG.days[2].plan.lead.garments[2].id,
      kind: 'not_today',
      day: '2026-11-10',
    })
    expect(calls.find((c) => c.path === '/week/plan').body.mode).toBe('replace')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(
      (await screen.findAllByText(/planned again by rules\. Pin it again/))
        .length,
    ).toBeGreaterThan(0)
    expect(sent(calls)).toContain('DELETE /feedback/fb1')
  })

  it('reads the garments again after an answer and its Undo (#1081)', async () => {
    const state = { week: clone(BIG) }
    editServer(state, {
      'POST /feedback': () => reply(201, { id: 'fb1' }),
      'POST /plans/2026-11-10/pin': () => {
        mutate(state, '2026-11-10', { state: 'projected' })
        return reply(200, {})
      },
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
      'DELETE /feedback/fb1': () => reply(204, null),
    })
    const { client } = renderAt()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(
      screen.getByRole('button', { name: 'Not today, top 0' }),
    )
    await screen.findAllByText(/Tuesday was unpinned\./)
    const keys = () => spy.mock.calls.map(([f]) => f.queryKey[0])
    expect(keys()).toContain('/api/closet/garments')
    spy.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await screen.findAllByText(/planned again by rules\. Pin it again/)
    expect(keys()).toContain('/api/closet/garments')
  })

  it('keeps Undo when the third step fails', async () => {
    const state = { week: clone(BIG) }
    editServer(state, {
      'POST /feedback': () => reply(201, { id: 'fb1' }),
      'POST /week/plan': () => reply(500, { detail: 'Boom' }),
    })
    await openWednesday()
    await userEvent.click(
      screen.getByRole('button', { name: 'Not this day, top 1' }),
    )
    expect(
      (
        await screen.findAllByText(
          'Saved. Wednesday could not be planned again: Boom.',
        )
      ).length,
    ).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  it('shows the server words in the alert when a write is refused', async () => {
    const state = { week: clone(BIG) }
    editServer(state, {
      'POST /plans/2026-11-11/pin': () =>
        reply(409, { detail: 'That outfit was worn' }),
    })
    await openWednesday()
    await userEvent.click(screen.getByRole('button', { name: 'Pin this day' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That outfit was worn',
    )
  })

  it('redoes a day: Being planned again, one Try now, and the refused line when the model is out', async () => {
    const state = { week: clone(BIG) }
    let release
    const calls = editServer(state, {
      'POST /week/plan': () =>
        reply(200, { days: [], moved: [], queued: ['2026-11-11'] }),
      'POST /plans/queue/run': async () => {
        await new Promise((resolve) => {
          release = resolve
        })
        mutate(state, '2026-11-11', {
          queue_state: 'waiting',
          queue_note: QUOTA,
        }).plan.ranked_by = 'model'
        return reply(200, {
          ranked: 0,
          struck: 0,
          failed: 0,
          waiting: 1,
          moved: [],
        })
      },
    })
    await openWednesday()
    await userEvent.click(screen.getByRole('button', { name: 'Redo this day' }))
    expect(
      (await screen.findAllByText('Being planned again…')).length,
    ).toBeGreaterThan(0)
    // The page stays usable: the day disclosures are live, the writes are off.
    expect(screen.getByRole('button', { name: 'Pin this day' })).toBeDisabled()
    await waitFor(() => expect(release).toBeTypeOf('function'))
    release()
    const refused = new RegExp(
      `Not redone: ${QUOTA}\\. The plan stays on screen, marked waiting\\. The queue next runs tonight at about \\d{1,2}:17 [AP]M\\.`,
    )
    expect((await screen.findAllByText(refused)).length).toBeGreaterThan(0)
    expect(
      screen.getByText(new RegExp(`Waiting to be planned again: ${QUOTA}`)),
    ).toBeInTheDocument()
    expect(calls.filter((c) => c.path === '/plans/queue/run')).toHaveLength(1)
    expect(calls.find((c) => c.path === '/week/plan').body.mode).toBe('redo')
  })

  it('stops a write chain when the page is left, and when ?day= changes', async () => {
    for (const how of ['unmount', 'navigate']) {
      const state = { week: clone(BIG) }
      let release
      const calls = editServer(state, {
        'POST /plans/2026-11-10/pin': async () => {
          await new Promise((resolve) => {
            release = resolve
          })
          return reply(200, {})
        },
      })
      const view = renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      await userEvent.click(screen.getByRole('button', { name: 'Unpin' }))
      await waitFor(() => expect(release).toBeTypeOf('function'))
      const reads = calls.filter((c) => c.path === '/week').length
      if (how === 'unmount') view.unmount()
      else
        await userEvent.click(
          screen.getByRole('button', { name: 'test-go-next-week' }),
        )
      const afterNav = calls.filter((c) => c.path === '/week').length
      release()
      await new Promise((resolve) => setTimeout(resolve, 20))
      // The old chain read nothing more, and put no line on the new week.
      expect(calls.filter((c) => c.path === '/week').length).toBe(
        how === 'unmount' ? reads : afterNav,
      )
      expect(screen.queryByText(/Unpinned Tuesday/)).toBeNull()
      view.unmount()
    }
  })

  it('says so when Undo could not set the pin back', async () => {
    const state = { week: clone(BIG) }
    const tile = {
      ...BIG.days[3].plan.lead.garments[2],
      id: 'pick',
      name: 'plain tee',
    }
    let pins = 0
    editServer(state, {
      'GET /candidates': () => reply(200, { candidates: [tile] }),
      'POST /plans/2026-11-11/swap': (body) => {
        const entry = mutate(state, '2026-11-11', { state: 'pinned' })
        if (body.garment_id === 'pick') entry.plan.lead.garments[2] = tile
        return reply(200, { moved: [] })
      },
      'POST /plans/2026-11-11/pin': () => {
        pins += 1
        return reply(500, {})
      },
    })
    await openWednesday()
    await userEvent.click(
      screen.getByRole('button', { name: 'Swap the top 1 on Wednesday' }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: /plain tee/ }),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(
      (await screen.findAllByText('Undone, but the pin could not be set back.'))
        .length,
    ).toBeGreaterThan(0)
    expect(pins).toBe(1)
  })

  it('offers Plan this day on a day with no plan', async () => {
    const state = { week: clone(BIG) }
    const calls = editServer(state, {
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
    })
    renderAt('/admin/closet/week?day=2026-11-13')
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Plan this day' }))
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/week/plan').body).toEqual({
        start: '2026-11-13',
        days: 1,
        mode: 'fill',
      }),
    )
  })
})

describe('AdminClosetWeek week actions', () => {
  /** Tuesday to Saturday projected and waiting: five days to redo. */
  function fiveDays(budget = 4) {
    const week = clone(BIG)
    week.plan_budget = budget
    week.days = week.days.map((entry, i) =>
      i < 2
        ? entry
        : {
            ...clone(WEEK_READ.days[3]),
            day: entry.day,
            usual: entry.usual,
            override: null,
            stale: null,
            state: 'projected',
            queue_state: 'waiting',
          },
    )
    return week
  }
  const ranked = { ranked: 1, struck: 0, failed: 0, waiting: 0, moved: [] }
  const queued = [
    '2026-11-10',
    '2026-11-11',
    '2026-11-12',
    '2026-11-13',
    '2026-11-14',
  ]
  const planRoute = () => reply(200, { days: [], moved: [], queued })
  const confirmRedo = async (count = 5) => {
    await userEvent.click(screen.getByRole('button', { name: 'Redo the week' }))
    await userEvent.click(
      screen.getByRole('button', { name: `Redo ${count} days` }),
    )
  }

  it('confirms, redoes, and stops at two model days a press with the queue line', async () => {
    const state = { week: fiveDays() }
    const calls = editServer(state, {
      'POST /week/plan': planRoute,
      'POST /plans/queue/run': () => reply(200, ranked),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Redo the week' }))
    expect(screen.getByRole('button', { name: 'Keep this plan' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Redo 5 days' }))
    const line =
      /Thursday, Friday and Saturday wait for the queue, which next runs tonight at about \d{1,2}:17 [AP]M\./
    expect((await screen.findAllByText(line)).length).toBeGreaterThan(0)
    expect(calls.find((c) => c.path === '/week/plan').body).toEqual({
      start: '2026-11-10',
      days: 5,
      mode: 'redo',
    })
    const runs = calls.filter((c) => c.path === '/plans/queue/run')
    expect(runs).toHaveLength(2)
    expect(runs.map((c) => c.body.day)).toEqual(['2026-11-10', '2026-11-11'])
  })

  it('sends only the days it counted: an empty day is not planned by a redo', async () => {
    const state = { week: fiveDays() }
    state.week.days[3] = {
      ...state.week.days[3],
      plan: null,
      state: null,
      queue_state: null,
    }
    const calls = editServer(state, {
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await confirmRedo(4)
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/week/plan')).toHaveLength(2),
    )
    expect(
      calls.filter((c) => c.path === '/week/plan').map((c) => c.body),
    ).toEqual([
      { start: '2026-11-10', days: 1, mode: 'redo' },
      { start: '2026-11-12', days: 3, mode: 'redo' },
    ])
  })

  it('refuses at the first call: plans stay, every target waits to be planned again', async () => {
    const state = { week: fiveDays() }
    state.week.days.forEach((entry) => {
      if (entry.plan) entry.plan.ranked_by = 'model'
    })
    state.week.days[2].queue_note = QUOTA
    const calls = editServer(state, {
      'POST /week/plan': planRoute,
      'POST /plans/queue/run': () =>
        reply(200, { ranked: 0, struck: 0, failed: 0, waiting: 5, moved: [] }),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await confirmRedo()
    const refused = new RegExp(
      `Not redone: ${QUOTA}\\. The plans stay on screen, marked waiting\\. The queue next runs tonight`,
    )
    expect((await screen.findAllByText(refused)).length).toBeGreaterThan(0)
    expect(calls.filter((c) => c.path === '/plans/queue/run')).toHaveLength(1)
    expect(screen.getAllByText(/Waiting to be planned again/)).toHaveLength(5)
  })

  it('stops a later call on a 409 with the server words', async () => {
    const state = { week: fiveDays() }
    let n = 0
    editServer(state, {
      'POST /week/plan': planRoute,
      'POST /plans/queue/run': () => {
        n += 1
        return n === 1
          ? reply(200, ranked)
          : reply(409, { detail: 'Planning is already running' })
      },
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await confirmRedo()
    expect(
      (await screen.findAllByText(/Stopped: Planning is already running\./))
        .length,
    ).toBeGreaterThan(0)
  })

  it('makes no call with a plan budget of 0', async () => {
    const state = { week: fiveDays(0) }
    const calls = editServer(state, { 'POST /week/plan': planRoute })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await confirmRedo()
    expect(
      (await screen.findAllByText(/The plan budget is 0 in Profile/)).length,
    ).toBeGreaterThan(0)
    expect(calls.filter((c) => c.path === '/plans/queue/run')).toHaveLength(0)
  })

  it('keeps the plan on screen while the call is out, and shows Asking the model', async () => {
    const state = { week: fiveDays() }
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    editServer(state, {
      'POST /week/plan': planRoute,
      'POST /plans/queue/run': async () => {
        await gate
        return reply(200, ranked)
      },
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await confirmRedo()
    expect(
      (await screen.findAllByText(/Asking the model…/)).length,
    ).toBeGreaterThan(0)
    expect(screen.getAllByText('Being planned again…').length).toBe(5)
    expect(
      screen.getAllByText(
        'wool coat, grey sweater, top 1, grey trousers, sneakers',
      ).length,
    ).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Redo the week' })).toBeDisabled()
    release()
    await waitFor(() =>
      expect(screen.queryByText(/Asking the model…/)).toBeNull(),
    )
  })

  it('plans the week with fill from the banner, keeping every valid day', async () => {
    const state = { week: clone(BIG) }
    const calls = editServer(state, {
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByText(/1 day is not planned yet\./)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Plan my week' }))
    expect(
      (await screen.findAllByText('Planned 3 days by rules.')).length,
    ).toBeGreaterThan(0)
    expect(calls.find((c) => c.path === '/week/plan').body).toEqual({
      start: '2026-11-10',
      days: 5,
      mode: 'fill',
    })
  })

  it('makes Plan my week the empty week’s action', async () => {
    const empty = clone(BIG)
    empty.days = empty.days.map((entry) => ({
      ...entry,
      state: null,
      plan: null,
      stale: null,
    }))
    const state = { week: empty }
    const calls = editServer(state, {
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
    })
    renderAt()
    await screen.findByText(copy.emptyTitle)
    expect(screen.getByText(copy.edit.emptyLine)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Plan my week' }))
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/week/plan')).toBe(true),
    )
  })

  it('stops the loop when the page is left', async () => {
    const state = { week: fiveDays() }
    let release
    const calls = editServer(state, {
      'POST /week/plan': planRoute,
      'POST /plans/queue/run': async () => {
        await new Promise((resolve) => {
          release = resolve
        })
        return reply(200, ranked)
      },
    })
    const { unmount } = renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await confirmRedo()
    await waitFor(() => expect(release).toBeTypeOf('function'))
    unmount()
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls.filter((c) => c.path === '/plans/queue/run')).toHaveLength(1)
  })
})

describe('AdminClosetWeek final fixes (#563)', () => {
  it('sends the slot of the piece chosen, after the slot chip was switched in the sheet', async () => {
    const state = { week: clone(BIG) }
    const bottom = {
      ...BIG.days[3].plan.lead.garments[3],
      id: 'new-bottom',
      name: 'dark chinos',
    }
    const calls = editServer(state, {
      'GET /candidates': () => reply(200, { candidates: [bottom] }),
      'POST /plans/2026-11-11/swap': () => {
        mutate(state, '2026-11-11', { state: 'pinned' }).plan.lead.garments[3] =
          bottom
        return reply(200, { moved: [] })
      },
    })
    await openWednesday()
    await userEvent.click(
      screen.getByRole('button', { name: 'Swap the top 1 on Wednesday' }),
    )
    const sheet = await screen.findByRole('dialog')
    expect(sheet).toHaveTextContent('No model call.')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Bottom' }))
    await userEvent.click(
      await within(sheet).findByRole('button', { name: /dark chinos/ }),
    )
    expect(calls.find((c) => c.path.endsWith('/swap')).body).toEqual({
      slot: 'bottom',
      garment_id: 'new-bottom',
    })
    expect(
      (
        await screen.findAllByText(
          'Swapped and pinned the bottom on Wednesday: dark chinos in for the grey trousers.',
        )
      ).length,
    ).toBeGreaterThan(0)
  })

  it('says on Undo that a swap off the Build-around piece cleared the lock', async () => {
    const state = { week: clone(BIG) }
    const lead = state.week.days[3].plan.lead.garments
    state.week.days[3].plan.lock = lead[2].id
    const tile = { ...lead[2], id: 'pick', name: 'plain tee' }
    editServer(state, {
      'GET /candidates': () => reply(200, { candidates: [tile] }),
      'POST /plans/2026-11-11/swap': () => {
        const entry = mutate(state, '2026-11-11', { state: 'pinned' })
        entry.plan.lead.garments[2] = tile
        entry.plan.lock = null
        return reply(200, { moved: [] })
      },
      'POST /plans/2026-11-11/pin': () => reply(200, {}),
    })
    await openWednesday()
    await userEvent.click(
      screen.getByRole('button', { name: 'Swap the top 1 on Wednesday' }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: /plain tee/ }),
    )
    await screen.findAllByText(/Swapped and pinned/)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(
      (
        await screen.findAllByText(
          /Undone\. The Build-around lock was cleared\./,
        )
      ).length,
    ).toBeGreaterThan(0)
  })

  it('does not say "No model call" in the sheet on today', async () => {
    const state = { week: clone(BIG) }
    editServer(state, {
      'GET /candidates': () => reply(200, { candidates: [] }),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(
      screen.getByRole('button', { name: 'Swap the top 0 on Tuesday' }),
    )
    const sheet = await screen.findByRole('dialog')
    expect(sheet).not.toHaveTextContent('No model call.')
  })

  it('leaves quietly when a write is aborted mid-flight (no unhandled rejection)', async () => {
    const seen = []
    const onRejection = (reason) => seen.push(reason)
    process.on('unhandledRejection', onRejection)
    try {
      const state = { week: clone(BIG) }
      let started = false
      vi.stubGlobal(
        'fetch',
        vi.fn((url, init = {}) => {
          const path = String(url).replace(/^.*\/api\/closet/, '')
          if ((init.method ?? 'GET') === 'GET' && path.startsWith('/week'))
            return Promise.resolve(reply(200, state.week))
          started = true
          return new Promise((resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            )
          })
        }),
      )
      const view = renderAt()
      await screen.findAllByRole('heading', { level: 2 })
      await userEvent.click(screen.getByRole('button', { name: 'Unpin' }))
      await waitFor(() => expect(started).toBe(true))
      view.unmount()
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(seen).toEqual([])
    } finally {
      process.off('unhandledRejection', onRejection)
    }
  })

  it('keeps Wore this off while a write is running', async () => {
    const state = { week: clone(BIG) }
    mutate(state, '2026-11-10', { stale: null })
    let release
    editServer(state, {
      'POST /plans/2026-11-10/pin': async () => {
        await new Promise((resolve) => {
          release = resolve
        })
        return reply(200, {})
      },
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Unpin' }))
    await waitFor(() => expect(release).toBeTypeOf('function'))
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeDisabled()
    release()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: copy.woreThis })).toBeEnabled(),
    )
  })

  it('says why a worn day and a day past the window are not editable', async () => {
    const state = { week: { ...clone(BIG), edit_until: '2026-11-11' } }
    editServer(state)
    renderAt('/admin/closet/week?day=2026-11-12')
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByText(copy.edit.notEditableFar)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pin this day' })).toBeNull()
    const monday = ledger()[1]
    await userEvent.click(dayButton(monday))
    expect(within(monday).getByText(copy.edit.notEditableWorn)).toBeVisible()
  })

  it('says so when Redo the week has nothing to redo', async () => {
    const state = { week: clone(BIG) }
    state.week.days = state.week.days.map((entry) =>
      entry.state === 'projected' ? { ...entry, state: 'pinned' } : entry,
    )
    editServer(state)
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByRole('button', { name: 'Redo the week' })).toBeDisabled()
    expect(screen.getByText(copy.edit.redoNone)).toBeInTheDocument()
  })

  it('says a repeated answer unpinned the day', async () => {
    const state = { week: clone(BIG) }
    editServer(state, {
      'POST /feedback': () => reply(200, { id: 'fb1' }),
      'POST /plans/2026-11-10/pin': () => {
        mutate(state, '2026-11-10', { state: 'projected' })
        return reply(200, {})
      },
      'POST /week/plan': () => reply(200, { days: [], moved: [], queued: [] }),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(
      screen.getByRole('button', { name: 'Not today, top 0' }),
    )
    expect(
      (
        await screen.findAllByText(
          'The top 0 was already turned down. Tuesday was unpinned.',
        )
      ).length,
    ).toBeGreaterThan(0)
  })

  it('names the model days a press can rank from the budget and the cap', async () => {
    const state = { week: { ...clone(BIG), plan_budget: 1 } }
    state.week.days = state.week.days.map((entry) =>
      entry.day === '2026-11-13' ? entry : entry,
    )
    editServer(state)
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    expect(
      screen.getByText(
        /The model ranks up to 1 day now and the rest tonight\./,
      ),
    ).toBeInTheDocument()
  })

  it('draws the Redo the week confirm in its own box under the header, with Redo the week still there', async () => {
    const state = { week: clone(BIG) }
    editServer(state)
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Redo the week' }))
    const keep = screen.getByRole('button', { name: 'Keep this plan' })
    expect(keep).toHaveFocus()
    const box = keep.closest('[data-confirm-box]')
    expect(box).not.toBeNull()
    expect(box.closest('header')).toBeNull()
    expect(screen.getByRole('button', { name: 'Redo the week' })).toBeDisabled()
    expect(screen.getByRole('button', { name: copy.tomorrow })).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    expect(document.querySelector('[data-confirm-box]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Redo the week' })).toHaveFocus()
  })

  it('puts Bike outside the occasion scroller, which a keyboard can reach', async () => {
    const state = { week: clone(BIG) }
    editServer(state)
    await openWednesday()
    const group = screen.getByRole('group', { name: 'Occasion for Wednesday' })
    expect(group).toHaveAttribute('tabindex', '0')
    const bike = screen.getByRole('button', { name: 'Bike' })
    expect(group.contains(bike)).toBe(false)
  })

  it('draws Swap as its own item beside the name, marked for the phone layout', async () => {
    const state = { week: clone(BIG) }
    editServer(state)
    await openWednesday()
    const row = screen
      .getByRole('button', { name: 'Swap the top 1 on Wednesday' })
      .closest('li')
    expect(row).toHaveAttribute('data-acts', 'beside')
    expect(row.querySelector('.outfit-row-text')).not.toContainElement(
      screen.getByRole('button', { name: 'Swap the top 1 on Wednesday' }),
    )
  })

  it('puts the status line under the day head, before the controls', async () => {
    const state = { week: clone(BIG) }
    editServer(state, {
      'POST /plans/2026-11-11/pin': () => {
        mutate(state, '2026-11-11', { state: 'pinned' })
        return reply(200, {})
      },
    })
    await openWednesday()
    await userEvent.click(screen.getByRole('button', { name: 'Pin this day' }))
    const line = await waitFor(() => {
      const found = document.querySelector('[data-week-status="2026-11-11"]')
      expect(found).not.toBeNull()
      return found
    })
    const controls = document.querySelector(
      '[data-week-status] ~ .week-controls',
    )
    expect(controls).not.toBeNull()
    expect(line.compareDocumentPosition(controls) & 4).toBe(4)
  })

  it('moves focus to the week line when Redo the week finishes', async () => {
    const week = clone(BIG)
    week.days = week.days.map((entry, i) =>
      i < 2
        ? entry
        : {
            ...clone(WEEK_READ.days[3]),
            day: entry.day,
            usual: entry.usual,
            override: null,
            stale: null,
            state: 'projected',
            queue_state: 'waiting',
          },
    )
    const state = { week }
    editServer(state, {
      'POST /week/plan': () =>
        reply(200, { days: [], moved: [], queued: ['2026-11-10'] }),
      'POST /plans/queue/run': () =>
        reply(200, { ranked: 1, struck: 0, failed: 0, waiting: 0, moved: [] }),
    })
    renderAt()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'Redo the week' }))
    await userEvent.click(screen.getByRole('button', { name: 'Redo 5 days' }))
    await waitFor(() =>
      expect(document.querySelector('[data-week-loop]')).toHaveFocus(),
    )
  })
})

// ---- What-if (#564) -------------------------------------------------------

describe('AdminClosetWeek What-if', () => {
  /** The week and the what-if answer, by path; records every call. */
  function whatIfServer(state) {
    return editServer(state, {})
  }
  const withWhatIf = (state) => {
    const calls = whatIfServer(state)
    const base = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) =>
        String(url).includes('/api/closet/whatif')
          ? (calls.push({
              method: 'GET',
              path: '/whatif',
              query: String(url).split('?')[1],
            }),
            reply(200, answers.forecast))
          : base(url, init),
      ),
    )
    return calls
  }

  it('shows the What-if button and pushes the view on the open day', async () => {
    const state = { week: clone(BIG) }
    const calls = withWhatIf(state)
    renderAt('/admin/closet/week?day=2026-11-11')
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'What-if' }))
    expect(
      await screen.findByRole('region', { name: 'The picks' }),
    ).toBeInTheDocument()
    const search = screen.getByTestId('search').textContent
    expect(search).toContain('view=whatif')
    expect(search).toContain('on=2026-11-11')
    expect(search).toContain('day=2026-11-11')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'This week',
    )
    expect(calls.at(-1).path).toBe('/whatif')
    expect(calls.at(-1).query).toBe('day=2026-11-11')
  })

  it('asks for today when the open day is further back than the route answers', async () => {
    const state = { week: clone(BIG) }
    const calls = withWhatIf(state)
    const old = BIG.days[0].day
    // Today is later than the route's seven days back from the open day.
    state.week.today = '2026-11-25'
    renderAt(`/admin/closet/week?day=${old}`)
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'What-if' }))
    await screen.findByRole('region', { name: 'The picks' })
    expect(screen.getByTestId('search').textContent).toContain('on=2026-11-25')
    expect(calls.at(-1).query).toBe('day=2026-11-25')
  })

  it('opens What-if straight from the URL, with no week read', async () => {
    const state = { week: clone(BIG) }
    const calls = withWhatIf(state)
    renderAt('/admin/closet/week?view=whatif')
    expect(
      await screen.findByRole('region', { name: 'The picks' }),
    ).toBeInTheDocument()
    expect(sent(calls)).toEqual(['GET /whatif'])
  })

  it('Back to the week returns to the same day with focus on the What-if button', async () => {
    const state = { week: clone(BIG) }
    withWhatIf(state)
    renderAt('/admin/closet/week?day=2026-11-11')
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'What-if' }))
    await screen.findByRole('region', { name: 'The picks' })
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to the week' }),
    )
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByTestId('search').textContent).toBe('?day=2026-11-11')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'What-if' })).toHaveFocus(),
    )
  })

  it('Back to the week goes back in history when What-if pushed the entry, else pushes the week', async () => {
    const state = { week: clone(BIG) }
    withWhatIf(state)
    renderAt('/admin/closet/week?day=2026-11-11')
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'What-if' }))
    await screen.findByRole('region', { name: 'The picks' })
    // An edit replaces the entry and keeps the push marker.
    await userEvent.click(screen.getByRole('button', { name: 'Weekend' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to the week' }),
    )
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByTestId('search').textContent).toBe('?day=2026-11-11')
    // The entry behind is gone: Forward would return to What-if; going back
    // again leaves the app's entry list, not a stray week entry.
    await userEvent.click(screen.getByRole('button', { name: 'test-go-back' }))
    expect(screen.getByTestId('search').textContent).not.toContain('whatif')
  })

  it('Back to the week pushes the week when What-if was opened from a link', async () => {
    const state = { week: clone(BIG) }
    withWhatIf(state)
    renderAt('/admin/closet/week?view=whatif&day=2026-11-11')
    await screen.findByRole('region', { name: 'The picks' })
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to the week' }),
    )
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByTestId('search').textContent).toBe('?day=2026-11-11')
    // Browser back returns to the What-if entry the link opened.
    await userEvent.click(screen.getByRole('button', { name: 'test-go-back' }))
    expect(
      await screen.findByRole('region', { name: 'The picks' }),
    ).toBeInTheDocument()
  })

  it('the browser Back does the same', async () => {
    const state = { week: clone(BIG) }
    withWhatIf(state)
    renderAt('/admin/closet/week?day=2026-11-11')
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'What-if' }))
    await screen.findByRole('region', { name: 'The picks' })
    await userEvent.click(screen.getByRole('button', { name: 'test-go-back' }))
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getByTestId('search').textContent).toBe('?day=2026-11-11')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'What-if' })).toHaveFocus(),
    )
  })

  it('turns the What-if button off while a write runs', async () => {
    const state = { week: clone(BIG) }
    let release
    withWhatIf(state)
    const base = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init = {}) => {
        if (String(url).endsWith('/plans/2026-11-11/pin')) {
          await new Promise((resolve) => {
            release = resolve
          })
          return reply(200, {})
        }
        return base(url, init)
      }),
    )
    await openWednesday()
    await userEvent.click(screen.getByRole('button', { name: 'Pin this day' }))
    await waitFor(() => expect(release).toBeTypeOf('function'))
    expect(screen.getByRole('button', { name: 'What-if' })).toBeDisabled()
    release()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'What-if' })).toBeEnabled(),
    )
  })
})
