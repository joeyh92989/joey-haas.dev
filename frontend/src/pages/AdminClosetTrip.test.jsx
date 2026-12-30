import '@testing-library/jest-dom'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import AdminClosetTrip from './AdminClosetTrip.jsx'
import { adminCopy } from '../content/adminCopy.js'

const copy = adminCopy.closetTrips.detail
const ID = '11111111-1111-4111-8111-111111111111'

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

const piece = (n, extra = {}) => ({
  id: `g${n}`,
  name: `Piece ${n}`,
  image: null,
  primary_hex: '#336699',
  status: 'active',
  available: true,
  days: ['2027-03-01', '2027-03-02'],
  checked: false,
  ...extra,
})

function trip(extra = {}) {
  return {
    id: ID,
    name: 'Test trip',
    starts_on: '2027-03-01',
    ends_on: '2027-03-02',
    laundry_every: null,
    created_at: '2027-02-01T00:00:00Z',
    day_count: 2,
    planned: true,
    stale: false,
    packed_count: 3,
    checked_count: 0,
    gap_count: 1,
    days: [],
    packing: [
      { slot: 'top', items: [piece(1), piece(2)] },
      { slot: 'shoes', items: [piece(3)] },
    ],
    day_plans: [
      {
        day: '2027-03-01',
        occasion: 'travel',
        low: 50,
        high: 60,
        outfit: [
          {
            slot: 'top',
            id: 'g1',
            name: 'Piece 1',
            image: null,
            primary_hex: '#336699',
            available: true,
            swapped: false,
          },
          {
            slot: 'shoes',
            id: 'g3',
            name: 'Piece 3',
            image: null,
            primary_hex: null,
            available: true,
            swapped: true,
          },
        ],
        relaxed: { top: ['formality'] },
        gaps: ['bottom'],
      },
      {
        day: '2027-03-02',
        occasion: 'event',
        low: 40,
        high: 55,
        outfit: [
          {
            slot: 'top',
            id: 'g2',
            name: 'Piece 2',
            image: null,
            primary_hex: null,
            available: true,
            swapped: false,
          },
        ],
        relaxed: {},
        gaps: [],
      },
    ],
    ...extra,
  }
}

/** Routes by "METHOD path"; records every call. A handler may return a promise. */
function stub(handlers) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const method = init.method ?? 'GET'
      const call = {
        url,
        method,
        body: init.body && JSON.parse(init.body),
      }
      calls.push(call)
      const key = Object.keys(handlers).find((k) => {
        const [m, ...rest] = k.split(' ')
        return m === method && String(url).includes(rest.join(' '))
      })
      return key ? handlers[key](call) : json({})
    }),
  )
  return calls
}

function renderAt(path = `/admin/closet/trips/${ID}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/closet/trips/:id" element={<AdminClosetTrip />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The real route table, with a way to move it to another trip. */
function renderApp() {
  let navigate
  function Grab() {
    navigate = useNavigate()
    return null
  }
  render(
    <MemoryRouter initialEntries={[`/admin/closet/trips/${ID}`]}>
      <App />
      <Grab />
    </MemoryRouter>,
  )
  return (id) => act(() => navigate(`/admin/closet/trips/${id}`))
}

const text = (element) => element.textContent

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute('open')
  }
})
afterEach(() => vi.unstubAllGlobals())

describe('AdminClosetTrip', () => {
  it('shows the name, dates, an Edit link and the progress', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip({ checked_count: 1 })) })
    renderAt()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Test trip' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: copy.edit })).toHaveAttribute(
      'href',
      `/admin/closet/trips/${ID}/edit`,
    )
    expect(screen.getByText('1 of 3 checked')).toBeInTheDocument()
    expect(screen.getByText(/Mar 1 to Mar 2, 2027/)).toBeInTheDocument()
  })

  // App.jsx keys the page by id and AdminLayout keys its boundary by path;
  // either one remounts it, so this fails only if both go.
  it('starts fresh on a new trip id through the app routes', async () => {
    const NEXT = '22222222-2222-4222-8222-222222222222'
    stub({
      'GET /api/auth/me': () => json({ email: 'admin@example.com' }),
      [`GET /trips/${ID}`]: () => json(trip()),
      [`GET /trips/${NEXT}`]: () => new Promise(() => {}),
    })
    const go = renderApp()
    const first = { level: 1, name: 'Test trip' }
    await screen.findByRole('heading', first)
    await go(NEXT)
    expect(screen.queryByRole('heading', first)).toBeNull()
    await go('not-a-uuid')
    expect(await screen.findByText(copy.noSuchTrip)).toBeInTheDocument()
  })

  it('has the Packing list tab by default, then Days', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip()) })
    renderAt()
    const packing = await screen.findByRole('tab', { name: copy.packingTab })
    expect(packing).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('checkbox', { name: /Piece 1/ })).toBeVisible()
    await userEvent.click(screen.getByRole('tab', { name: copy.daysTab }))
    expect(screen.getByRole('tab', { name: copy.daysTab })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByText('50 to 60 F')).toBeInTheDocument()
  })

  it('groups the packing list by slot with the days worn', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip()) })
    renderAt()
    await screen.findByRole('checkbox', { name: /Piece 1/ })
    expect(screen.getByRole('heading', { name: 'Tops' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Shoes' })).toBeInTheDocument()
    expect(screen.getAllByText(/Mar 1/).length).toBeGreaterThan(0)
  })

  it('shows the stale notice only when stale', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip({ stale: true })) })
    renderAt()
    expect(await screen.findByText(copy.staleNotice)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: copy.replanAction }),
    ).toBeInTheDocument()
  })

  it('has no stale notice for a current plan', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip()) })
    renderAt()
    await screen.findByRole('tab', { name: copy.packingTab })
    expect(screen.queryByText(copy.staleNotice)).toBeNull()
  })

  const ALL_MISSED = [
    { slot: 'mid', limit: 2 },
    { slot: 'top', limit: 2 },
    { slot: 'bottom', limit: 2 },
  ]
  const worn = /is worn (on )?more than/

  it('says each missed limit, in order, with no cause', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip({ missed: ALL_MISSED })) })
    renderAt()
    await screen.findByRole('tab', { name: copy.packingTab })
    expect(screen.getAllByText(worn).map(text)).toEqual([
      'A mid layer is worn on more than 2 days.',
      'A top is worn more than 2 times without a wash.',
      'A bottom is worn on more than 2 days.',
    ])
  })

  it.each([
    ['empty', { missed: [] }],
    ['absent', {}],
  ])('says nothing when missed is %s', async (_, extra) => {
    stub({ [`GET /trips/${ID}`]: () => json(trip(extra)) })
    renderAt()
    await screen.findByRole('tab', { name: copy.packingTab })
    expect(screen.queryByText(worn)).toBeNull()
  })

  it('an unplanned trip prompts to plan, with no tabs, and plans', async () => {
    const planned = trip({ checked_count: 0 })
    const calls = stub({
      [`GET /trips/${ID}`]: () =>
        json(
          trip({
            planned: false,
            packed_count: 0,
            packing: [],
            day_plans: [],
            gap_count: 0,
          }),
        ),
      [`POST /trips/${ID}/plan`]: () => json(planned),
    })
    renderAt()
    expect(await screen.findByText(copy.unplannedTitle)).toBeInTheDocument()
    expect(screen.queryByRole('tab')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: copy.planAction }))
    expect(
      await screen.findByRole('tab', { name: copy.packingTab }),
    ).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(true)
  })

  it('sends one plan request while planning and disables the button', async () => {
    const pending = []
    const calls = stub({
      [`GET /trips/${ID}`]: () =>
        json(
          trip({
            planned: false,
            packed_count: 0,
            packing: [],
            day_plans: [],
            gap_count: 0,
          }),
        ),
      [`POST /trips/${ID}/plan`]: () =>
        new Promise((resolve) => pending.push(resolve)),
    })
    renderAt()
    const button = await screen.findByRole('button', { name: copy.planAction })
    await userEvent.click(button)
    const busy = await screen.findByRole('button', { name: copy.planning })
    expect(busy).toBeDisabled()
    await userEvent.click(busy)
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    await act(async () => pending[0](json(trip())))
  })

  describe('tab keyboard', () => {
    async function open() {
      stub({ [`GET /trips/${ID}`]: () => json(trip()) })
      renderAt()
      return {
        packing: await screen.findByRole('tab', { name: copy.packingTab }),
        days: screen.getByRole('tab', { name: copy.daysTab }),
      }
    }
    const focused = (element) => waitFor(() => expect(element).toHaveFocus())

    it('names the tab list', async () => {
      await open()
      expect(
        screen.getByRole('tablist', { name: copy.tabsLabel }),
      ).toBeInTheDocument()
    })

    it('draws each tab ring outside the tab, not inset', async () => {
      const { packing, days } = await open()
      for (const tab of [packing, days]) {
        expect(tab).toHaveClass('focus-visible:outline-offset-2')
        expect(tab).not.toHaveClass('focus-visible:outline-offset-[-2px]')
      }
    })

    it('has only the selected tab in the Tab order', async () => {
      const { packing, days } = await open()
      expect(packing).toHaveAttribute('tabindex', '0')
      expect(days).toHaveAttribute('tabindex', '-1')
      await userEvent.click(days)
      expect(days).toHaveAttribute('tabindex', '0')
      expect(packing).toHaveAttribute('tabindex', '-1')
    })

    it('moves focus with the arrows, Home and End without selecting', async () => {
      const { packing, days } = await open()
      act(() => packing.focus())
      for (const [key, to] of [
        ['{ArrowRight}', days],
        ['{ArrowLeft}', packing],
        ['{End}', days],
        ['{Home}', packing],
        ['{End}', days],
      ]) {
        await userEvent.keyboard(key)
        await focused(to)
      }
      expect(packing).toHaveAttribute('aria-selected', 'true')
      expect(days).toHaveAttribute('aria-selected', 'false')
    })

    it.each([
      ['Enter', '{Enter}'],
      ['Space', ' '],
    ])('selects the focused tab with %s', async (_, key) => {
      const { packing, days } = await open()
      act(() => packing.focus())
      await userEvent.keyboard('{ArrowRight}')
      await focused(days)
      await userEvent.keyboard(key)
      expect(days).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('50 to 60 F')).toBeInTheDocument()
    })

    it('reaches the panel with Tab, with a focus ring and the same text size', async () => {
      const { packing } = await open()
      act(() => packing.focus())
      await userEvent.tab()
      const panel = screen.getByRole('tabpanel')
      expect(panel).toHaveFocus()
      expect(panel).toHaveAttribute('aria-labelledby', packing.id)
      expect(panel).toHaveClass('focus-ring', 'text-[length:inherit]')
      expect(panel).not.toHaveClass('text-sm')
    })
  })

  it('ties each tab to the panel and the panel to its tab', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip()) })
    renderAt()
    const tab = await screen.findByRole('tab', { name: copy.packingTab })
    const panel = screen.getByRole('tabpanel')
    expect(tab).toHaveAttribute('aria-controls', panel.id)
    expect(panel).toHaveAttribute('aria-labelledby', tab.id)
    await userEvent.click(screen.getByRole('tab', { name: copy.daysTab }))
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      screen.getByRole('tab', { name: copy.daysTab }).id,
    )
  })

  it('the day cards are level-2 headings under the page title', async () => {
    stub({ [`GET /trips/${ID}`]: () => json(trip()) })
    renderAt()
    await userEvent.click(
      await screen.findByRole('tab', { name: copy.daysTab }),
    )
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
    expect(
      screen.getByRole('heading', { level: 2, name: 'Mon, Mar 1' }),
    ).toBeInTheDocument()
  })

  it('re-plans and replaces the trip with the response', async () => {
    stub({
      [`GET /trips/${ID}`]: () => json(trip({ stale: true })),
      [`POST /trips/${ID}/plan`]: () =>
        json(trip({ stale: false, name: 'Test trip' })),
    })
    renderAt()
    await userEvent.click(
      await screen.findByRole('button', { name: copy.replanAction }),
    )
    await waitFor(() => expect(screen.queryByText(copy.staleNotice)).toBeNull())
    expect(screen.getByText(copy.replanNote)).toBeInTheDocument()
  })

  it('shows a plan failure and keeps the trip', async () => {
    stub({
      [`GET /trips/${ID}`]: () => json(trip({ stale: true })),
      [`POST /trips/${ID}/plan`]: () => json({ detail: 'Nope' }, 422),
    })
    renderAt()
    await userEvent.click(
      await screen.findByRole('button', { name: copy.replanAction }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Nope')
    expect(screen.getByText(copy.staleNotice)).toBeInTheDocument()
  })

  describe('ticks', () => {
    it('ticks at once and takes the server trip', async () => {
      const calls = stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: () =>
          json(
            trip({
              checked_count: 1,
              packing: [
                { slot: 'top', items: [piece(1, { checked: true }), piece(2)] },
                { slot: 'shoes', items: [piece(3)] },
              ],
            }),
          ),
      })
      renderAt()
      const box = await screen.findByRole('checkbox', { name: /Piece 1/ })
      await userEvent.click(box)
      expect(box).toBeChecked()
      expect(screen.getByText('1 of 3 checked')).toBeInTheDocument()
      await waitFor(() =>
        expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
          garment_id: 'g1',
          checked: true,
        }),
      )
    })

    it('rolls back a failed tick and says so', async () => {
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: () => json({ detail: 'x' }, 500),
      })
      renderAt()
      const box = await screen.findByRole('checkbox', { name: /Piece 1/ })
      await userEvent.click(box)
      expect(await screen.findByText(copy.tickFailed)).toBeInTheDocument()
      expect(box).not.toBeChecked()
      expect(screen.getByText('0 of 3 checked')).toBeInTheDocument()
    })

    it('sends ticks one at a time, in the order made', async () => {
      const pending = []
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: (call) =>
          new Promise((resolve) => pending.push({ call, resolve })),
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('checkbox', { name: /Piece 1/ }),
      )
      await userEvent.click(screen.getByRole('checkbox', { name: /Piece 2/ }))
      await waitFor(() => expect(pending).toHaveLength(1))
      expect(pending[0].call.body.garment_id).toBe('g1')
      await act(async () => pending[0].resolve(json(trip())))
      await waitFor(() => expect(pending).toHaveLength(2))
      expect(pending[1].call.body.garment_id).toBe('g2')
    })

    it('tapping a piece name ticks it, through the row label', async () => {
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: () => new Promise(() => {}),
      })
      renderAt()
      const box = await screen.findByRole('checkbox', { name: /Piece 1/ })
      expect(box.closest('label')).toHaveTextContent('Piece 1')
      await userEvent.click(screen.getByText('Piece 1', { selector: 'span' }))
      expect(box).toBeChecked()
    })

    it('a failure rolls back only its own tick', async () => {
      const pending = []
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: (call) =>
          new Promise((resolve) => pending.push({ call, resolve })),
      })
      renderAt()
      const one = await screen.findByRole('checkbox', { name: /Piece 1/ })
      const two = screen.getByRole('checkbox', { name: /Piece 2/ })
      await userEvent.click(one)
      await userEvent.click(two)
      await waitFor(() => expect(pending).toHaveLength(1))
      await act(async () => pending[0].resolve(json({}, 500)))
      expect(one).not.toBeChecked()
      expect(two).toBeChecked()
      expect(screen.getByText('1 of 3 checked')).toBeInTheDocument()
      await waitFor(() => expect(pending).toHaveLength(2))
      await act(async () =>
        pending[1].resolve(
          json(
            trip({
              checked_count: 1,
              packing: [
                { slot: 'top', items: [piece(1), piece(2, { checked: true })] },
                { slot: 'shoes', items: [piece(3)] },
              ],
            }),
          ),
        ),
      )
      expect(one).not.toBeChecked()
      expect(two).toBeChecked()
      expect(screen.getByText('1 of 3 checked')).toBeInTheDocument()
    })

    it('check then uncheck, both failing, ends as the server had it', async () => {
      const pending = []
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: (call) =>
          new Promise((resolve) => pending.push({ call, resolve })),
      })
      renderAt()
      const one = await screen.findByRole('checkbox', { name: /Piece 1/ })
      await userEvent.click(one)
      await userEvent.click(one)
      expect(one).not.toBeChecked()
      await waitFor(() => expect(pending).toHaveLength(1))
      await act(async () => pending[0].resolve(json({}, 500)))
      await waitFor(() => expect(pending).toHaveLength(2))
      await act(async () => pending[1].resolve(json({}, 500)))
      expect(one).not.toBeChecked()
      expect(screen.getByText('0 of 3 checked')).toBeInTheDocument()
    })

    it('a plan waits for the tick in flight, and its trip wins', async () => {
      const pending = []
      const calls = stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: () =>
          new Promise((resolve) => pending.push(resolve)),
        [`POST /trips/${ID}/plan`]: () => json(trip({ name: 'Replanned' })),
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('checkbox', { name: /Piece 1/ }),
      )
      await waitFor(() => expect(pending).toHaveLength(1))
      await userEvent.click(
        screen.getByRole('button', { name: copy.replanAction }),
      )
      // Overlap: the plan is not sent while the tick has no answer.
      await act(async () => {})
      expect(calls.filter((c) => c.url.includes('/plan'))).toHaveLength(0)
      await act(async () => pending[0](json(trip({ checked_count: 1 }))))
      await waitFor(() =>
        expect(calls.filter((c) => c.url.includes('/plan'))).toHaveLength(1),
      )
      expect(
        await screen.findByRole('heading', { name: 'Replanned' }),
      ).toBeInTheDocument()
    })

    it('a plan answered before a later tick fails still shows', async () => {
      let resolvePlan
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`POST /trips/${ID}/plan`]: () =>
          new Promise((resolve) => {
            resolvePlan = resolve
          }),
        [`PUT /trips/${ID}/checked`]: () => json({}, 500),
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('button', { name: copy.replanAction }),
      )
      await waitFor(() => expect(resolvePlan).toBeDefined())
      await userEvent.click(screen.getByRole('checkbox', { name: /Piece 1/ }))
      await act(async () => resolvePlan(json(trip({ name: 'Replanned' }))))
      expect(await screen.findByText(copy.tickFailed)).toBeInTheDocument()
      expect(
        screen.getByRole('heading', { level: 1, name: 'Replanned' }),
      ).toBeInTheDocument()
    })

    it('a swap waits for the tick in flight, and its trip wins', async () => {
      const pending = []
      const swapped = trip({ name: 'Swapped' })
      const calls = stub({
        [`GET /trips/${ID}/pool`]: () =>
          json([
            {
              id: 'p1',
              name: 'Pool one',
              image: null,
              primary_hex: null,
              available: true,
            },
          ]),
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/swaps`]: () => json(swapped),
        [`PUT /trips/${ID}/checked`]: () =>
          new Promise((resolve) => pending.push(resolve)),
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('checkbox', { name: /Piece 1/ }),
      )
      await waitFor(() => expect(pending).toHaveLength(1))
      await userEvent.click(screen.getByRole('tab', { name: copy.daysTab }))
      const first = within(screen.getAllByRole('listitem', { name: /Mar/ })[0])
      await userEvent.click(
        first.getByRole('button', { name: copy.swapSlot('Top', 'Mon, Mar 1') }),
      )
      const dialog = await screen.findByRole('dialog')
      await userEvent.click(
        await within(dialog).findByRole('button', { name: /Pool one/ }),
      )
      await act(async () => {})
      expect(calls.filter((c) => c.url.includes('/swaps'))).toHaveLength(0)
      await act(async () => pending[0](json(trip({ checked_count: 1 }))))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(calls.filter((c) => c.url.includes('/swaps'))).toHaveLength(1)
      expect(
        screen.getByRole('heading', { name: 'Swapped' }),
      ).toBeInTheDocument()
    })

    it('a 401 on a tick ends the page', async () => {
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: () => json({}, 401),
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('checkbox', { name: /Piece 1/ }),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(/session/i)
      expect(screen.queryByRole('checkbox')).toBeNull()
    })

    it('with overlapping ticks the last response carries both', async () => {
      const pending = []
      stub({
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: (call) =>
          new Promise((resolve) => pending.push({ call, resolve })),
      })
      renderAt()
      const one = await screen.findByRole('checkbox', { name: /Piece 1/ })
      const two = screen.getByRole('checkbox', { name: /Piece 2/ })
      await userEvent.click(one)
      await userEvent.click(two)
      await waitFor(() => expect(pending).toHaveLength(1))
      await act(async () =>
        pending[0].resolve(
          json(
            trip({
              checked_count: 1,
              packing: [
                { slot: 'top', items: [piece(1, { checked: true }), piece(2)] },
                { slot: 'shoes', items: [piece(3)] },
              ],
            }),
          ),
        ),
      )
      // The older response is not applied over the newer tick.
      expect(two).toBeChecked()
      await waitFor(() => expect(pending).toHaveLength(2))
      await act(async () =>
        pending[1].resolve(
          json(
            trip({
              checked_count: 2,
              packing: [
                {
                  slot: 'top',
                  items: [
                    piece(1, { checked: true }),
                    piece(2, { checked: true }),
                  ],
                },
                { slot: 'shoes', items: [piece(3)] },
              ],
            }),
          ),
        ),
      )
      expect(screen.getByText('2 of 3 checked')).toBeInTheDocument()
      expect(two).toBeChecked()
    })
  })

  it('keeps the progress bar valid for an empty packing list', async () => {
    stub({
      [`GET /trips/${ID}`]: () =>
        json(trip({ packed_count: 0, checked_count: 0, packing: [] })),
    })
    renderAt()
    const bar = await screen.findByRole('progressbar')
    expect(Number(bar.getAttribute('max'))).toBeGreaterThanOrEqual(1)
  })

  describe('unavailable pieces', () => {
    const gone = (extra) =>
      trip({
        packed_count: 2,
        packing: [
          {
            slot: 'top',
            items: [
              piece(1),
              piece(9, {
                name: null,
                available: false,
                status: 'listed',
                ...extra,
              }),
            ],
          },
        ],
      })

    it('an unticked unavailable piece has a neutral name and no checkbox', async () => {
      stub({ [`GET /trips/${ID}`]: () => json(gone()) })
      renderAt()
      await screen.findByRole('checkbox', { name: /Piece 1/ })
      expect(screen.getAllByRole('checkbox')).toHaveLength(1)
      expect(screen.getByText(copy.aPiece)).toBeInTheDocument()
      expect(
        screen.getByText(copy.notInClosetStatus('Listed for sale')),
      ).toBeInTheDocument()
    })

    it('says only "not in the closet" when the status is unknown', async () => {
      stub({ [`GET /trips/${ID}`]: () => json(gone({ status: null })) })
      renderAt()
      expect(await screen.findByText(copy.notInCloset)).toBeInTheDocument()
    })

    it('a ticked unavailable piece keeps an untick control', async () => {
      const calls = stub({
        [`GET /trips/${ID}`]: () =>
          json({ ...gone({ checked: true }), checked_count: 1 }),
        [`PUT /trips/${ID}/checked`]: () => json(gone()),
      })
      renderAt()
      const box = await screen.findByRole('checkbox', {
        name: copy.untick(copy.aPiece),
      })
      expect(box).toBeChecked()
      await userEvent.click(box)
      await waitFor(() =>
        expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
          garment_id: 'g9',
          checked: false,
        }),
      )
    })
  })

  describe('days', () => {
    async function openDays() {
      renderAt()
      await userEvent.click(
        await screen.findByRole('tab', { name: copy.daysTab }),
      )
    }

    it('draws outfit slots and gaps, and omits a slot the day lacks', async () => {
      stub({ [`GET /trips/${ID}`]: () => json(trip()) })
      await openDays()
      const days = screen.getAllByRole('listitem', { name: /Mar/ })
      const first = within(days[0])
      expect(first.getByText('Piece 1')).toBeInTheDocument()
      expect(first.getByText(copy.gap('bottom'))).toBeInTheDocument()
      expect(first.getByText(copy.swapped)).toBeInTheDocument()
      expect(first.getByText(/Few tops fit/)).toBeInTheDocument()
      // The second day has a top only: no shoes, no bottom, no swap for them.
      const second = within(days[1])
      expect(second.getAllByRole('button', { name: /Swap/ })).toHaveLength(1)
      expect(second.queryByText(/Shoes/)).toBeNull()
      expect(second.queryByText(copy.gap('bottom'))).toBeNull()
    })

    it('a gap slot has a Swap button', async () => {
      stub({ [`GET /trips/${ID}`]: () => json(trip()) })
      await openDays()
      const first = within(screen.getAllByRole('listitem', { name: /Mar/ })[0])
      expect(first.getAllByRole('button', { name: /Swap/ })).toHaveLength(3)
    })

    it('an unavailable outfit piece with no name reads neutrally', async () => {
      const t = trip()
      t.day_plans[1].outfit[0] = {
        ...t.day_plans[1].outfit[0],
        name: null,
        available: false,
      }
      stub({ [`GET /trips/${ID}`]: () => json(t) })
      await openDays()
      const second = within(screen.getAllByRole('listitem', { name: /Mar/ })[1])
      expect(second.getByText(copy.aPiece)).toBeInTheDocument()
      expect(second.getByText(copy.notInCloset)).toBeInTheDocument()
    })
  })

  describe('warnings', () => {
    async function openDays() {
      renderAt()
      await userEvent.click(
        await screen.findByRole('tab', { name: copy.daysTab }),
      )
    }

    /** Snow and rain on day one, cold shoes both days, cold outer on day two. */
    function coldTrip() {
      const t = trip()
      const [one, two] = t.day_plans
      t.day_plans = [
        { ...one, wet: true, snow: true, cold: ['shoes'] },
        { ...two, wet: false, snow: false, cold: ['outer', 'shoes'] },
      ]
      for (const plan of t.day_plans)
        plan.outfit.push({
          slot: 'outer',
          id: 'g4',
          name: 'Piece 4',
          image: null,
          primary_hex: null,
          available: true,
          swapped: false,
        })
      t.day_plans[1].outfit.push(one.outfit[1])
      t.packing[0].items[0] = piece(1, { needs_washing: true })
      return t
    }
    const cards = () => screen.getAllByRole('listitem', { name: /Mar/ })

    it('says rain, snow and what is not warm enough on the day', async () => {
      stub({ [`GET /trips/${ID}`]: () => json(coldTrip()) })
      await openDays()
      const [first, second] = cards().map((card) => within(card))
      expect(first.getByText(copy.rain)).toBeInTheDocument()
      expect(first.getByText(copy.snow)).toBeInTheDocument()
      expect(second.queryByText(copy.rain)).toBeNull()
      expect(second.queryByText(copy.snow)).toBeNull()
      expect(first.getAllByText(copy.notWarm)).toHaveLength(1)
      expect(second.getAllByText(copy.notWarm)).toHaveLength(2)
      expect(
        first.getByText('The shoes are not warm enough for 50 to 60 F.'),
      ).toBeInTheDocument()
      expect(
        second.getByText(
          'The outer layer and shoes are not warm enough for 40 to 55 F.',
        ),
      ).toBeInTheDocument()
    })

    it('tops the packing list with the days per cold slot and marks the wash', async () => {
      stub({ [`GET /trips/${ID}`]: () => json(coldTrip()) })
      renderAt()
      expect(
        await screen.findByText('The outer layer is not warm enough on Mar 2.'),
      ).toBeInTheDocument()
      expect(
        screen.getByText('The shoes are not warm enough on Mar 1, Mar 2.'),
      ).toBeInTheDocument()
      const marks = screen.getAllByText(copy.needsWashing)
      expect(marks).toHaveLength(1)
      expect(marks[0].closest('label')).toHaveTextContent('Piece 1')
      expect(screen.getByRole('checkbox', { name: /Piece 1/ })).toBeEnabled()
    })

    it('shows none of it for a reply without the new fields', async () => {
      stub({ [`GET /trips/${ID}`]: () => json(trip()) })
      renderAt()
      await screen.findByRole('checkbox', { name: /Piece 1/ })
      expect(screen.queryByText(/not warm enough/i)).toBeNull()
      expect(screen.queryByText(copy.needsWashing)).toBeNull()
      await userEvent.click(screen.getByRole('tab', { name: copy.daysTab }))
      expect(screen.queryByText(/not warm enough/i)).toBeNull()
      expect(screen.queryByText(copy.rain)).toBeNull()
      expect(screen.queryByText(copy.snow)).toBeNull()
    })
  })

  describe('swap sheet', () => {
    const POOL = [
      {
        id: 'p1',
        name: 'Pool one',
        image: null,
        primary_hex: null,
        available: true,
      },
      {
        id: 'p2',
        name: 'Pool two',
        image: null,
        primary_hex: null,
        available: true,
      },
    ]

    async function openSwap(handlers = {}) {
      const calls = stub({
        [`GET /trips/${ID}/pool`]: () => json(POOL),
        [`GET /trips/${ID}`]: () => json(trip()),
        ...handlers,
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('tab', { name: copy.daysTab }),
      )
      const first = within(screen.getAllByRole('listitem', { name: /Mar/ })[0])
      await userEvent.click(
        first.getByRole('button', { name: copy.swapSlot('Top', 'Mon, Mar 1') }),
      )
      return calls
    }

    it('loads the day and slot pool and picks a piece', async () => {
      const swapped = trip()
      swapped.day_plans[0].outfit[0] = {
        ...swapped.day_plans[0].outfit[0],
        id: 'p1',
        name: 'Pool one',
        swapped: true,
      }
      const calls = await openSwap({
        [`PUT /trips/${ID}/swaps`]: () => json(swapped),
      })
      const dialog = await screen.findByRole('dialog')
      expect(
        calls.some((c) => c.url.includes('pool?day=2027-03-01&slot=top')),
      ).toBe(true)
      await userEvent.click(
        await within(dialog).findByRole('button', { name: /Pool one/ }),
      )
      await waitFor(() =>
        expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
          day: '2027-03-01',
          slot: 'top',
          garment_id: 'p1',
        }),
      )
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(screen.getByText('Pool one')).toBeInTheDocument()
    })

    it('clears a swap with a null garment', async () => {
      const calls = await openSwap({
        [`PUT /trips/${ID}/swaps`]: () => json(trip()),
      })
      // The shoes slot is swapped; open its sheet instead.
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: copy.sheet.close,
        }),
      )
      const first = within(screen.getAllByRole('listitem', { name: /Mar/ })[0])
      await userEvent.click(
        first.getByRole('button', {
          name: copy.swapSlot('Shoes', 'Mon, Mar 1'),
        }),
      )
      const dialog = await screen.findByRole('dialog')
      await userEvent.click(
        await within(dialog).findByRole('button', {
          name: copy.sheet.useDefault,
        }),
      )
      await waitFor(() =>
        expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
          day: '2027-03-01',
          slot: 'shoes',
          garment_id: null,
        }),
      )
    })

    it('does not let an unavailable pool piece be chosen', async () => {
      await openSwap({
        [`GET /trips/${ID}/pool`]: () =>
          json([{ ...POOL[0], available: false }, POOL[1]]),
      })
      const dialog = await screen.findByRole('dialog')
      expect(
        await within(dialog).findByRole('button', { name: /Pool one/ }),
      ).toBeDisabled()
      expect(
        within(dialog).getByRole('button', { name: /Pool two/ }),
      ).toBeEnabled()
    })

    it('shows a read failure', async () => {
      await openSwap({ [`GET /trips/${ID}/pool`]: () => json({}, 500) })
      expect(
        await within(await screen.findByRole('dialog')).findByText(
          copy.sheet.loadFailed,
        ),
      ).toBeInTheDocument()
    })

    it('keeps the sheet open and says so when the pick is refused', async () => {
      await openSwap({ [`PUT /trips/${ID}/swaps`]: () => json({}, 422) })
      const dialog = await screen.findByRole('dialog')
      await userEvent.click(
        await within(dialog).findByRole('button', { name: /Pool one/ }),
      )
      expect(
        await within(dialog).findByText(copy.swapFailed),
      ).toBeInTheDocument()
    })
  })

  describe('swap sheet edge cases', () => {
    const POOL1 = [
      {
        id: 'p1',
        name: 'Pool one',
        image: null,
        primary_hex: null,
        available: true,
      },
    ]
    async function open(handlers, { wait = true } = {}) {
      stub({
        [`GET /trips/${ID}/pool`]: () => json(POOL1),
        [`GET /trips/${ID}`]: () => json(trip()),
        ...handlers,
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('tab', { name: copy.daysTab }),
      )
      const first = within(screen.getAllByRole('listitem', { name: /Mar/ })[0])
      await userEvent.click(
        first.getByRole('button', { name: copy.swapSlot('Top', 'Mon, Mar 1') }),
      )
      return wait ? screen.findByRole('dialog') : null
    }

    it('announces the loading line as a status', async () => {
      const dialog = await open({
        [`GET /trips/${ID}/pool`]: () => new Promise(() => {}),
      })
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        copy.sheet.loading,
      )
    })

    it('ends the page when the pool read is refused with 401', async () => {
      await open(
        { [`GET /trips/${ID}/pool`]: () => json({}, 401) },
        { wait: false },
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(/session/i)
    })

    it('reads the pool once while the page re-renders under the sheet', async () => {
      const pending = []
      const calls = stub({
        [`GET /trips/${ID}/pool`]: () => json(POOL1),
        [`GET /trips/${ID}`]: () => json(trip()),
        [`PUT /trips/${ID}/checked`]: () =>
          new Promise((resolve) => pending.push(resolve)),
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('checkbox', { name: /Piece 1/ }),
      )
      await waitFor(() => expect(pending).toHaveLength(1))
      await userEvent.click(screen.getByRole('tab', { name: copy.daysTab }))
      const first = within(screen.getAllByRole('listitem', { name: /Mar/ })[0])
      await userEvent.click(
        first.getByRole('button', { name: copy.swapSlot('Top', 'Mon, Mar 1') }),
      )
      const dialog = await screen.findByRole('dialog')
      await within(dialog).findByRole('button', { name: /Pool one/ })
      // The tick answers: the page renders again with the sheet still open.
      await act(async () => pending[0](json(trip({ checked_count: 1 }))))
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(calls.filter((c) => c.url.includes('/pool')).length).toBe(1)
    })

    it('shows the server detail when a pick is refused', async () => {
      const dialog = await open({
        [`PUT /trips/${ID}/swaps`]: () =>
          json({ detail: 'That piece is taken.' }, 422),
      })
      await userEvent.click(
        await within(dialog).findByRole('button', { name: /Pool one/ }),
      )
      expect(
        await within(dialog).findByText('That piece is taken.'),
      ).toBeInTheDocument()
    })

    it('cannot be closed while a pick is saving', async () => {
      const pending = []
      const dialog = await open({
        [`PUT /trips/${ID}/swaps`]: () =>
          new Promise((resolve) => pending.push(resolve)),
      })
      await userEvent.click(
        await within(dialog).findByRole('button', { name: /Pool one/ }),
      )
      const close = within(dialog).getByRole('button', {
        name: copy.sheet.close,
      })
      expect(close).toBeDisabled()
      await userEvent.keyboard('{Escape}')
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      await act(async () => pending[0](json(trip())))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    })
  })

  describe('states', () => {
    it('404 shows No such trip', async () => {
      stub({ [`GET /trips/${ID}`]: () => json({ detail: 'x' }, 404) })
      renderAt()
      expect(await screen.findByText(copy.noSuchTrip)).toBeInTheDocument()
    })

    it('a malformed id shows No such trip without a request', async () => {
      const calls = stub({})
      renderAt('/admin/closet/trips/not-a-uuid')
      expect(await screen.findByText(copy.noSuchTrip)).toBeInTheDocument()
      expect(calls).toHaveLength(0)
    })

    it('401 ends the page', async () => {
      stub({ [`GET /trips/${ID}`]: () => json({}, 401) })
      renderAt()
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /sign|session/i,
      )
      expect(screen.queryByRole('button', { name: /try again/i })).toBeNull()
    })

    it('a failed read can retry', async () => {
      let n = 0
      stub({
        [`GET /trips/${ID}`]: () => (n++ === 0 ? json({}, 500) : json(trip())),
      })
      renderAt()
      await userEvent.click(
        await screen.findByRole('button', { name: /try again/i }),
      )
      expect(
        await screen.findByRole('tab', { name: copy.packingTab }),
      ).toBeInTheDocument()
    })
  })
})
