import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { LOAD_ERROR } from '../content/status.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminRadar, { ago, byMonth, soonestWindow } from './AdminRadar.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'

const copy = adminCopy.radar

function row(id, fields = {}) {
  return {
    id,
    title: `Game ${id}`,
    cover_url: null,
    release_date: '2026-12-04',
    release_precision: 'day',
    platform: 'Nintendo Switch 2',
    physical_format: 'game_card',
    format_note: null,
    reasons: ['IGDB lists it beside Dredge ♥'],
    score: 70,
    status: 'pending',
    store_lines: [],
    hypes: 20,
    lane: 'dated',
    ...fields,
  }
}

const RADAR = {
  generated_at: '2026-09-27T10:00:00Z',
  personalised: true,
  catalogue: { stores_at: '2026-09-26T10:00:00Z', registry_at: null },
  sections: {
    suggested: [
      row('a'),
      row('b', {
        title: 'Preordered',
        lane: 'preorder',
        store_lines: [
          {
            store: 'Limited Run Games',
            price: '59.99',
            currency: 'USD',
            availability: 'preorder',
            preorder_closes_at: '2026-11-08',
            url: 'https://example.test/b',
          },
        ],
      }),
    ],
    dated_later: [row('c', { title: 'Next Year', release_precision: 'year' })],
    digital: [
      row('d', {
        title: 'Digital Only',
        physical_format: null,
        format_note: 'no physical edition announced',
        lane: 'digital',
      }),
    ],
  },
}

const WATCHING = [
  {
    item: {
      id: 'i1',
      title: 'Wanted One',
      cover_url: null,
      platform: 'Nintendo Switch 2',
      release_date: '2027-02-01',
      physical_format: 'game_card',
    },
    preorder: null,
  },
]

function stubApi(handlers = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url).replace(/^.*\/api/, '/api')
      const method = options.method ?? 'GET'
      calls.push({ method, path, body: options.body })
      const handler = handlers[`${method} ${path.split('?')[0]}`]
      if (handler) return handler(options)
      if (path.startsWith('/api/recommendations?'))
        return { ok: true, status: 200, json: async () => RADAR }
      if (path === '/api/recommendations/watching')
        return { ok: true, status: 200, json: async () => WATCHING }
      return { ok: true, status: 200, json: async () => ({}) }
    }),
  )
  return calls
}

function tree(signedIn) {
  return (
    <MemoryRouter initialEntries={['/admin/radar']}>
      <Routes>
        <Route element={<Outlet context={{ signedIn }} />}>
          <Route path="admin/radar" element={<AdminRadar />} />
          <Route path="admin" element={<p>Admin home</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
}

function renderPage({ signedIn = true } = {}) {
  const view = renderWithAdminClient(tree(signedIn))
  return { ...view, setSignedIn: (next) => view.rerender(tree(next)) }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('helpers', () => {
  it('says how long ago', () => {
    const now = Date.parse('2026-09-27T12:00:00Z')
    expect(ago(null, now)).toBe('never')
    expect(ago('2026-09-27T10:00:00Z', now)).toBe('2 h ago')
    expect(ago('2026-09-20T12:00:00Z', now)).toBe('7 d ago')
  })

  it('finds the soonest open window, ignoring closed ones', () => {
    const line = (closes, availability = 'preorder') => ({
      store: 'S',
      url: `https://example.test/${closes}`,
      availability,
      preorder_closes_at: closes,
    })
    const entry = row('x', {
      store_lines: [
        line('2026-12-20'),
        line('2026-10-01'),
        line('2026-09-01'),
        line('2026-09-30', 'in_stock'),
      ],
    })
    expect(soonestWindow(entry, '2026-09-27')).toBe('2026-10-01')
  })

  it('groups by release, soonest first, open pre-orders first in each', () => {
    const today = '2026-09-27'
    const groups = byMonth(
      [
        row('late', { release_date: '2027-02-10' }),
        ...RADAR.sections.suggested,
        row('year', { release_date: '2027-01-01', release_precision: 'year' }),
        row('out', { release_date: '2020-05-01', lane: 'preorder' }),
      ],
      today,
    )
    expect(groups.map(([group]) => group)).toEqual([
      'Out now',
      'December 2026',
      '2027',
      'February 2027',
    ])
    expect(groups[1][1].map((entry) => entry.id)).toEqual(['b', 'a'])
  })
})

describe('AdminRadar', () => {
  it('shows wanted, suggested, dated later and a closed digital section', async () => {
    stubApi()
    renderPage()
    expect(await screen.findByText('Wanted One')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: copy.wantedStillToCome }),
    ).toBeInTheDocument()
    expect(screen.getByText('Preordered')).toBeInTheDocument()
    expect(screen.getByText('Next Year')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Limited Run Games' }),
    ).toHaveAttribute('href', 'https://example.test/b')
    const digital = screen.getByText(/Digital so far/).closest('details')
    expect(digital).not.toHaveAttribute('open')
    expect(
      within(digital).getByText('Digital Only', { selector: 'h3' }),
    ).toBeInTheDocument()
  })

  it('generates with the key-card choice and reads the radar again', async () => {
    const calls = stubApi({
      'POST /api/recommendations/generate': () => ({
        ok: true,
        status: 200,
        json: async () => ({
          batch_id: 'x',
          counts: { suggested: 2, dated_later: 1, digital: 1 },
          digital_error: 'IGDB is not configured',
        }),
      }),
    })
    renderPage()
    await screen.findByText('Preordered')
    await userEvent.click(screen.getByLabelText('Include Game-Key Cards'))
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }))

    const post = calls.find((call) => call.method === 'POST')
    expect(JSON.parse(post.body)).toEqual({
      kind: 'radar',
      include_key_cards: true,
    })
    expect(await screen.findByRole('status')).toHaveTextContent(
      '2 suggested, 1 dated later, 1 digital so far',
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Digital so far is missing: IGDB is not configured',
    )
    await waitFor(() =>
      expect(
        calls.filter((call) => call.path.startsWith('/api/recommendations?')),
      ).toHaveLength(2),
    )
  })

  it('removes a card when the owner answers', async () => {
    const calls = stubApi()
    renderPage()
    await screen.findByText('Next Year')
    const card = screen.getByText('Next Year').closest('article')
    await userEvent.click(
      within(card).getByRole('button', { name: 'Skip Next Year' }),
    )
    await waitFor(() =>
      expect(screen.queryByText('Next Year')).not.toBeInTheDocument(),
    )
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        path: '/api/recommendations/c/skip',
      }),
    )
  })

  it('says a watched game is already on the shelf, not a refresh', async () => {
    stubApi({
      'POST /api/recommendations/a/want': () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: 'Already on your shelf' }),
      }),
    })
    renderPage()
    await screen.findByText('Game a')
    const card = screen.getByText('Game a').closest('article')
    await userEvent.click(
      within(card).getByRole('button', { name: 'Want Game a' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Game a: Already on your shelf',
    )
  })

  it('says when it is ranked by anticipation, not taste', async () => {
    stubApi({
      'GET /api/recommendations': () => ({
        ok: true,
        status: 200,
        json: async () => ({ ...RADAR, personalised: false }),
      }),
    })
    renderPage()
    expect(
      await screen.findByText(/Ranked by anticipation/),
    ).toBeInTheDocument()
  })

  it('wants a game: the card goes, the page says so and reads again', async () => {
    const calls = stubApi({
      'POST /api/recommendations/a/want': () => ({
        ok: true,
        status: 201,
        json: async () => ({ item_id: 'i9' }),
      }),
    })
    renderPage()
    await screen.findByText('Game a')
    await userEvent.click(screen.getByRole('button', { name: 'Want Game a' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Wanted Game a')
    await waitFor(() =>
      expect(
        calls.filter((call) => call.path === '/api/recommendations/watching'),
      ).toHaveLength(2),
    )
  })

  it('dismisses a game', async () => {
    const calls = stubApi()
    renderPage()
    await screen.findByText('Game a')
    await userEvent.click(
      screen.getByRole('button', { name: 'Not interested in Game a' }),
    )
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        path: '/api/recommendations/a/dismiss',
      }),
    )
  })

  it('leaves Game-Key Cards out unless asked', async () => {
    const calls = stubApi()
    renderPage()
    await screen.findByText('Game a')
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }))
    const post = calls.find((call) => call.method === 'POST')
    expect(JSON.parse(post.body).include_key_cards).toBe(false)
  })

  it('does not say "ranked by anticipation" when the profile exists', async () => {
    stubApi()
    renderPage()
    await screen.findByText('Game a')
    expect(screen.queryByText(/Ranked by anticipation/)).not.toBeInTheDocument()
  })

  it('shows a watched pre-order with its store and window', async () => {
    stubApi({
      'GET /api/recommendations/watching': () => ({
        ok: true,
        status: 200,
        json: async () => [
          {
            ...WATCHING[0],
            preorder: {
              store: 'Limited Run Games',
              closes_at: '2026-11-08',
              price: '59.99',
              currency: 'USD',
              url: 'https://example.test/w',
            },
          },
        ],
      }),
    })
    renderPage()
    const link = await screen.findByRole('link', {
      name: 'Pre-order at Limited Run Games',
    })
    expect(link).toHaveAttribute('href', 'https://example.test/w')
    expect(link.closest('p')).toHaveTextContent('closes Nov 8, 2026')
  })

  it('names a window only on a pre-order line', async () => {
    stubApi({
      'GET /api/recommendations': () => ({
        ok: true,
        status: 200,
        json: async () => ({
          ...RADAR,
          sections: {
            suggested: [
              row('s', {
                title: 'In Stock',
                store_lines: [
                  {
                    store: 'Super Rare Games',
                    price: '39.99',
                    currency: 'GBP',
                    availability: 'in_stock',
                    preorder_closes_at: '2026-12-01',
                    url: 'https://example.test/s',
                  },
                ],
              }),
            ],
            dated_later: [],
            digital: [],
          },
        }),
      }),
    })
    renderPage()
    const link = await screen.findByRole('link', { name: 'Super Rare Games' })
    expect(link.closest('li')).not.toHaveTextContent('pre-orders close')
  })

  it('drops a card another tab already answered', async () => {
    stubApi({
      'POST /api/recommendations/a/skip': () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: 'Already answered (dismissed)' }),
      }),
    })
    renderPage()
    await screen.findByText('Game a')
    await userEvent.click(screen.getByRole('button', { name: 'Skip Game a' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Game a: Already answered (dismissed)',
    )
    await waitFor(() =>
      expect(screen.queryByText('Game a')).not.toBeInTheDocument(),
    )
  })

  it('asks to sign in when signed out', async () => {
    stubApi({
      'GET /api/recommendations': () => ({
        ok: false,
        status: 401,
        json: async () => ({}),
      }),
    })
    renderPage({ signedIn: false })
    expect(await screen.findByRole('link', { name: copy.signIn })).toBeVisible()
  })

  it('reads the list again when signedIn flips to true', async () => {
    let signedIn = false
    const calls = stubApi({
      'GET /api/recommendations': () =>
        signedIn
          ? { ok: true, status: 200, json: async () => RADAR }
          : { ok: false, status: 401, json: async () => ({}) },
    })
    const listReads = () =>
      calls.filter(
        (c) =>
          c.method === 'GET' && c.path.split('?')[0] === '/api/recommendations',
      ).length
    const { setSignedIn } = renderPage({ signedIn: false })
    await screen.findByRole('link', { name: copy.signIn })
    const before = listReads()
    signedIn = true
    setSignedIn(true)
    expect(await screen.findByRole('heading', { name: 'Game a' })).toBeVisible()
    expect(listReads()).toBe(before + 1)
  })

  it('says the read failed and reads again on Try again', async () => {
    let up = false
    stubApi({
      'GET /api/recommendations': async () => {
        if (!up) throw new TypeError('Failed to fetch')
        return { ok: true, status: 200, json: async () => RADAR }
      },
    })
    renderPage()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('That didn’t load. Try again in a minute.')
    expect(screen.queryByText(/^Loading/)).not.toBeInTheDocument()
    up = true
    await userEvent
      .setup()
      .click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByRole('heading', { name: copy.wantedStillToCome }),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
    )
  })

  it('hides a 5xx detail behind the shared failure words', async () => {
    stubApi({
      'GET /api/recommendations': async () => ({
        ok: false,
        status: 503,
        json: async () => ({ detail: 'psycopg exploded' }),
      }),
    })
    renderPage()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('That didn’t load. Try again in a minute.')
    expect(document.body).not.toHaveTextContent('psycopg exploded')
  })
})

// Generate's reload (#955).
describe('generate and the reload after it (#955)', () => {
  it('keeps a failed generate\u2019s error when the reload fails too', async () => {
    let reads = 0
    const calls = stubApi({
      'POST /api/recommendations/generate': () => ({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Gemini is down' }),
      }),
      'GET /api/recommendations': () => {
        reads += 1
        if (reads > 1) return { ok: false, status: 500, json: async () => ({}) }
        return { ok: true, status: 200, json: async () => RADAR }
      },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'Preordered' })
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }))
    await waitFor(() => expect(reads).toBe(2))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled(),
    )
    // The failed reload neither replaces the page nor the generate error.
    expect(
      screen.getByRole('heading', { name: 'Preordered' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(LOAD_ERROR)).toBeNull()
    expect(calls.length).toBeGreaterThan(0)
  })

  it('does not read again after the page is gone', async () => {
    let release
    stubApi({
      'POST /api/recommendations/generate': () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({
                count: 1,
                counts: { suggested: 1, dated_later: 0, digital: 0 },
              }),
            })
        }),
    })
    const view = renderPage()
    await screen.findByRole('heading', { name: 'Preordered' })
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }))
    await waitFor(() => expect(release).toBeTypeOf('function'))
    const before = fetch.mock.calls.length
    view.unmount()
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetch.mock.calls.length).toBe(before)
  })
})

describe('AdminRadar keeps the shared items read fresh (#1082)', () => {
  it('Want invalidates', async () => {
    stubApi({
      'POST /api/recommendations/a/want': () => ({
        ok: true,
        status: 201,
        json: async () => ({ item_id: 'i9' }),
      }),
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await screen.findByText('Game a')
    await userEvent.click(screen.getByRole('button', { name: 'Want Game a' }))
    await screen.findByText('Wanted Game a')
    expect(watch.times()).toBe(1)
  })

  it('a lost answer reply still invalidates', async () => {
    stubApi({
      'POST /api/recommendations/a/want': () => {
        throw new Error('offline')
      },
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await screen.findByText('Game a')
    await userEvent.click(screen.getByRole('button', { name: 'Want Game a' }))
    await screen.findByRole('alert')
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a dismissal does not invalidate', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await screen.findByText('Game a')
    await userEvent.click(
      screen.getByRole('button', { name: 'Not interested in Game a' }),
    )
    await waitFor(() => expect(screen.queryByText('Game a')).toBeNull())
    expect(watch.times()).toBe(0)
  })

  it('an answer landing after the page is gone still invalidates', async () => {
    let answer
    stubApi({
      'POST /api/recommendations/a/want': () =>
        new Promise((resolve) => {
          answer = () =>
            resolve({ ok: true, status: 201, json: async () => ({}) })
        }),
    })
    const { client, unmount } = renderPage()
    const watch = watchItemsInvalidation(client)
    await screen.findByText('Game a')
    await userEvent.click(screen.getByRole('button', { name: 'Want Game a' }))
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    unmount()
    answer()
    await waitFor(() => expect(watch.times()).toBe(1))
  })
})
