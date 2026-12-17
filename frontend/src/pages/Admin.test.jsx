import '@testing-library/jest-dom'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ownerYear } from '../lib/formatDate.js'
import { localToday } from '../lib/statusMoves.js'
import AdminLayout from '../layouts/AdminLayout.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'
import Admin from './Admin.jsx'
import { HOME_PRIMARY } from '../components/adminHomeClasses.js'
import { adminCopy } from '../content/adminCopy.js'

vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))

// Rendered under its layout, which checks the session and loads the rows.
function renderAt(path = '/admin') {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Admin />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const HOUR = 3600 * 1000
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString()
const json = (body, ok = true, status = ok ? 200 : 500) => ({
  ok,
  status,
  json: async () => body,
})
const YEAR = ownerYear()

const ITEMS = [
  {
    id: 1,
    title: 'Dredge',
    type: 'game',
    status: 'active',
    owned_format: 'cartridge',
    is_public: true,
    rating: null,
    finished_at: null,
    updated_at: ago(2),
  },
  {
    id: 2,
    title: 'Celeste',
    type: 'game',
    status: 'finished',
    owned_format: 'cartridge',
    is_public: false,
    rating: 9,
    finished_at: `${YEAR}-02-01`,
    updated_at: ago(30),
  },
]

const CONTINUING = {
  item_id: 'a1',
  type: 'game',
  title: 'Dredge',
  cover_url: null,
  platform: 'Switch',
  time_to_beat_hours: 12,
  playthrough: 1,
  playing_since: '2026-10-01',
  last_played_on: '2026-10-20',
  journal_hours: 6.4,
  sessions: 3,
  stale: false,
}

const status = () => ({
  sources: [
    {
      source: 'lrg',
      name: 'Limited Run',
      kind: 'store',
      last_run: { started_at: ago(1), finished_at: ago(1), ok: true },
    },
  ],
  totals: { pending_keys: 0 },
})

/** One stub per endpoint; any can be swapped for a response or a throw. */
function stubApi(routes = {}) {
  const defaults = {
    '/api/auth/me': () => json({ email: 'a@b.c' }),
    '/api/items': () => json(ITEMS),
    '/api/physical/status': () => json(status()),
    '/api/recommendations/store-list': () =>
      json({ generated_at: { radar: ago(1.5), discover: ago(1.5) } }),
    '/snapshot/meta.json': () => json({ fetched_at: ago(3) }),
    '/api/closet/today?stored_only=true': () => json({ plan: null }),
    '/api/picker/continuing': () => json({ cards: [CONTINUING] }),
    '/api/public/next': () =>
      json({
        tonight: {
          continuing: [],
          up_next: null,
          picks: [],
          last_finish: null,
        },
        comics_this_week: [{}, {}],
      }),
    '/api/analytics?range=7d': () =>
      json({ views: 42, visitors: 7, pages: [{ value: '/daily', count: 30 }] }),
  }
  const table = { ...defaults, ...routes }
  const fetch = vi.fn(async (url, options) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '')
    const handler = table[path]
    if (!handler) return json({}, false)
    return handler(options)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const card = (name) => screen.findByRole('region', { name })
const figureOf = (region, label) => within(region).getByText(label).nextSibling

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Admin Home', () => {
  it('titles the page Home and keeps the API and nightly state', async () => {
    stubApi()
    renderAt()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Home' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('API awake')).toBeInTheDocument()
    expect(screen.getByText(/^nightly ok · /)).toBeInTheDocument()
    expect(document.title).toBe('Home · Admin · Joey Haas')
  })

  it('links the nightly status to Jobs (#676)', async () => {
    stubApi()
    renderAt()
    const link = await screen.findByRole('link', { name: /^nightly ok/ })
    expect(link).toHaveAttribute('href', '/admin/jobs')
  })

  it('leads Shelf with the game in hand, and its figures', async () => {
    stubApi()
    renderAt()
    const shelf = await card('Shelf')
    expect(
      await within(shelf).findByText('Continue: Dredge'),
    ).toBeInTheDocument()
    expect(
      within(shelf).getByText('Switch · 3 sessions · 6h'),
    ).toBeInTheDocument()
    expect(
      within(shelf).getByRole('link', { name: 'Play next' }),
    ).toHaveAttribute('href', '/admin/play-next')
    await waitFor(() => expect(figureOf(shelf, 'Owned')).toHaveTextContent('2'))
    expect(figureOf(shelf, `Finished · ${YEAR}`)).toHaveTextContent('1')
    expect(figureOf(shelf, 'Comics this week')).toHaveTextContent('2')
  })

  it('logs tonight from the card, then reads it as logged', async () => {
    let logged = false
    const fetch = stubApi({
      '/api/items/a1/sessions': () => {
        logged = true
        return json({})
      },
      '/api/picker/continuing': () =>
        json({
          cards: [
            {
              ...CONTINUING,
              last_played_on: logged ? localToday() : '2026-10-20',
            },
          ],
        }),
    })
    renderAt()
    const shelf = await card('Shelf')
    fireEvent.click(
      await within(shelf).findByRole('button', { name: 'Log tonight' }),
    )
    expect(
      await within(shelf).findByRole('button', { name: 'Logged tonight' }),
    ).toBeDisabled()
    const post = fetch.mock.calls.find(([url]) =>
      String(url).endsWith('/api/items/a1/sessions'),
    )
    expect(JSON.parse(post[1].body)).toEqual({ played_on: localToday() })
  })

  it('keeps the card while it refetches, and posts a double press once', async () => {
    let release
    let logged = false
    const fetch = stubApi({
      '/api/items/a1/sessions': () => {
        logged = true
        return json({})
      },
      '/api/picker/continuing': () =>
        logged
          ? new Promise((resolve) => {
              release = () =>
                resolve(
                  json({
                    cards: [{ ...CONTINUING, last_played_on: localToday() }],
                  }),
                )
            })
          : json({ cards: [CONTINUING] }),
    })
    renderAt()
    const shelf = await card('Shelf')
    const button = await within(shelf).findByRole('button', {
      name: 'Log tonight',
    })
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(release).toBeDefined())
    // The refetch is in flight: the game and its controls stay put.
    expect(within(shelf).getByText('Continue: Dredge')).toBeInTheDocument()
    expect(
      within(shelf).getByRole('button', { name: 'Log tonight' }),
    ).toBeDisabled()
    release()
    expect(
      await within(shelf).findByRole('button', { name: 'Logged tonight' }),
    ).toBeDisabled()
    const posts = fetch.mock.calls.filter(([url]) =>
      String(url).endsWith('/api/items/a1/sessions'),
    )
    expect(posts).toHaveLength(1)
  })

  it('falls back to Up next when no game is in hand', async () => {
    stubApi({
      '/api/picker/continuing': () => json({ cards: [] }),
      '/api/public/next': () =>
        json({
          tonight: {
            continuing: [],
            up_next: {
              item_id: 'b',
              type: 'game',
              title: 'Hades',
              platform: 'Switch',
            },
            picks: [],
          },
          comics_this_week: [],
        }),
    })
    renderAt()
    const shelf = await card('Shelf')
    expect(await within(shelf).findByText('Up next: Hades')).toBeInTheDocument()
    expect(
      within(shelf).queryByRole('button', { name: 'Log tonight' }),
    ).not.toBeInTheDocument()
  })

  it("reads Site's traffic and sums up the jobs", async () => {
    stubApi()
    renderAt()
    const site = await card('Site & jobs')
    await waitFor(() =>
      expect(figureOf(site, 'Views · 7 days')).toHaveTextContent('42'),
    )
    expect(figureOf(site, 'Visitors')).toHaveTextContent('7')
    expect(figureOf(site, 'Top page')).toHaveTextContent('/daily')
    expect(await within(site).findByText(/jobs ok/)).toBeInTheDocument()
    expect(
      within(site).getByRole('link', { name: 'All jobs' }),
    ).toHaveAttribute('href', '/admin/jobs')
  })

  it('names the reads that failed, says so on the card, and keeps the page', async () => {
    stubApi({
      '/api/analytics?range=7d': () => json({}, false),
      '/api/picker/continuing': () => {
        throw new TypeError('Failed to fetch')
      },
      '/api/physical/status': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    renderAt()
    expect(await screen.findByText('API unreachable')).toBeInTheDocument()
    const site = await card('Site & jobs')
    await waitFor(() =>
      expect(figureOf(site, 'Views · 7 days')).toHaveTextContent(
        'Couldn’t read',
      ),
    )
    const shelf = await card('Shelf')
    expect(within(shelf).getByText('Couldn’t read')).toBeInTheDocument()
    expect(
      await screen.findByText('Couldn’t read: Shelf, Site & jobs.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('The nightly status couldn’t be read.'),
    ).toBeInTheDocument()
  })

  it('says the session ended on a refused read, with no Try again', async () => {
    stubApi({ '/api/analytics?range=7d': () => json({}, false, 401) })
    renderAt()
    expect(
      await screen.findByText('Your session ended. Sign in again.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Couldn’t read:/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('re-runs only the failed reads with one Try again', async () => {
    let analyticsUp = false
    const fetch = stubApi({
      '/api/analytics?range=7d': () =>
        analyticsUp
          ? json({ views: 42, visitors: 7, pages: [] })
          : json({}, false),
    })
    renderAt()
    expect(
      await screen.findByText('Couldn’t read: Site & jobs.'),
    ).toBeInTheDocument()
    const calls = (path) =>
      fetch.mock.calls.filter(([url]) => String(url).endsWith(path)).length
    expect(calls('/api/analytics?range=7d')).toBe(1)
    expect(calls('/api/picker/continuing')).toBe(1)

    analyticsUp = true
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    const site = await card('Site & jobs')
    await waitFor(() =>
      expect(figureOf(site, 'Views · 7 days')).toHaveTextContent('42'),
    )
    expect(calls('/api/analytics?range=7d')).toBe(2)
    expect(calls('/api/picker/continuing')).toBe(1)
    await waitFor(() =>
      expect(screen.queryByText(/^Couldn’t read:/)).not.toBeInTheDocument(),
    )
  })

  it('keeps the Closet card when its read fails', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () => json({}, false),
    })
    renderAt()
    const closet = await card('Closet')
    expect(
      (await within(closet).findAllByText('Couldn’t read')).length,
    ).toBeGreaterThan(0)
    expect(
      await screen.findByText('Couldn’t read: Closet.'),
    ).toBeInTheDocument()
  })

  it('keeps the Shelf card and its controls when a later read round fails', async () => {
    let logged = false
    stubApi({
      '/api/items/a1/sessions': () => {
        logged = true
        return json({})
      },
      '/api/picker/continuing': () =>
        logged ? json({}, false, 503) : json({ cards: [CONTINUING] }),
    })
    renderAt()
    const shelf = await card('Shelf')
    fireEvent.click(
      await within(shelf).findByRole('button', { name: 'Log tonight' }),
    )
    expect(await screen.findByText('Couldn’t read: Shelf.')).toBeInTheDocument()
    expect(within(shelf).getByText('Continue: Dredge')).toBeInTheDocument()
    expect(
      within(shelf).getByRole('button', { name: adminCopy.dashboard.wrapUp }),
    ).toBeInTheDocument()
    expect(within(shelf).queryByText('Couldn’t read')).toBeNull()
  })

  it('says Couldn’t read only for figures the card reads itself', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () => json({}, false),
      '/api/picker/continuing': () => json({}, false),
    })
    renderAt()
    const closet = await card('Closet')
    await screen.findByText('Couldn’t read: Closet, Shelf.')
    // Review and Untagged come from the layout, Owned and Finished from its
    // items: their sources did not fail.
    expect(figureOf(closet, 'To review')).not.toHaveTextContent('Couldn’t read')
    expect(figureOf(closet, 'Untagged')).not.toHaveTextContent('Couldn’t read')
    const shelf = await card('Shelf')
    await waitFor(() => expect(figureOf(shelf, 'Owned')).toHaveTextContent('2'))
    expect(figureOf(shelf, `Finished · ${YEAR}`)).not.toHaveTextContent(
      'Couldn’t read',
    )
    // The Shelf read that failed is the one that feeds this figure.
    expect(figureOf(shelf, 'Comics this week')).toHaveTextContent('2')
  })

  it('keeps — for a context figure that is missing, not Couldn’t read', async () => {
    stubApi({
      '/api/items': () => json({}, false),
      '/api/picker/continuing': () => json({}, false),
    })
    renderAt()
    const shelf = await card('Shelf')
    await screen.findByText('Couldn’t read: Shelf.')
    expect(figureOf(shelf, 'Owned')).toHaveTextContent('—')
  })

  it('does not list the jobs: they live on the Jobs page, and the Site card links there', async () => {
    stubApi()
    renderAt()
    const site = await card('Site & jobs')
    expect(
      screen.queryByRole('region', { name: 'Nightly jobs' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(
      within(site).getByRole('link', { name: 'All jobs' }),
    ).toHaveAttribute('href', '/admin/jobs')
  })

  const TODAY = {
    plan: {
      day: '2026-11-09',
      occasion: 'office',
      bike: true,
      weather: { low: 34, high: 58 },
      lead: {
        reason: 'Calm.',
        ranked_by: 'model',
        garments: [
          { slot: 'top', id: 't1', name: 'navy oxford', primary_hex: '#223' },
          {
            slot: 'bottom',
            id: 'b1',
            name: 'grey chinos',
            primary_hex: '#888',
          },
          { slot: 'shoes', id: 's1', name: 'sneakers', primary_hex: '#eee' },
        ],
      },
      alternatives: [],
      footnote: { active: 40, fit: 22 },
    },
    worn: null,
  }
  const WORN_LEAD = TODAY.plan.lead.garments.map(({ slot, id }) => ({
    slot,
    id,
  }))

  it('leads Closet with the stored outfit, and Wore this records it', async () => {
    const fetch = stubApi({
      '/api/closet/today?stored_only=true': () => json(TODAY),
      '/api/closet/wore': (options) =>
        json({ worn: { id: 5, garments: JSON.parse(options.body).garments } }),
      '/api/closet/counts': () => json({ flagged: 4, untagged: 3 }),
    })
    renderAt()
    const closet = await card('Closet')
    expect(
      await within(closet).findByText('navy oxford · grey chinos · sneakers'),
    ).toBeInTheDocument()
    expect(within(closet).getByText('Office · bike · 34° → 58°'))
    await waitFor(() =>
      expect(figureOf(closet, 'Untagged')).toHaveTextContent('3'),
    )
    expect(figureOf(closet, 'To review')).toHaveTextContent('4')
    expect(within(closet).getByRole('link', { name: 'Today' })).toHaveAttribute(
      'href',
      '/admin/closet/today',
    )
    fireEvent.click(
      within(closet).getByRole('button', {
        name: adminCopy.dashboard.woreThis,
      }),
    )
    expect(await within(closet).findByText('Worn ✓')).toBeInTheDocument()
    const [, options] = fetch.mock.calls.find(([url]) =>
      String(url).endsWith('/api/closet/wore'),
    )
    expect(JSON.parse(options.body)).toEqual({
      occasion: 'office',
      bike: true,
      source: 'planned',
      garments: [
        { slot: 'top', id: 't1' },
        { slot: 'bottom', id: 'b1' },
        { slot: 'shoes', id: 's1' },
      ],
    })
  })

  it('has one primary button on the page, not one per card (#676)', async () => {
    stubApi({ '/api/closet/today?stored_only=true': () => json(TODAY) })
    renderAt()
    const closet = await card('Closet')
    await within(closet).findByRole('button', {
      name: adminCopy.dashboard.woreThis,
    })
    const shelf = await card('Shelf')
    await within(shelf).findByRole('button', { name: /Log tonight/ })
    const primaries = screen
      .getAllByRole('button')
      .filter((button) => button.className === HOME_PRIMARY)
    expect(primaries.map((button) => button.textContent)).toEqual([
      adminCopy.dashboard.woreThis,
    ])
  })

  it('names three pieces and counts the rest, not all five in bold (#676)', async () => {
    const lead = TODAY.plan.lead
    const more = [
      { slot: 'outer', id: 'o1', name: 'rain shell', primary_hex: '#111' },
      { slot: 'acc', id: 'a1', name: 'beanie', primary_hex: '#222' },
    ]
    stubApi({
      '/api/closet/today?stored_only=true': () =>
        json({
          ...TODAY,
          plan: {
            ...TODAY.plan,
            lead: { ...lead, garments: [...lead.garments, ...more] },
          },
        }),
    })
    renderAt()
    const closet = await card('Closet')
    expect(
      await within(closet).findByText(
        'navy oxford · grey chinos · sneakers · +2 more',
      ),
    ).toBeInTheDocument()
  })

  it('shows Closet as worn when today is recorded', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () =>
        json({ ...TODAY, worn: { id: 1, garments: WORN_LEAD } }),
    })
    renderAt()
    const closet = await card('Closet')
    expect(await within(closet).findByText('Worn ✓')).toBeInTheDocument()
    expect(
      within(closet).queryByRole('button', {
        name: adminCopy.dashboard.woreThis,
      }),
    ).not.toBeInTheDocument()
  })

  it('says another outfit was worn when the record is not the card’s', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () =>
        json({
          ...TODAY,
          worn: {
            id: 1,
            garments: [...WORN_LEAD.slice(0, 2), { slot: 'shoes', id: 's9' }],
          },
        }),
    })
    renderAt()
    const closet = await card('Closet')
    expect(
      await within(closet).findByText('Worn today: another outfit'),
    ).toBeInTheDocument()
    expect(within(closet).queryByText('Worn ✓')).not.toBeInTheDocument()
    fireEvent.click(within(closet).getByRole('button', { name: 'Change' }))
    expect(
      within(closet).getByRole('button', {
        name: adminCopy.dashboard.woreThis,
      }),
    ).toBeInTheDocument()
  })

  it('says the session ended when Wore this gets a 401', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () => json(TODAY),
      '/api/closet/wore': () => ({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Not signed in' }),
      }),
    })
    renderAt()
    const closet = await card('Closet')
    fireEvent.click(
      await within(closet).findByRole('button', {
        name: adminCopy.dashboard.woreThis,
      }),
    )
    expect(await within(closet).findByRole('alert')).toHaveTextContent(
      'Your session ended',
    )
  })

  it('shows the route’s reason when Wore this is refused', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () => json(TODAY),
      '/api/closet/wore': () => ({
        ok: false,
        status: 422,
        json: async () => ({
          detail: 'Only an active garment can be worn or turned down',
        }),
      }),
    })
    renderAt()
    const closet = await card('Closet')
    fireEvent.click(
      await within(closet).findByRole('button', {
        name: adminCopy.dashboard.woreThis,
      }),
    )
    expect(await within(closet).findByRole('alert')).toHaveTextContent(
      'Only an active garment can be worn or turned down',
    )
  })

  it('shows a 409 detail on Wore this, not the refresh wording', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () => json(TODAY),
      '/api/closet/wore': () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: 'Planning is already running' }),
      }),
    })
    renderAt()
    const closet = await card('Closet')
    fireEvent.click(
      await within(closet).findByRole('button', {
        name: adminCopy.dashboard.woreThis,
      }),
    )
    const alert = await within(closet).findByRole('alert')
    expect(alert).toHaveTextContent('Planning is already running')
    expect(alert).not.toHaveTextContent('A refresh is already running')
  })

  it('shows the Wore this fallback when a 409 body has no string detail', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () => json(TODAY),
      '/api/closet/wore': () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: null }),
      }),
    })
    renderAt()
    const closet = await card('Closet')
    fireEvent.click(
      await within(closet).findByRole('button', {
        name: adminCopy.dashboard.woreThis,
      }),
    )
    expect(await within(closet).findByRole('alert')).toHaveTextContent(
      'Couldn’t record it.',
    )
  })

  it('hides Closet when nothing is planned', async () => {
    stubApi({
      '/api/closet/today?stored_only=true': () =>
        json({ ...TODAY, plan: null }),
    })
    renderAt()
    await card('Shelf')
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Closet' }),
      ).not.toBeInTheDocument(),
    )
  })
})

describe('Admin Home keeps the shared items read fresh (#1082)', () => {
  // jsdom has no modal dialogs; the Wrap up sheet opens one.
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
    delete HTMLDialogElement.prototype.showModal
    delete HTMLDialogElement.prototype.close
  })

  const itemReads = (fetch) =>
    fetch.mock.calls.filter(([url]) => String(url) === '/api/items').length

  it('Log tonight reads the items again, once', async () => {
    const fetch = stubApi({ '/api/items/a1/sessions': () => json({}) })
    renderAt()
    const shelf = await card('Shelf')
    await waitFor(() => expect(itemReads(fetch)).toBe(1))
    fireEvent.click(
      await within(shelf).findByRole('button', { name: 'Log tonight' }),
    )
    await waitFor(() => expect(itemReads(fetch)).toBe(2))
    // Settled: no further read comes after the one the write asked for.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(itemReads(fetch)).toBe(2)
  })

  it('a refused Log tonight reads nothing again', async () => {
    const fetch = stubApi({
      '/api/items/a1/sessions': () => json({}, false, 500),
    })
    renderAt()
    const shelf = await card('Shelf')
    await waitFor(() => expect(itemReads(fetch)).toBe(1))
    fireEvent.click(
      await within(shelf).findByRole('button', { name: 'Log tonight' }),
    )
    await screen.findByRole('alert')
    expect(itemReads(fetch)).toBe(1)
  })

  it('Log tonight finishing after the page is gone still invalidates', async () => {
    let answer
    stubApi({
      '/api/items/a1/sessions': () =>
        new Promise((resolve) => {
          answer = () => resolve(json({}))
        }),
    })
    const { client, unmount } = renderAt()
    const watch = watchItemsInvalidation(client)
    const shelf = await card('Shelf')
    fireEvent.click(
      await within(shelf).findByRole('button', { name: 'Log tonight' }),
    )
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    unmount()
    answer()
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a lost Log tonight reply still invalidates, a refused one does not', async () => {
    stubApi({
      '/api/items/a1/sessions': () => {
        throw new Error('offline')
      },
    })
    const { client } = renderAt()
    const watch = watchItemsInvalidation(client)
    const shelf = await card('Shelf')
    fireEvent.click(
      await within(shelf).findByRole('button', { name: 'Log tonight' }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a refused Log tonight does not invalidate', async () => {
    stubApi({
      '/api/items/a1/sessions': () => json({ detail: 'down' }, false),
    })
    const { client } = renderAt()
    const watch = watchItemsInvalidation(client)
    const shelf = await card('Shelf')
    fireEvent.click(
      await within(shelf).findByRole('button', { name: 'Log tonight' }),
    )
    await screen.findByText('Couldn’t log tonight.')
    expect(watch.times()).toBe(0)
  })

  it('Wrap up reads the items again once the sheet is done', async () => {
    const fetch = stubApi({
      '/api/items/a1': () => json({ id: 'a1', rating: null, playthroughs: [] }),
      '/api/items/a1/status': () => json({}),
    })
    renderAt()
    const shelf = await card('Shelf')
    await waitFor(() => expect(itemReads(fetch)).toBe(1))
    fireEvent.click(
      await within(shelf).findByRole('button', {
        name: adminCopy.dashboard.wrapUp,
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Skip extras' }))
    await waitFor(() => expect(itemReads(fetch)).toBe(2))
  })

  it('Wrap up keeps the sheet busy until the read is back', async () => {
    stubApi({
      '/api/items/a1': () => json({ id: 'a1', rating: null, playthroughs: [] }),
      '/api/items/a1/status': () => json({}),
    })
    const { client } = renderAt()
    const watch = watchItemsInvalidation(client)
    const release = watch.hold()
    const shelf = await card('Shelf')
    fireEvent.click(
      await within(shelf).findByRole('button', {
        name: adminCopy.dashboard.wrapUp,
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Skip extras' }))
    await waitFor(() => expect(watch.times()).toBe(1))
    release()
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Skip extras' }),
      ).not.toBeInTheDocument(),
    )
  })
})
