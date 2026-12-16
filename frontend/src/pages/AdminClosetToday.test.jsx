import { LITERAL_FUNNEL } from '../testing/funnelFixture.js'
import '@testing-library/jest-dom'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminClosetToday from './AdminClosetToday.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { READ, URL0 } from '../testing/fitCheckFixture.js'

function tile(slot, id, name, extra = {}) {
  return {
    slot,
    id,
    name,
    primary_hex: '#334455',
    secondary_hex: null,
    image: null,
    qualifier: 'worn 2× this month',
    transient: false,
    ...extra,
  }
}

const LEAD = {
  garments: [
    tile('top', 't1', 'navy oxford'),
    tile('bottom', 'b1', 'grey chinos'),
    tile('shoes', 's1', 'white sneakers'),
  ],
  reason: 'Navy and grey keep it calm.',
  ranked_by: 'model',
}
const ALT_A = {
  garments: [
    tile('top', 't2', 'grey tee'),
    tile('bottom', 'b2', 'jeans'),
    tile('shoes', 's1', 'white sneakers'),
  ],
  reason: 'Easy for a mild day.',
  ranked_by: 'model',
}
const ALT_B = {
  garments: [
    tile('top', 't3', 'white tee'),
    tile('bottom', 'b2', 'jeans'),
    tile('shoes', 's2', 'loafers'),
  ],
  reason: 'Template pick.',
  ranked_by: 'template',
}

function plan(extra = {}) {
  return {
    day: '2026-11-09',
    occasion: 'office',
    bike: false,
    planned_at: '2026-11-09T06:30:00Z', // the night before in Denver
    ranked_by: 'model',
    model_note: null,
    weather: {
      low: 34,
      high: 58,
      swing: 24,
      wet: false,
      snow: false,
      forecast: true,
      sentence: 'Cold morning, mild afternoon.',
      hours: [
        { label: '7a', temp: 34 },
        { label: '12p', temp: 52 },
      ],
    },
    lead: LEAD,
    alternatives: [ALT_A, ALT_B],
    footnote: { active: 40, fit: 22, skipped_recent: 3 },
    lock: null,
    ...extra,
  }
}

function answer(extra = {}, planExtra = {}) {
  return {
    queue_state: 'none',
    queue_note: null,
    plan: plan(planExtra),
    planned_just_now: false,
    worn: null,
    defaults: { occasion: 'office', bike: false },
    occasions: ['office', 'wfh', 'date', 'weekend', 'travel', 'event'],
    ...extra,
  }
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

/** `POST /api/closet/wore` as the route answers: the outfit it recorded. */
const recordWore = (call) =>
  json(
    {
      worn: {
        id: 9,
        source: call.body.source,
        garments: call.body.garments,
      },
    },
    201,
  )

/** Today's record of the stored lead, as `worn` on the route's answer. */
const WORN_LEAD = {
  id: 3,
  source: 'planned',
  garments: LEAD.garments.map((g) => ({ slot: g.slot, id: g.id })),
}

/**
 * Stubs fetch with `routes`: "METHOD /path" → a function of the call (or
 * a body). Every call is recorded with its parsed JSON body.
 */
function stub(routes) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      const path = new URL(String(url), 'http://x').pathname
      const body =
        typeof options.body === 'string'
          ? JSON.parse(options.body)
          : options.body
      const call = { method, url: String(url), path, body }
      calls.push(call)
      const route = routes[`${method} ${path}`]
      if (!route) return json({ detail: 'not stubbed' }, 404)
      const result = await (typeof route === 'function' ? route(call) : route)
      return result?.ok === undefined ? json(result) : result
    }),
  )
  return calls
}

/** The query keys an `invalidateQueries` spy was called with. */
const invalidatedKeys = (spy) =>
  spy.mock.calls.map(([filters]) => filters.queryKey[0])

function renderPage() {
  return renderWithAdminClient(
    <MemoryRouter>
      <AdminClosetToday />
    </MemoryRouter>,
  )
}

const card = () =>
  screen.getByRole('region', { name: adminCopy.closetToday.wearThis })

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
  localStorage.clear()
})

describe('AdminClosetToday', () => {
  it('says which rules were loosened for a short slot, in order', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        {
          relaxed: {
            shoes: ['untagged'],
            top: ['season', 'formality', 'untagged'],
            bottom: ['season'],
            mid: ['season', 'formality'],
          },
        },
      ),
    })
    renderPage()
    expect(
      await screen.findByText(
        'Few tops fit, so shorts and linen were allowed, formality was widened and pieces missing details were used.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Few shoes fit, so pieces missing details were used.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Few bottoms fit, so shorts and linen were allowed.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Few mid layers fit, so shorts and linen were allowed and formality was widened.',
      ),
    ).toBeInTheDocument()
  })

  it('says the plan was ranked from photos, and counts the ones missing', async () => {
    stub({
      'GET /api/closet/today': answer({}, { photos: { sent: 14, without: 2 } }),
    })
    renderPage()
    expect(
      await screen.findByText('Ranked from photos: 14 pieces, 2 without one.'),
    ).toBeInTheDocument()
  })

  it('shows no photos line for a text plan or an old plan', async () => {
    stub({ 'GET /api/closet/today': answer({}, { photos: null }) })
    renderPage()
    await screen.findByText('navy oxford')
    expect(screen.queryByText(/Ranked from photos/)).toBeNull()
  })

  it('shows no relaxed line for an old plan without the key', async () => {
    stub({ 'GET /api/closet/today': answer() })
    renderPage()
    await screen.findByText('navy oxford')
    expect(screen.queryByText(/Few .* fit/)).toBeNull()
    expect(screen.queryByText(/share/)).toBeNull()
    expect(screen.queryByText(/^(Only|No) .* fits? today/)).toBeNull()
  })

  it('hides the funnel for an old body and shows it, shut, for a new one', async () => {
    stub({ 'GET /api/closet/today': answer() })
    const old = renderPage()
    await screen.findByText('navy oxford')
    expect(screen.queryByText('How the pieces were picked')).toBeNull()
    old.unmount()
    stub({
      'GET /api/closet/today': answer({}, { funnel: LITERAL_FUNNEL }),
    })
    renderPage()
    const toggle = await screen.findByRole('button', {
      name: /How the pieces were picked/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows one line about tops for a one-top pool', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        { shared_top: true, short: { top: 1, outer: 2 } },
      ),
    })
    renderPage()
    await screen.findByText('Only 1 top fits today, so the outfits share it.')
    expect(screen.getAllByText(/tops?\b.*fit/)).toHaveLength(1)
    expect(screen.queryByText(/outer/i, { selector: 'p' })).toBeNull()
  })

  it('says how many bottoms and shoes fit when short, but not outer', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        { short: { bottom: 2, shoes: 1, outer: 2, mid: 1, accessory: 0 } },
      ),
    })
    renderPage()
    expect(
      await screen.findByText('Only 2 bottoms fit today.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Only 1 pair of shoes fits today.'),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/outer|mid|accessor/i, { selector: 'p' }),
    ).toBeNull()
  })

  it('says a core slot has none', async () => {
    stub({ 'GET /api/closet/today': answer({}, { short: { top: 0 } }) })
    renderPage()
    expect(await screen.findByText('No tops fit today.')).toBeInTheDocument()
  })

  it('says when the outfits share one top', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        { shared_top: true, short: { top: 2 } },
      ),
    })
    renderPage()
    expect(
      await screen.findByText(
        'Only 2 tops fit today, so the outfits share one.',
      ),
    ).toBeInTheDocument()
  })

  it('says the outfits share a top without a count when no top is short', async () => {
    stub({ 'GET /api/closet/today': answer({}, { shared_top: true }) })
    renderPage()
    expect(
      await screen.findByText('The outfits share a top today.'),
    ).toBeInTheDocument()
  })

  it('names coats and mid layers naturally in the relaxed line', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        {
          relaxed: {
            outer: ['untagged'],
            mid: ['formality'],
            accessory: ['season'],
          },
        },
      ),
    })
    renderPage()
    expect(
      await screen.findByText(
        'Few coats fit, so pieces missing details were used.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Few mid layers fit, so formality was widened.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Few accessories fit, so shorts and linen were allowed.',
      ),
    ).toBeInTheDocument()
  })

  it('says it in the singular for a single top', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        { shared_top: true, short: { top: 1 } },
      ),
    })
    renderPage()
    expect(
      await screen.findByText(
        'Only 1 top fits today, so the outfits share it.',
      ),
    ).toBeInTheDocument()
  })

  it('shows the weather, the lead, two alternatives and the footnote', async () => {
    stub({ 'GET /api/closet/today': answer() })
    renderPage()
    expect(await screen.findByText('navy oxford')).toBeInTheDocument()
    expect(
      screen.getByText('Monday, Nov 9 · planned last night'),
    ).toBeInTheDocument()
    const weather = screen.getByRole('region', {
      name: adminCopy.closetToday.weather,
    })
    expect(weather).toHaveTextContent('34°')
    expect(weather).toHaveTextContent('58°')
    expect(weather).toHaveTextContent('Cold morning, mild afternoon.')
    expect(within(card()).getByText('Navy and grey keep it calm.'))
    const alts = screen.getByRole('list', {
      name: adminCopy.closetToday.alternatives,
    })
    expect(within(alts).getAllByRole('listitem')).toHaveLength(2)
    expect(within(alts).getByText('grey tee · jeans · white sneakers'))
    expect(
      screen.getByText(
        '40 active · 22 in play · 3 skipped as worn this week · planned last night',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Office' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('says "picked without the model" for a template outfit', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        {
          ranked_by: 'template',
          model_note: "Gemini's daily quota is used up",
          lead: { ...LEAD, ranked_by: 'template', reason: '' },
        },
      ),
    })
    renderPage()
    await screen.findByText('navy oxford')
    expect(
      within(card()).getByText('picked without the model'),
    ).toBeInTheDocument()
    const alts = screen.getByRole('list', {
      name: adminCopy.closetToday.alternatives,
    })
    expect(
      within(alts).getByText('Template pick. Picked without the model.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText("Model: Gemini's daily quota is used up"),
    ).toBeInTheDocument()
  })

  it('reads the chip’s stored plan when an occasion or Bike is pressed', async () => {
    const calls = stub({
      'GET /api/closet/today': (call) =>
        call.url.includes('occasion=date')
          ? answer({}, { occasion: 'date', bike: call.url.endsWith('true') })
          : answer(),
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(screen.getByRole('button', { name: 'Date' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Date' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    )
    expect(calls.at(-1).url).toMatch(/occasion=date&bike=false$/)
    await userEvent.click(screen.getByRole('button', { name: 'Bike' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Bike' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    )
    // The pressed occasion stays when Bike is pressed.
    expect(calls.at(-1).url).toMatch(/occasion=date&bike=true$/)
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it.each(['waiting', 'running'])(
    'keeps the picks and says a %s plan tries again tonight',
    async (queue_state) => {
      stub({ 'GET /api/closet/today': answer({ queue_state }) })
      renderPage()
      await screen.findByText('navy oxford')
      expect(
        screen.getByText('Waiting for the model. It tries again tonight.'),
      ).toBeInTheDocument()
    },
  )

  it('says a failed plan could not be ranked after three tries', async () => {
    stub({
      'GET /api/closet/today': answer({
        queue_state: 'failed',
        queue_note: 'The model’s answer couldn’t be read (ValueError)',
      }),
    })
    renderPage()
    await screen.findByText('navy oxford')
    expect(
      screen.getByText(
        'The model could not rank this after three tries: The model’s answer couldn’t be read (ValueError)',
      ),
    ).toBeInTheDocument()
  })

  it('says a failed plan with no note without a cause', async () => {
    stub({ 'GET /api/closet/today': answer({ queue_state: 'failed' }) })
    renderPage()
    await screen.findByText('navy oxford')
    expect(
      screen.getByText('The model could not rank this after three tries.'),
    ).toBeInTheDocument()
  })

  describe('Try now', () => {
    const RUN = 'POST /api/closet/plans/queue/run'
    const RAN = { ranked: 1, struck: 0, failed: 0, waiting: 0 }

    function reads(...answers) {
      let n = 0
      return () => answers[Math.min(n++, answers.length - 1)]
    }

    it('shows on a waiting plan only, a 44px phone target', async () => {
      stub({ 'GET /api/closet/today': answer({ queue_state: 'waiting' }) })
      renderPage()
      await screen.findByText('navy oxford')
      const button = screen.getByRole('button', { name: 'Try now' })
      expect(button.className).toContain('tap-phone')
    })

    it.each(['none', 'running', 'failed'])(
      'is absent for a %s plan',
      async (queue_state) => {
        stub({ 'GET /api/closet/today': answer({ queue_state }) })
        renderPage()
        await screen.findByText('navy oxford')
        expect(screen.queryByRole('button', { name: 'Try now' })).toBeNull()
      },
    )

    it('runs the queue, reads the plan again and says it was ranked', async () => {
      const calls = stub({
        'GET /api/closet/today': reads(
          answer({ queue_state: 'waiting' }),
          answer({ queue_state: 'none' }),
        ),
        [RUN]: RAN,
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(screen.getByRole('button', { name: 'Try now' }))
      expect(
        await screen.findByText('Ranked by the model.'),
      ).toBeInTheDocument()
      expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
        'GET /api/closet/today',
        RUN,
        'GET /api/closet/today',
      ])
      expect(screen.queryByRole('button', { name: 'Try now' })).toBeNull()
    })

    it('names the later days the follow-on check moved', async () => {
      stub({
        'GET /api/closet/today': reads(
          answer({ queue_state: 'waiting' }),
          answer({ queue_state: 'none' }),
        ),
        [RUN]: { ...RAN, moved: ['2026-11-12', '2026-11-13'] },
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(screen.getByRole('button', { name: 'Try now' }))
      expect(
        await screen.findByText(
          /^Ranked by the model\. Thursday and Friday moved too, so they do not repeat /,
        ),
      ).toBeInTheDocument()
    })

    it('says why the plan is still waiting', async () => {
      stub({
        'GET /api/closet/today': reads(
          answer({ queue_state: 'waiting' }),
          answer({
            queue_state: 'waiting',
            queue_note: "Gemini's daily quota is used up",
          }),
        ),
        [RUN]: { ...RAN, ranked: 0, waiting: 1 },
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(screen.getByRole('button', { name: 'Try now' }))
      expect(
        await screen.findByText(
          "Still waiting: Gemini's daily quota is used up",
        ),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Try now' })).toBeEnabled()
    })

    it('sends the plan in view, and says no extra line when it failed', async () => {
      const calls = stub({
        'GET /api/closet/today': reads(
          answer({ queue_state: 'waiting' }),
          answer({
            queue_state: 'failed',
            queue_note: 'The model’s answer couldn’t be read (ValueError)',
          }),
        ),
        [RUN]: { ...RAN, ranked: 0, struck: 1, failed: 1 },
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(screen.getByRole('button', { name: 'Try now' }))
      expect(
        await screen.findByText(/could not rank this after three tries/),
      ).toBeInTheDocument()
      expect(screen.queryByText(/Still waiting/)).toBeNull()
      expect(screen.queryByText('Ranked by the model.')).toBeNull()
      expect(calls.find((c) => c.method === 'POST').body).toEqual({
        day: '2026-11-09',
        occasion: 'office',
        bike: false,
      })
    })

    it('says planning is already running on a 409', async () => {
      const calls = stub({
        'GET /api/closet/today': answer({ queue_state: 'waiting' }),
        [RUN]: json({ detail: 'Planning is already running' }, 409),
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(screen.getByRole('button', { name: 'Try now' }))
      expect(
        await screen.findByText('Planning is already running.'),
      ).toBeInTheDocument()
      expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1)
    })

    it('shows a pending state and disables the button while it runs', async () => {
      let finish
      stub({
        'GET /api/closet/today': reads(
          answer({ queue_state: 'waiting' }),
          answer({ queue_state: 'none' }),
        ),
        [RUN]: () => new Promise((resolve) => (finish = () => resolve(RAN))),
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(screen.getByRole('button', { name: 'Try now' }))
      expect(screen.getByText('Asking the model…')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Try now' })).toBeDisabled()
      finish()
      expect(
        await screen.findByText('Ranked by the model.'),
      ).toBeInTheDocument()
    })
  })

  it('says nothing about the queue when the plan is not queued', async () => {
    stub({ 'GET /api/closet/today': answer() })
    renderPage()
    await screen.findByText('navy oxford')
    expect(screen.queryByText(/Waiting for the model/)).toBeNull()
    expect(screen.queryByText(/could not rank this/)).toBeNull()
  })

  it('builds around a garment, and a second press unlocks', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'POST /api/closet/plan': answer(
        { planned_just_now: true },
        { lock: 't1', alternatives: [ALT_B] },
      ),
    })
    renderPage()
    await screen.findByText('navy oxford')
    const pill = screen.getByRole('button', {
      name: 'Build around the navy oxford',
    })
    expect(pill).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(pill)
    // The name says what the pill shows: Built around once it is pressed.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Built around the navy oxford' }),
      ).toHaveAttribute('aria-pressed', 'true'),
    )
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      path: '/api/closet/plan',
      body: { occasion: 'office', bike: false, lock: 't1' },
    })
    expect(screen.getAllByText(/planned just now/)).toHaveLength(2)

    await userEvent.click(
      screen.getByRole('button', { name: 'Built around the navy oxford' }),
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Build around the navy oxford' }),
      ).toHaveAttribute('aria-pressed', 'false'),
    )
    expect(calls.at(-1)).toMatchObject({
      method: 'GET',
      path: '/api/closet/today',
    })
  })

  it('records Not this with its reason and shows the new plan', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'POST /api/closet/plan': answer(
        { planned_just_now: true },
        { lead: ALT_A, alternatives: [ALT_B] },
      ),
    })
    renderPage()
    await screen.findByText('navy oxford')
    const ask = screen.getByRole('button', {
      name: adminCopy.closetToday.notThis,
    })
    await userEvent.click(ask)
    expect(ask).toHaveAttribute('aria-expanded', 'true')
    const reasons = screen.getByRole('group', {
      name: adminCopy.closetToday.whyNotThis,
    })
    await userEvent.click(
      within(reasons).getByRole('button', { name: 'Too warm' }),
    )
    await waitFor(() =>
      expect(within(card()).getByText('grey tee')).toBeInTheDocument(),
    )
    expect(calls.at(-1).body).toEqual({
      occasion: 'office',
      bike: false,
      not_this: 'too_warm',
      declined: [
        { slot: 'top', id: 't1' },
        { slot: 'bottom', id: 'b1' },
        { slot: 'shoes', id: 's1' },
      ],
    })
  })

  it('Not this turns down the swapped outfit on screen, not the stored one', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'GET /api/closet/candidates': {
        slot: 'top',
        candidates: [tile('top', 't9', 'flannel')],
      },
      'POST /api/closet/plan': answer(
        { planned_just_now: true },
        { lead: ALT_A, alternatives: [] },
      ),
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.swapPiece }),
    )
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(
      await within(sheet).findByRole('button', { name: /flannel/ }),
    )
    await waitFor(() =>
      expect(within(card()).getByText('flannel')).toBeInTheDocument(),
    )
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.notThis }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Too warm' }))
    await waitFor(() =>
      expect(within(card()).getByText('grey tee')).toBeInTheDocument(),
    )
    expect(calls.at(-1).body.declined).toEqual([
      { slot: 'top', id: 't9' },
      { slot: 'bottom', id: 'b1' },
      { slot: 'shoes', id: 's1' },
    ])
  })

  it('Not this on a Build around plan keeps the lock', async () => {
    const calls = stub({
      'GET /api/closet/today': answer({}, { lock: 't1' }),
      'POST /api/closet/plan': answer({}, { lock: 't1', lead: LEAD }),
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.notThis }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Too formal' }))
    await waitFor(() => expect(calls.at(-1).path).toBe('/api/closet/plan'))
    expect(calls.at(-1).body).toMatchObject({
      not_this: 'too_formal',
      lock: 't1',
    })
  })

  it('keeps a locked template plan’s reason, and the swap note on it', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        {
          ranked_by: 'template',
          lock: 't1',
          lead: {
            ...LEAD,
            ranked_by: 'template',
            reason: 'You locked the navy oxford.',
          },
        },
      ),
      'GET /api/closet/candidates': {
        slot: 'top',
        candidates: [tile('top', 't9', 'flannel')],
      },
    })
    renderPage()
    await screen.findByText('navy oxford')
    expect(
      await within(card()).findByText(
        'You locked the navy oxford. Picked without the model.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.swapPiece }),
    )
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(
      await within(sheet).findByRole('button', { name: /flannel/ }),
    )
    expect(
      await within(card()).findByText(
        'You locked the navy oxford. (you swapped the top) · picked without the model',
      ),
    ).toBeInTheDocument()
  })

  it('swaps one piece on the page and wears it as swapped', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'GET /api/closet/candidates': (call) =>
        call.url.includes('slot=shoes')
          ? {
              slot: 'shoes',
              candidates: [
                tile('shoes', 's1', 'white sneakers'),
                tile('shoes', 's2', 'loafers', { qualifier: 'not worn yet' }),
              ],
            }
          : { slot: 'top', candidates: [tile('top', 't1', 'navy oxford')] },
      'POST /api/closet/wore': recordWore,
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.swapPiece }),
    )
    const sheet = await screen.findByRole('dialog')
    expect(
      await within(sheet).findByText('Nothing else fits this slot today.'),
    ).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Shoes' }))
    // The current shoes are not offered.
    const loafers = await within(sheet).findByRole('button', {
      name: /loafers/,
    })
    expect(
      within(sheet).queryByRole('button', { name: /white sneakers/ }),
    ).not.toBeInTheDocument()
    await userEvent.click(loafers)
    await waitFor(() =>
      expect(within(card()).getByText('loafers')).toBeInTheDocument(),
    )
    expect(within(card()).queryByText('white sneakers')).not.toBeInTheDocument()
    expect(
      within(card()).getByText(
        'Navy and grey keep it calm. (you swapped the shoes)',
      ),
    ).toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    )
    expect(await screen.findByText('Worn ✓')).toBeInTheDocument()
    expect(calls.at(-1).body).toEqual({
      occasion: 'office',
      bike: false,
      source: 'swapped',
      garments: [
        { slot: 'top', id: 't1' },
        { slot: 'bottom', id: 'b1' },
        { slot: 'shoes', id: 's2' },
      ],
    })
  })

  it('Wore this shows "Worn ✓ · Change", and Change offers the actions again', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'POST /api/closet/wore': recordWore,
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    )
    expect(await within(card()).findByText('Worn ✓')).toBeInTheDocument()
    expect(calls.at(-1).body.source).toBe('planned')
    expect(
      screen.queryByRole('button', { name: adminCopy.closetToday.woreThis }),
    ).not.toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.change }),
    )
    expect(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    ).toBeInTheDocument()
  })

  it('opens already worn when today was recorded', async () => {
    stub({ 'GET /api/closet/today': answer({ worn: WORN_LEAD }) })
    renderPage()
    expect(await screen.findByText('Worn ✓')).toBeInTheDocument()
  })

  it('wears an alternative instead, recorded as one', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'POST /api/closet/wore': recordWore,
    })
    renderPage()
    await screen.findByText('navy oxford')
    const alts = screen.getByRole('list', {
      name: adminCopy.closetToday.alternatives,
    })
    await userEvent.click(
      within(alts).getAllByRole('button', {
        name: adminCopy.closetToday.wearThisInstead,
      })[0],
    )
    expect(within(card()).getByText('grey tee')).toBeInTheDocument()
    // The old lead takes the alternative's place.
    expect(
      within(alts).getByText('navy oxford · grey chinos · white sneakers'),
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    )
    await screen.findByText('Worn ✓')
    expect(calls.at(-1).body).toMatchObject({
      source: 'alternative',
      garments: [
        { slot: 'top', id: 't2' },
        { slot: 'bottom', id: 'b2' },
        { slot: 'shoes', id: 's1' },
      ],
    })
  })

  it('matches a garment from the closet by building around it', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'GET /api/closet/garments': {
        garments: [
          { id: 'b2', name: 'jeans', category: 'bottom', status: 'active' },
          { id: 'x', name: 'packed coat', category: 'outer', status: 'packed' },
          { id: 'u', name: null, category: null, status: 'untagged' },
        ],
        counts: {},
      },
      'POST /api/closet/plan': answer({}, { lock: 'b2', lead: ALT_A }),
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.matchThis }),
    )
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(
      within(sheet).getByRole('button', {
        name: adminCopy.closetToday.fromCloset,
      }),
    )
    const pick = await within(sheet).findByRole('button', { name: /jeans/ })
    expect(within(sheet).queryByText('packed coat')).not.toBeInTheDocument()
    await userEvent.click(pick)
    await waitFor(() =>
      expect(within(card()).getByText('grey tee')).toBeInTheDocument(),
    )
    expect(calls.at(-1).body).toEqual({
      occasion: 'office',
      bike: false,
      lock: 'b2',
    })
  })

  it('checks a product link in the sheet, and the closet grid goes away', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'GET /api/closet/garments': {
        garments: [
          { id: 'b2', name: 'jeans', category: 'bottom', status: 'active' },
        ],
        counts: {},
      },
      'POST /api/closet/fit-check': READ,
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.matchThis }),
    )
    const sheet = await screen.findByRole('dialog')
    const closet = within(sheet).getByRole('button', {
      name: adminCopy.closetToday.fromCloset,
    })
    const link = within(sheet).getByRole('button', {
      name: adminCopy.closetToday.fromLink,
    })
    expect(link).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(closet)
    await within(sheet).findByRole('button', { name: /jeans/ })
    await userEvent.click(link)
    expect(link).toHaveAttribute('aria-pressed', 'true')
    expect(closet).toHaveAttribute('aria-pressed', 'false')
    expect(within(sheet).queryByRole('button', { name: /jeans/ })).toBeNull()
    await userEvent.type(
      within(sheet).getByLabelText(adminCopy.closetToday.linkLabel),
      URL0,
    )
    await userEvent.click(
      within(sheet).getByRole('button', { name: adminCopy.closetToday.check }),
    )
    expect(await within(sheet).findByText('Oxford shirt')).toBeInTheDocument()
    const post = calls.find((c) => c.path === '/api/closet/fit-check')
    expect(post.method).toBe('POST')
    expect(post.body).toMatchObject({ url: URL0 })
    // Back to the closet: the grid returns, the link answer is gone.
    await userEvent.click(closet)
    expect(
      await within(sheet).findByRole('button', { name: /jeans/ }),
    ).toBeInTheDocument()
    expect(within(sheet).queryByText('Oxford shirt')).toBeNull()
  })

  it('matches a photo, then saves the piece as owned and wears it', async () => {
    const shirt = tile('top', 'match', 'green shirt', {
      transient: true,
      qualifier: 'not owned',
    })
    const matched = {
      garments: [shirt, LEAD.garments[1], LEAD.garments[2]],
      reason: 'Built around the green shirt from your photo. Earthy.',
      ranked_by: 'model',
    }
    const attributes = { category: 'top', name: 'green shirt' }
    const calls = stub({
      'GET /api/closet/today': answer(),
      'POST /api/closet/match': answer(
        { planned_just_now: true },
        { lead: matched, alternatives: [], match: attributes },
      ),
      'POST /api/closet/garments/from-match': json(
        { id: 'g77', name: 'green shirt', image: null },
        201,
      ),
      'POST /api/closet/wore': recordWore,
    })
    const { client } = renderPage()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.matchThis }),
    )
    const sheet = await screen.findByRole('dialog')
    const file = new File(['x'], 'shirt.jpg', { type: 'image/jpeg' })
    // The input is visually hidden: its label carries the focus ring, as a
    // class that paints on focus-visible (the legacy .btn-file rule sits in
    // a lower layer than the button look's outline-none).
    expect(
      within(sheet).getByText(adminCopy.closetToday.fromPhoto).closest('label')
        .className,
    ).toMatch(/has-focus-visible:outline-ring/)
    await userEvent.upload(
      within(sheet).getByLabelText(adminCopy.closetToday.fromPhoto),
      file,
    )
    expect(await within(card()).findByText('green shirt')).toBeInTheDocument()
    const match = calls.find((c) => c.path === '/api/closet/match')
    expect(match.body.get('photo')).toBe(file)
    expect(match.body.get('occasion')).toBe('office')
    // A piece not owned cannot be recorded as worn.
    expect(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    ).toBeDisabled()
    expect(
      screen.queryByRole('button', { name: 'Build around the green shirt' }),
    ).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Save as owned' }))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
      ).toBeEnabled(),
    )
    const save = calls.find((c) => c.path === '/api/closet/garments/from-match')
    expect(save.body.get('photo')).toBe(file)
    expect(JSON.parse(save.body.get('attributes'))).toEqual(attributes)
    expect(within(card()).getByText('not worn yet')).toBeInTheDocument()
    // Saving the piece adds a garment: the list and the badge read again.
    expect(invalidatedKeys(spy)).toEqual([
      '/api/closet/counts',
      '/api/closet/garments',
    ])

    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    )
    await screen.findByText('Worn ✓')
    expect(invalidatedKeys(spy).slice(2)).toEqual([
      '/api/closet/counts',
      '/api/closet/garments',
    ])
    expect(calls.at(-1).body).toMatchObject({
      source: 'own',
      garments: [
        { slot: 'top', id: 'g77' },
        { slot: 'bottom', id: 'b1' },
        { slot: 'shoes', id: 's1' },
      ],
    })
  })

  it('shows the model note when there is nothing to wear', async () => {
    stub({
      'GET /api/closet/today': answer(
        {},
        { lead: null, alternatives: [], model_note: 'Nothing fits the day' },
      ),
    })
    renderPage()
    expect(await screen.findByText('Nothing fits the day')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: adminCopy.closetToday.woreThis }),
    ).not.toBeInTheDocument()
  })

  it('says the session ended on a 401', async () => {
    stub({ 'GET /api/closet/today': json({}, 401) })
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your session ended',
    )
  })

  it('says another outfit was worn when the record is not the lead', async () => {
    stub({
      'GET /api/closet/today': answer({
        worn: {
          id: 3,
          source: 'planned',
          garments: [
            { slot: 'top', id: 't2' },
            { slot: 'bottom', id: 'b2' },
            { slot: 'shoes', id: 's1' },
          ],
        },
      }),
    })
    renderPage()
    await screen.findByText('navy oxford')
    expect(
      await within(card()).findByText('Worn today: another outfit'),
    ).toBeInTheDocument()
    expect(within(card()).queryByText('Worn ✓')).not.toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.change }),
    )
    expect(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    ).toBeEnabled()
  })

  it('after Wore this, a chip with another lead says another outfit', async () => {
    let worn = null
    stub({
      'GET /api/closet/today': (call) =>
        call.url.includes('occasion=date')
          ? answer({ worn }, { occasion: 'date', lead: ALT_A })
          : answer({ worn }),
      'POST /api/closet/wore': (call) => {
        worn = { id: 9, source: 'planned', garments: call.body.garments }
        return json({ worn }, 201)
      },
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    )
    expect(await within(card()).findByText('Worn ✓')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Date' }))
    expect(
      await within(card()).findByText('Worn today: another outfit'),
    ).toBeInTheDocument()
    expect(within(card()).getByText('grey tee')).toBeInTheDocument()
  })

  it('keeps one status line and says what is running', async () => {
    let finish
    stub({
      'GET /api/closet/today': answer(),
      'POST /api/closet/wore': (call) =>
        new Promise((resolve) => {
          finish = () => resolve(recordWore(call))
        }),
    })
    renderPage()
    await screen.findByText('navy oxford')
    const status = document.querySelector('.today-status')
    expect(status).toHaveTextContent(/^$/)
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    )
    expect(status).toHaveTextContent('Recording…')
    // The chips are disabled, not silently ignored, while it runs.
    expect(screen.getByRole('button', { name: 'Date' })).toBeDisabled()
    finish()
    await within(card()).findByText('Worn ✓')
    expect(document.querySelector('.today-status')).toBe(status)
    expect(status).toHaveTextContent(/^$/)
    expect(screen.getByRole('button', { name: 'Date' })).toBeEnabled()
  })

  describe('a slow first load', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('names the wait with seconds once slow, then says it is still working', async () => {
      stub({ 'GET /api/closet/today': () => new Promise(() => {}) })
      renderPage()
      expect(
        screen.getByText(adminCopy.closetToday.loading),
      ).toBeInTheDocument()
      await act(async () => {
        vi.advanceTimersByTime(3000)
      })
      expect(
        screen.getByText(
          (_, el) =>
            el.tagName === 'P' &&
            el.textContent === 'Waking the server or planning the day · 3 s',
        ),
      ).toBeInTheDocument()
      await act(async () => {
        vi.advanceTimersByTime(16000)
      })
      expect(
        screen.getByText(
          (_, el) =>
            el.tagName === 'P' &&
            el.textContent === 'Waking the server or planning the day · 19 s',
        ),
      ).toBeInTheDocument()
      expect(screen.queryByText(/Still working/)).not.toBeInTheDocument()
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })
      expect(
        screen.getByText(
          'Still working. Planning asks the model and can take up to two minutes.',
        ),
      ).toBeInTheDocument()
    })

    it('fails with the deadline line and a Retry at 195 s, and Retry asks again', async () => {
      let asked = 0
      stub({
        'GET /api/closet/today': () => {
          asked += 1
          return new Promise(() => {})
        },
      })
      renderPage()
      await act(async () => {
        vi.advanceTimersByTime(195_000)
      })
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Planning didn’t answer in time. Try again.',
      )
      expect(asked).toBe(1)
      await act(async () => {
        screen
          .getByRole('button', { name: adminCopy.closetToday.retry })
          .click()
      })
      expect(asked).toBe(2)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('offers Retry for a first load that failed, and not for a lost session', async () => {
      let status = 500
      stub({ 'GET /api/closet/today': () => json({}, status) })
      renderPage()
      await act(async () => {})
      expect(screen.getByRole('alert')).toHaveTextContent(/didn.t load/)
      expect(
        screen.getByRole('button', { name: adminCopy.closetToday.retry }),
      ).toBeInTheDocument()
      status = 401
      await act(async () => {
        screen
          .getByRole('button', { name: adminCopy.closetToday.retry })
          .click()
      })
      expect(screen.getByRole('alert')).toHaveTextContent(/Your session ended/)
      expect(
        screen.queryByRole('button', { name: adminCopy.closetToday.retry }),
      ).not.toBeInTheDocument()
    })

    it('does not update after unmount', async () => {
      stub({ 'GET /api/closet/today': () => new Promise(() => {}) })
      const view = renderPage()
      view.unmount()
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
      await act(async () => {
        vi.advanceTimersByTime(170_000)
      })
      expect(errors).not.toHaveBeenCalled()
      errors.mockRestore()
    })
  })

  it('moves focus to the card once a From the closet plan lands', async () => {
    stub({
      'GET /api/closet/today': answer(),
      'GET /api/closet/garments': {
        garments: [
          { id: 'b2', name: 'jeans', category: 'bottom', status: 'active' },
        ],
        counts: {},
      },
      'POST /api/closet/plan': answer({}, { lock: 'b2', lead: ALT_A }),
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.matchThis }),
    )
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(
      within(sheet).getByRole('button', {
        name: adminCopy.closetToday.fromCloset,
      }),
    )
    await userEvent.click(
      await within(sheet).findByRole('button', { name: /jeans/ }),
    )
    await waitFor(() =>
      expect(within(card()).getByText('grey tee')).toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        adminCopy.closetToday.wearThis,
      ),
    )
    expect(document.activeElement).toHaveAttribute('id', 'today-wear')
  })

  it('disables Save as owned while another request runs', async () => {
    const shirt = tile('top', 'match', 'green shirt', {
      transient: true,
      qualifier: 'not owned',
    })
    stub({
      'GET /api/closet/today': answer(),
      'POST /api/closet/match': answer(
        {},
        {
          lead: { ...LEAD, garments: [shirt, ...LEAD.garments.slice(1)] },
          alternatives: [],
          match: { category: 'top' },
        },
      ),
      'POST /api/closet/plan': () => new Promise(() => {}),
    })
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.matchThis }),
    )
    const sheet = await screen.findByRole('dialog')
    await userEvent.upload(
      within(sheet).getByLabelText(adminCopy.closetToday.fromPhoto),
      new File(['x'], 'shirt.jpg', { type: 'image/jpeg' }),
    )
    const save = await screen.findByRole('button', { name: 'Save as owned' })
    expect(save).toBeEnabled()
    await userEvent.click(
      screen.getByRole('button', { name: 'Build around the grey chinos' }),
    )
    expect(screen.getByRole('button', { name: 'Save as owned' })).toBeDisabled()
  })

  it('gives alternatives with the same pieces their own keys', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      stub({
        'GET /api/closet/today': answer({}, { alternatives: [ALT_A, ALT_A] }),
      })
      renderPage()
      await screen.findByText('navy oxford')
      expect(
        errors.mock.calls.some((args) => String(args[0]).includes('same key')),
      ).toBe(false)
    } finally {
      errors.mockRestore()
    }
  })

  it('records a swapped alternative as swapped', async () => {
    const calls = stub({
      'GET /api/closet/today': answer(),
      'GET /api/closet/candidates': {
        slot: 'top',
        candidates: [tile('top', 't9', 'flannel')],
      },
      'POST /api/closet/wore': recordWore,
    })
    renderPage()
    await screen.findByText('navy oxford')
    const alts = screen.getByRole('list', {
      name: adminCopy.closetToday.alternatives,
    })
    await userEvent.click(
      within(alts).getAllByRole('button', {
        name: adminCopy.closetToday.wearThisInstead,
      })[0],
    )
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.swapPiece }),
    )
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(
      await within(sheet).findByRole('button', { name: /flannel/ }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.woreThis }),
    )
    await within(card()).findByText('Worn ✓')
    expect(calls.at(-1).body.source).toBe('swapped')
  })

  describe('the outfit rows', () => {
    const SHOW = {
      garments: [
        tile('shoes', 's1', 'white sneakers'),
        tile('accessory', 'a1', 'brown belt', {
          image: '/api/closet/a1/image',
        }),
        tile('top', 't1', 'navy oxford', { image: '/api/closet/t1/image?v=1' }),
        tile('bottom', 'b1', 'grey chinos', { primary_hex: null }),
        tile('outer', 'o1', 'wool coat'),
      ],
      reason: 'Layers.',
      ranked_by: 'model',
    }

    it('composes the pieces top to bottom with accessories after', async () => {
      stub({ 'GET /api/closet/today': answer({}, { lead: SHOW }) })
      renderPage()
      await screen.findByText('navy oxford')
      const board = within(card()).getByRole('group', {
        name: adminCopy.closetToday.outfitBoard,
      })
      const names = [...board.querySelectorAll('.outfit-row-name')].map(
        (n) => n.textContent,
      )
      expect(names).toEqual([
        'wool coat',
        'navy oxford',
        'grey chinos',
        'white sneakers',
        'brown belt',
      ])
      // The photo is the picture; a piece without one keeps its name text.
      expect(board.querySelectorAll('img')).toHaveLength(2)
      expect(within(board).getByText('grey chinos')).toBeInTheDocument()
    })

    it('draws a photoless piece in its hex, else its family token, else neutral', async () => {
      const lead = {
        garments: [
          tile('top', 't1', 'navy oxford', {
            primary_hex: null,
            primary_color: 'navy',
            color_name: 'Deep Sea',
          }),
          tile('bottom', 'b1', 'grey chinos', { primary_hex: '#445566' }),
          tile('shoes', 's1', 'mystery shoes', {
            primary_hex: null,
            primary_color: 'chartreuse',
          }),
        ],
        reason: 'Fallbacks.',
        ranked_by: 'model',
      }
      stub({ 'GET /api/closet/today': answer({}, { lead }) })
      renderPage()
      await screen.findByText('navy oxford')
      const board = within(card()).getByRole('group', {
        name: adminCopy.closetToday.outfitBoard,
      })
      const pic = (slot) =>
        board.querySelector(
          `.outfit-row[data-slot="${slot}"] .outfit-board-pic`,
        )
      expect(pic('top')).toHaveAttribute('data-family', 'navy')
      expect(pic('top')).not.toHaveAttribute('style')
      // The family's name as the caption, under the piece's own name.
      expect(within(board).getByText('Deep Sea')).toBeInTheDocument()
      expect(pic('bottom')).not.toHaveAttribute('data-family')
      expect(pic('bottom').style.backgroundColor).not.toBe('')
      // An unknown family falls back to the neutral box.
      expect(pic('shoes')).not.toHaveAttribute('data-family')
      expect(pic('shoes')).not.toHaveAttribute('style')
      expect(within(board).getByText('mystery shoes')).toBeInTheDocument()
    })

    it('reaches every piece by keyboard: Tab goes Swap, Build around', async () => {
      stub({ 'GET /api/closet/today': answer({}, { lead: SHOW }) })
      renderPage()
      await screen.findByText('navy oxford')
      const swap = within(card()).getByRole('button', {
        name: 'Swap the wool coat',
      })
      swap.focus()
      await userEvent.tab()
      expect(
        within(card()).getByRole('button', {
          name: 'Build around the wool coat',
        }),
      ).toHaveFocus()
      // The piece's four answers come next, then the next piece.
      for (const name of [
        'Not today, wool coat',
        'Needs wash, wool coat',
        'Never for Office, wool coat',
        'Too cold, wool coat',
        'Too warm, wool coat',
      ]) {
        await userEvent.tab()
        expect(within(card()).getByRole('button', { name })).toHaveFocus()
      }
      await userEvent.tab()
      expect(
        within(card()).getByRole('button', { name: 'Swap the navy oxford' }),
      ).toHaveFocus()
    })

    it("a piece's own Swap opens the sheet on that slot", async () => {
      const calls = stub({
        'GET /api/closet/today': answer(),
        'GET /api/closet/candidates': {
          slot: 'shoes',
          candidates: [tile('shoes', 's2', 'loafers')],
        },
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(
        screen.getByRole('button', { name: 'Swap the white sneakers' }),
      )
      const sheet = await screen.findByRole('dialog')
      await within(sheet).findByRole('button', { name: /loafers/ })
      expect(calls.at(-1).url).toContain('slot=shoes')
    })

    it('shows each alternative as a small decorative board', async () => {
      stub({ 'GET /api/closet/today': answer() })
      renderPage()
      await screen.findByText('navy oxford')
      const alts = screen.getByRole('list', {
        name: adminCopy.closetToday.alternatives,
      })
      const boards = alts.querySelectorAll('.outfit-board[data-size="small"]')
      expect(boards).toHaveLength(2)
      expect(boards[0]).toHaveAttribute('aria-hidden', 'true')
      expect(boards[0].querySelectorAll('.outfit-piece')).toHaveLength(3)
      expect(within(alts).queryByRole('button', { name: /^Swap/ })).toBeNull()
    })
  })
  describe('the four answers', () => {
    const ANSWERED = (extra = {}) =>
      answer(
        {},
        {
          lead: {
            ...LEAD,
            garments: [
              tile('top', 't2', 'grey tee'),
              LEAD.garments[1],
              LEAD.garments[2],
            ],
          },
          ...extra,
        },
      )

    function routes({ planAnswer = ANSWERED(), status = 201, today } = {}) {
      return {
        'GET /api/closet/today': today ?? answer(),
        'POST /api/closet/feedback': () =>
          json({ id: 'fb1', garment_id: 't1', kind: 'not_today' }, status),
        'POST /api/closet/plan': planAnswer,
        'DELETE /api/closet/feedback/fb1': () => ({
          ok: true,
          status: 204,
          json: async () => {
            throw new Error('no body')
          },
        }),
      }
    }

    const press = (name) =>
      userEvent.click(within(card()).getByRole('button', { name }))

    it.each([
      ['Not today, navy oxford', { kind: 'not_today' }, 'not today'],
      [
        'Never for Office, navy oxford',
        { kind: 'never_for_occasion', occasion: 'office' },
        'never for Office',
      ],
      ['Too cold, navy oxford', { kind: 'too_cold' }, 'too cold'],
      ['Too warm, navy oxford', { kind: 'too_warm' }, 'too warm'],
    ])(
      '%s: one press saves it, plans again, and says so',
      async (name, body, why) => {
        const calls = stub(routes())
        renderPage()
        await screen.findByText('navy oxford')
        await press(name)
        expect(
          await within(card()).findByText(
            new RegExp(`Swapped the top: you said ${why}\\.`),
          ),
        ).toBeInTheDocument()
        const posts = calls.filter((c) => c.method === 'POST')
        expect(posts.map((c) => c.path)).toEqual([
          '/api/closet/feedback',
          '/api/closet/plan',
        ])
        expect(posts[0].body).toEqual({ garment_id: 't1', ...body })
        expect(posts[1].body).toEqual({ occasion: 'office', bike: false })
        expect(within(card()).getByText('grey tee')).toBeInTheDocument()
        expect(
          within(card()).getByText('in for the navy oxford'),
        ).toBeInTheDocument()
      },
    )

    it('reads the garments again after a feedback answer and its Undo (#1081)', async () => {
      stub(routes())
      const { client } = renderPage()
      const spy = vi.spyOn(client, 'invalidateQueries')
      await screen.findByText('navy oxford')
      await press('Too cold, navy oxford')
      const undo = await within(card()).findByRole('button', { name: 'Undo' })
      expect(invalidatedKeys(spy)).toContain('/api/closet/garments')
      spy.mockClear()
      stub({ ...routes(), 'POST /api/closet/plan': answer() })
      await userEvent.click(undo)
      await within(card()).findByText(/^Undone\./)
      expect(invalidatedKeys(spy)).toContain('/api/closet/garments')
    })

    it('says the warmth hint on too cold', async () => {
      stub(routes())
      renderPage()
      await screen.findByText('navy oxford')
      await press('Too cold, navy oxford')
      expect(
        await within(card()).findByText(/checking the navy oxford's warmth/),
      ).toBeInTheDocument()
    })

    it('groups the answers per piece: the four, and Needs wash after Not today', async () => {
      stub(routes())
      renderPage()
      await screen.findByText('navy oxford')
      const group = within(card()).getByRole('group', {
        name: 'Turn down the navy oxford',
      })
      expect(
        within(group)
          .getAllByRole('button')
          .map((b) => b.dataset.answer),
      ).toEqual([
        'not_today',
        'needs_wash',
        'never_for_occasion',
        'too_cold',
        'too_warm',
      ])
    })

    it('lists a never answer in the rules panel without a reload', async () => {
      const rule = {
        id: 'fb1',
        garment_id: 't1',
        kind: 'never_for_occasion',
        occasion: 'office',
        day: null,
        created_at: '2026-11-29T12:00:00Z',
        name: 'navy oxford',
        slot: 'top',
        primary_color: 'navy',
        primary_hex: '#334455',
      }
      let rows = []
      const calls = stub({
        ...routes(),
        'GET /api/closet/feedback': () =>
          json({ day: '2026-11-09', feedback: rows }),
        'POST /api/closet/feedback': () => {
          rows = [rule]
          return json(rule, 201)
        },
      })
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(
        screen.getByRole('button', { name: /^Never rules/ }),
      )
      expect(await screen.findByText(/^No rules\./)).toBeInTheDocument()
      await press('Never for Office, navy oxford')
      await within(card()).findByText(/Swapped the top/)
      expect(
        await screen.findByRole('button', {
          name: 'Remove the rule, navy oxford never for Office',
        }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: /^Never rules/ }),
      ).toHaveTextContent('1 for Office · 1 in all')
      expect(
        calls.filter((c) => c.path === '/api/closet/feedback').length,
      ).toBeGreaterThan(2)
    })

    describe('Needs wash (#831)', () => {
      const washRoutes = (extra = {}) => ({
        ...routes(),
        'POST /api/closet/garments/t1/hamper': () =>
          json({
            id: 't1',
            in_hamper_since: '2026-12-11T15:00:00Z',
            in_hamper: true,
          }),
        'DELETE /api/closet/garments/t1/hamper': () =>
          json({ id: 't1', in_hamper_since: null, in_hamper: false }),
        ...extra,
      })

      it('puts the piece in the hamper, plans again, and says so', async () => {
        const calls = stub(washRoutes())
        renderPage()
        await screen.findByText('navy oxford')
        await press('Needs wash, navy oxford')
        expect(
          await within(card()).findByText('Swapped the top: it needs a wash.'),
        ).toBeInTheDocument()
        const writes = calls.filter((c) => c.method !== 'GET')
        expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([
          'POST /api/closet/garments/t1/hamper',
          'POST /api/closet/plan',
        ])
        // It is a hamper write, never a feedback rule.
        expect(calls.some((c) => c.path === '/api/closet/feedback')).toBe(false)
        expect(within(card()).getByText('grey tee')).toBeInTheDocument()
      })

      it('holds the page busy while it reads whether the piece is already in the hamper (#940)', async () => {
        let release
        const held = new Promise((resolve) => {
          release = resolve
        })
        const calls = stub(
          washRoutes({
            'GET /api/closet/garments/t1': async () => {
              await held
              return json({ id: 't1', in_hamper: false })
            },
          }),
        )
        renderPage()
        await screen.findByText('navy oxford')
        await press('Needs wash, navy oxford')
        // The read is in flight: every other action must already be locked.
        await waitFor(() =>
          expect(
            within(card()).getByRole('button', {
              name: 'Needs wash, navy oxford',
            }),
          ).toBeDisabled(),
        )
        const wear = within(card()).getByRole('button', {
          name: adminCopy.closetToday.woreThis,
        })
        expect(wear).toBeDisabled()
        await userEvent.click(wear)
        expect(
          calls.some(
            (c) =>
              c.method !== 'GET' && c.path !== '/api/closet/garments/t1/hamper',
          ),
        ).toBe(false)
        release()
        expect(
          await within(card()).findByText('Swapped the top: it needs a wash.'),
        ).toBeInTheDocument()
      })

      it('reads the garments and the counts again after the hamper write and its Undo (#1081)', async () => {
        stub(washRoutes())
        const { client } = renderPage()
        const spy = vi.spyOn(client, 'invalidateQueries')
        await screen.findByText('navy oxford')
        await press('Needs wash, navy oxford')
        const undo = await within(card()).findByRole('button', {
          name: 'Undo',
        })
        expect(invalidatedKeys(spy)).toEqual([
          '/api/closet/counts',
          '/api/closet/garments',
        ])
        stub({ ...washRoutes(), 'POST /api/closet/plan': answer() })
        await userEvent.click(undo)
        await within(card()).findByText('Undone. The navy oxford is back.')
        expect(invalidatedKeys(spy)).toEqual([
          '/api/closet/counts',
          '/api/closet/garments',
          '/api/closet/counts',
          '/api/closet/garments',
        ])
      })

      it('Undo takes it back out of the hamper and plans again', async () => {
        const calls = stub(washRoutes())
        renderPage()
        await screen.findByText('navy oxford')
        await press('Needs wash, navy oxford')
        const undo = await within(card()).findByRole('button', {
          name: 'Undo',
        })
        await waitFor(() => expect(undo).toHaveFocus())
        stub({ ...washRoutes(), 'POST /api/closet/plan': answer() })
        await userEvent.click(undo)
        expect(
          await within(card()).findByText('Undone. The navy oxford is back.'),
        ).toBeInTheDocument()
        const fresh = vi
          .mocked(fetch)
          .mock.calls.map(([u, o]) => [
            o?.method ?? 'GET',
            new URL(String(u), 'http://x').pathname,
          ])
        expect(fresh).toEqual([
          ['DELETE', '/api/closet/garments/t1/hamper'],
          ['POST', '/api/closet/plan'],
        ])
        expect(calls.length).toBeGreaterThan(0)
      })

      it('Undo leaves a piece that was already in the hamper there', async () => {
        const already = washRoutes({
          'GET /api/closet/garments/t1': () =>
            json({
              id: 't1',
              in_hamper_since: '2026-12-09T15:00:00Z',
              in_hamper: true,
            }),
        })
        const calls = stub(already)
        renderPage()
        await screen.findByText('navy oxford')
        await press('Needs wash, navy oxford')
        const undo = await within(card()).findByRole('button', {
          name: 'Undo',
        })
        // Already in the wash: no hamper write, so no stamp the owner never chose.
        expect(calls.some((c) => c.path.endsWith('/hamper'))).toBe(false)
        stub({ ...already, 'POST /api/closet/plan': answer() })
        await userEvent.click(undo)
        expect(
          await within(card()).findByText('Undone. The navy oxford is back.'),
        ).toBeInTheDocument()
        const sent = vi
          .mocked(fetch)
          .mock.calls.map(([, o]) => o?.method ?? 'GET')
        expect(sent).not.toContain('DELETE')
      })

      it('treats a 404 on the hamper DELETE as already gone', async () => {
        stub(washRoutes())
        renderPage()
        await screen.findByText('navy oxford')
        await press('Needs wash, navy oxford')
        const undo = await within(card()).findByRole('button', {
          name: 'Undo',
        })
        stub({
          ...washRoutes({
            'DELETE /api/closet/garments/t1/hamper': () =>
              json({ detail: 'No garment has this id.' }, 404),
          }),
          'POST /api/closet/plan': answer(),
        })
        await userEvent.click(undo)
        expect(
          await within(card()).findByText('Undone. The navy oxford is back.'),
        ).toBeInTheDocument()
        expect(screen.queryByRole('alert')).toBeNull()
      })

      it("words a 409 in the route's own words, not the catalogue lock", async () => {
        stub(
          washRoutes({
            'POST /api/closet/garments/t1/hamper': () =>
              json({ detail: 'Only a piece in the closet has laundry' }, 409),
          }),
        )
        renderPage()
        await screen.findByText('navy oxford')
        await press('Needs wash, navy oxford')
        expect(
          await screen.findByText('Only a piece in the closet has laundry'),
        ).toBeInTheDocument()
        expect(screen.queryByText(/refresh is already running/)).toBeNull()
      })
    })

    it('puts focus on Undo after a new answer, and Undo deletes and plans again', async () => {
      const calls = stub(routes())
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      const undo = await within(card()).findByRole('button', { name: 'Undo' })
      await waitFor(() => expect(undo).toHaveFocus())
      // The re-plan after Undo brings the oxford back.
      calls.length = 0
      stub({ ...routes(), 'POST /api/closet/plan': answer() })
      await userEvent.click(undo)
      expect(
        await within(card()).findByText('Undone. The navy oxford is back.'),
      ).toBeInTheDocument()
      const fresh = vi
        .mocked(fetch)
        .mock.calls.map(([u, o]) => [
          o?.method ?? 'GET',
          new URL(String(u), 'http://x').pathname,
        ])
      expect(fresh).toEqual([
        ['DELETE', '/api/closet/feedback/fb1'],
        ['POST', '/api/closet/plan'],
      ])
      expect(within(card()).queryByRole('button', { name: 'Undo' })).toBeNull()
      expect(
        within(card()).getByRole('button', { name: 'Not today, navy oxford' }),
      ).toHaveFocus()
    })

    it('gives no Undo on a 200: the row was already there', async () => {
      const calls = stub(routes({ status: 200 }))
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      expect(
        await within(card()).findByText(
          'The navy oxford was already turned down.',
        ),
      ).toBeInTheDocument()
      expect(within(card()).queryByRole('button', { name: 'Undo' })).toBeNull()
      // It still plans again.
      expect(calls.some((c) => c.path === '/api/closet/plan')).toBe(true)
    })

    it('changes nothing when the save fails', async () => {
      const calls = stub({
        ...routes(),
        'POST /api/closet/feedback': () => json({ detail: 'nope' }, 500),
      })
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(calls.some((c) => c.path === '/api/closet/plan')).toBe(false)
      expect(within(card()).getByText('navy oxford')).toBeInTheDocument()
      expect(within(card()).queryByText(/Swapped/)).toBeNull()
    })

    it('keeps Undo when the re-plan fails', async () => {
      stub({
        ...routes(),
        'POST /api/closet/plan': () => json({ detail: 'down' }, 500),
      })
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      expect(
        await within(card()).findByText(
          'Saved, but today could not be planned again.',
        ),
      ).toBeInTheDocument()
      expect(within(card()).getByRole('button', { name: 'Undo' })).toBeEnabled()
    })

    it('names the slot that emptied when no other piece fits', async () => {
      const lead = {
        ...LEAD,
        garments: [LEAD.garments[1], LEAD.garments[2]],
      }
      stub(routes({ planAnswer: answer({}, { lead }) }))
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      expect(
        await within(card()).findByText(
          'No other top fits today: you said not today.',
        ),
      ).toBeInTheDocument()
      expect(within(card()).getByRole('button', { name: 'Undo' })).toBeEnabled()
    })

    it('keeps the lock on another piece, and drops it on the locked one', async () => {
      const calls = stub(
        routes({
          today: answer({}, { lock: 'b1' }),
          planAnswer: ANSWERED({ lock: 'b1' }),
        }),
      )
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      await within(card()).findByText(/Swapped the top/)
      expect(
        calls.filter((c) => c.path === '/api/closet/plan')[0].body,
      ).toEqual({
        occasion: 'office',
        bike: false,
        lock: 'b1',
      })
      await press('Too warm, grey chinos')
      await waitFor(() =>
        expect(calls.filter((c) => c.path === '/api/closet/plan')).toHaveLength(
          2,
        ),
      )
      expect(
        calls.filter((c) => c.path === '/api/closet/plan')[1].body,
      ).toEqual({
        occasion: 'office',
        bike: false,
      })
    })

    it('clears the status when a chip changes', async () => {
      stub({
        ...routes(),
        'GET /api/closet/today': answer(),
      })
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      await within(card()).findByText(/Swapped the top/)
      await userEvent.click(screen.getByRole('button', { name: 'WFH' }))
      await waitFor(() =>
        expect(screen.queryByText(/Swapped the top/)).toBeNull(),
      )
    })

    it('hides the answers on a worn outfit, and brings them back on Change', async () => {
      stub(routes({ today: answer({ worn: WORN_LEAD }) }))
      renderPage()
      await screen.findByText('navy oxford')
      expect(screen.queryByRole('group', { name: /Turn down/ })).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Change' }))
      expect(
        screen.getByRole('group', { name: 'Turn down the navy oxford' }),
      ).toBeInTheDocument()
    })

    it('hides the answers on every row while a photographed piece is unsaved', async () => {
      const lead = {
        ...LEAD,
        garments: [
          tile('top', 'photo', 'photo shirt', { transient: true }),
          LEAD.garments[1],
          LEAD.garments[2],
        ],
      }
      stub({ 'GET /api/closet/today': answer({}, { lead }) })
      renderPage()
      await screen.findByText('photo shirt')
      for (const name of ['photo shirt', 'grey chinos', 'white sneakers'])
        expect(
          screen.queryByRole('group', { name: `Turn down the ${name}` }),
        ).toBeNull()
      expect(
        within(card()).getByText(adminCopy.closetToday.answers.photoFirst),
      ).toBeInTheDocument()
    })

    it('says what changed against the outfit on screen, not the stored plan', async () => {
      const replanned = {
        ...ALT_A,
        garments: [
          tile('top', 't4', 'cotton tee'),
          ALT_A.garments[1],
          ALT_A.garments[2],
        ],
      }
      stub(routes({ planAnswer: answer({}, { lead: replanned }) }))
      renderPage()
      await screen.findByText('navy oxford')
      const alts = screen.getByRole('list', {
        name: adminCopy.closetToday.alternatives,
      })
      await userEvent.click(
        within(alts).getAllByRole('button', {
          name: adminCopy.closetToday.wearThisInstead,
        })[0],
      )
      await press('Not today, grey tee')
      const line = await within(card()).findByText(/Swapped the top/)
      // The bottom was jeans before and after: nothing else is new.
      expect(line).not.toHaveTextContent('Also new')
    })

    it('mirrors the status in one always-mounted live region', async () => {
      stub(routes())
      renderPage()
      await screen.findByText('navy oxford')
      const live = document.querySelector('[data-answer-live]')
      expect(live).toHaveAttribute('role', 'status')
      expect(live).toHaveTextContent(/^$/)
      await press('Not today, navy oxford')
      const line = await within(card()).findByText(/Swapped the top/)
      expect(document.querySelector('[data-answer-live]')).toBe(live)
      expect(live).toHaveTextContent(line.textContent)
      // The row's own line is not a second live region.
      expect(card().querySelector('[role="status"]')).toBeNull()
      const undo = within(card()).getByRole('button', { name: 'Undo' })
      expect(undo).toHaveAccessibleDescription(/Swapped the top/)
    })

    it('treats Undo on a rule that is already gone as removed, and plans again', async () => {
      const calls = stub({
        ...routes(),
        'DELETE /api/closet/feedback/fb1': () =>
          json({ detail: 'Not found' }, 404),
      })
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      const undo = await within(card()).findByRole('button', { name: 'Undo' })
      stub({
        ...routes(),
        'DELETE /api/closet/feedback/fb1': () =>
          json({ detail: 'Not found' }, 404),
        'POST /api/closet/plan': answer(),
      })
      await userEvent.click(undo)
      expect(await within(card()).findByText(/^Undone\./)).toBeInTheDocument()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(within(card()).queryByRole('button', { name: 'Undo' })).toBeNull()
      expect(calls.length).toBeGreaterThan(0)
    })

    it('reads the never rules again only when a row was added or deleted', async () => {
      let planned = ANSWERED()
      let status = 201
      const calls = stub({
        ...routes(),
        'GET /api/closet/feedback': () =>
          json({ day: '2026-11-09', feedback: [] }),
        'POST /api/closet/feedback': () =>
          json({ id: 'fb1', garment_id: 't1', kind: 'not_today' }, status),
        'POST /api/closet/plan': () => planned,
      })
      const gets = () =>
        calls.filter(
          (c) => c.method === 'GET' && c.path === '/api/closet/feedback',
        ).length
      renderPage()
      await screen.findByText('navy oxford')
      await userEvent.click(
        screen.getByRole('button', { name: /^Never rules/ }),
      )
      await screen.findByText(/^No rules\./)
      expect(gets()).toBe(1)
      await press('Not today, navy oxford')
      const undo = await within(card()).findByRole('button', { name: 'Undo' })
      await waitFor(() => expect(gets()).toBe(2))
      planned = answer()
      await userEvent.click(undo)
      await within(card()).findByText(/^Undone\./)
      await waitFor(() => expect(gets()).toBe(3))
      // An answer on a row that already existed adds nothing to read.
      status = 200
      planned = ANSWERED()
      await press('Not today, navy oxford')
      await within(card()).findByText(/already turned down/)
      expect(gets()).toBe(3)
    })

    it('puts the "in for" line under the usage line, in the row text', async () => {
      stub(routes())
      renderPage()
      await screen.findByText('navy oxford')
      await press('Not today, navy oxford')
      const inFor = await within(card()).findByText('in for the navy oxford')
      expect(inFor.closest('.outfit-row-text')).not.toBeNull()
    })
  })
})

describe('Save this look (#836)', () => {
  const lookCopy = adminCopy.closetLooks
  const SAVED = {
    id: 'look-1',
    name: 'Office',
    occasion: 'office',
    bike: false,
    note: null,
    last_applied_on: null,
    available: true,
    garments: [],
  }
  const saveButton = () =>
    within(card()).getByRole('button', { name: lookCopy.save })

  const routes = (today = answer()) => ({
    'GET /api/closet/today': today,
    'POST /api/closet/looks': () => json({ ...SAVED }, 201),
  })

  it('opens a sheet with the outfit on screen and saves it, then says so with a link', async () => {
    const calls = stub(routes())
    renderPage()
    await screen.findByText('navy oxford')
    await userEvent.click(saveButton())
    const dialog = await screen.findByRole('dialog', {
      name: lookCopy.sheet.saveTitle,
    })
    expect(within(dialog).getByLabelText(lookCopy.sheet.name)).toHaveValue(
      'Office',
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: lookCopy.sheet.saveAction }),
    )
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'POST' && c.path.endsWith('/looks')),
      ).toBeTruthy(),
    )
    const post = calls.find((c) => c.path === '/api/closet/looks')
    expect(post.body).toEqual({
      name: 'Office',
      occasion: 'office',
      bike: false,
      garments: [
        { slot: 'top', id: 't1' },
        { slot: 'bottom', id: 'b1' },
        { slot: 'shoes', id: 's1' },
      ],
    })
    expect(
      await screen.findByText(lookCopy.saved('Office')),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: lookCopy.seeLooks }),
    ).toHaveAttribute('href', '/admin/closet/looks')
    expect(
      within(card()).getByRole('button', { name: lookCopy.savedTo }),
    ).toBeDisabled()
    // The opener is disabled now: focus lands on the status line.
    await waitFor(() =>
      expect(
        screen
          .getByText(lookCopy.saved('Office'))
          .closest('[data-look-status]'),
      ).toHaveFocus(),
    )
  })

  it('is offered on a worn outfit, saving the same pieces', async () => {
    const calls = stub(routes(answer({ worn: WORN_LEAD })))
    renderPage()
    await screen.findByText('Worn ✓')
    await userEvent.click(saveButton())
    const dialog = await screen.findByRole('dialog', {
      name: lookCopy.sheet.saveTitle,
    })
    await userEvent.click(
      within(dialog).getByRole('button', { name: lookCopy.sheet.saveAction }),
    )
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/closet/looks')).toBe(true),
    )
    expect(
      calls.find((c) => c.path === '/api/closet/looks').body.garments,
    ).toHaveLength(3)
  })

  it('when another outfit was worn, saves that one', async () => {
    const calls = stub(
      routes(
        answer({
          worn: {
            id: 3,
            source: 'planned',
            occasion: 'date',
            bike: true,
            garments: [
              { slot: 'top', id: 't2' },
              { slot: 'bottom', id: 'b2' },
              { slot: 'shoes', id: 's1' },
            ],
          },
        }),
      ),
    )
    renderPage()
    await screen.findByText('navy oxford')
    await within(card()).findByText('Worn today: another outfit')
    await userEvent.click(saveButton())
    const dialog = await screen.findByRole('dialog', {
      name: lookCopy.sheet.saveTitle,
    })
    expect(within(dialog).getByText(/grey tee/)).toBeInTheDocument()
    // The form starts from the worn outfit's own tags.
    expect(within(dialog).getByLabelText(lookCopy.sheet.name)).toHaveValue(
      'Date, by bike',
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: lookCopy.sheet.saveAction }),
    )
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/closet/looks')).toBe(true),
    )
    expect(
      calls.find((c) => c.path === '/api/closet/looks').body.garments,
    ).toEqual([
      { slot: 'top', id: 't2' },
      { slot: 'bottom', id: 'b2' },
      { slot: 'shoes', id: 's1' },
    ])
  })

  it('is off while the outfit holds a photographed piece the closet lacks', async () => {
    stub(
      routes(
        answer(
          {},
          {
            lead: {
              ...LEAD,
              garments: [
                tile('top', 'photo', 'photographed tee', { transient: true }),
                LEAD.garments[1],
                LEAD.garments[2],
              ],
            },
          },
        ),
      ),
    )
    renderPage()
    await screen.findByText('photographed tee')
    expect(saveButton()).toBeDisabled()
  })
})
