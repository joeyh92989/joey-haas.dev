import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { LOAD_ERROR } from '../content/status.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminDiscover, { emptyWords, rankingWords } from './AdminDiscover.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'

const copy = adminCopy.discover

function pick(id, fields = {}) {
  return {
    id,
    title: `Pick ${id}`,
    cover_url: null,
    release_date: '2021-09-23',
    release_precision: 'day',
    platform: 'Nintendo Switch',
    physical_format: 'game_card',
    format_note: null,
    reasons: [`Like Hades: Pick ${id}.`],
    score: 70,
    status: 'pending',
    store_lines: [],
    based_on_titles: ['Hades'],
    genres: ['Adventure'],
    buyable: false,
    ...fields,
  }
}

const DISCOVER = {
  generated_at: '2026-09-27T10:00:00Z',
  personalised: true,
  ranked_by: 'model',
  model_note: null,
  picks: [pick('a'), pick('b')],
}

function stubApi(handlers = {}, discover = DISCOVER) {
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
        return { ok: true, status: 200, json: async () => discover }
      if (path.startsWith('/api/items?'))
        return { ok: true, status: 200, json: async () => [] }
      return { ok: true, status: 200, json: async () => ({}) }
    }),
  )
  return calls
}

function tree(signedIn) {
  return (
    <MemoryRouter initialEntries={['/admin/discover']}>
      <Routes>
        <Route element={<Outlet context={{ signedIn }} />}>
          <Route path="admin/discover" element={<AdminDiscover />} />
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
  localStorage.clear()
})

describe('rankingWords', () => {
  it('names Gemini, or the fallback and why', () => {
    expect(rankingWords(DISCOVER)).toBe('Ranked by Gemini.')
    expect(
      rankingWords({
        ...DISCOVER,
        ranked_by: 'template',
        model_note: "Gemini's daily quota is used up",
      }),
    ).toBe("Ranked by taste alone: Gemini's daily quota is used up.")
    expect(
      rankingWords({
        ...DISCOVER,
        model_note: 'it chose 2; taste alone ranked the rest',
      }),
    ).toBe('Ranked by Gemini: it chose 2; taste alone ranked the rest.')
    expect(rankingWords({ ...DISCOVER, picks: [] })).toBeNull()
  })
})

describe('emptyWords', () => {
  it('says why a generate found nothing, else whether a batch was answered', () => {
    expect(emptyWords(DISCOVER, 'Nothing in the catalogue fits yet')).toBe(
      'Nothing to pick: Nothing in the catalogue fits yet.',
    )
    expect(emptyWords(DISCOVER, null)).toBe(
      'Nothing left to answer. Generate for more.',
    )
    expect(emptyWords({ ...DISCOVER, generated_at: null }, null)).toBe(
      'Nothing yet. Generate to read the sources.',
    )
  })
})

describe('AdminDiscover', () => {
  it('shows the picks with what they are based on and how they were ranked', async () => {
    stubApi()
    renderPage()
    const card = (
      await screen.findByRole('heading', { name: 'Pick a' })
    ).closest('article')
    expect(within(card).getByText('Based on: Hades')).toBeInTheDocument()
    expect(within(card).getByText('Like Hades: Pick a.')).toBeInTheDocument()
    expect(
      within(card).getByText('2021 · Nintendo Switch · Full game on cartridge'),
    ).toBeInTheDocument()
    expect(screen.getByText('Ranked by Gemini.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: copy.needsMatch })).toHaveAttribute(
      'href',
      '/admin/catalogue',
    )
  })

  it('says why the picks were ranked without the model', async () => {
    stubApi(
      {},
      {
        ...DISCOVER,
        ranked_by: 'template',
        model_note: "Gemini's daily quota is used up",
      },
    )
    renderPage()
    expect(
      await screen.findByText(
        "Ranked by taste alone: Gemini's daily quota is used up.",
      ),
    ).toBeInTheDocument()
  })

  it('generates with the defaults: balanced, any, the collection, no key cards', async () => {
    const calls = stubApi({
      'POST /api/recommendations/generate': () => ({
        ok: true,
        status: 200,
        json: async () => ({ count: 8, ranked_by: 'model', model_note: null }),
      }),
    })
    renderPage()
    await screen.findByRole('heading', { name: 'Pick a' })
    await userEvent.click(
      screen.getByRole('button', {
        name: "Generate — uses one of today's Gemini requests",
      }),
    )
    const post = calls.find((call) => call.method === 'POST')
    expect(JSON.parse(post.body)).toEqual({
      kind: 'discover',
      popularity: 'balanced',
      window: 'any',
      platforms: null,
      include_key_cards: false,
    })
    expect(await screen.findByRole('status')).toHaveTextContent('8 picks')
  })

  it('generates with the chosen mode, window, platforms and key cards', async () => {
    const calls = stubApi({
      'POST /api/recommendations/generate': () => ({
        ok: true,
        status: 200,
        json: async () => ({ count: 1, ranked_by: 'model', model_note: null }),
      }),
    })
    renderPage()
    await screen.findByRole('heading', { name: 'Pick a' })
    await userEvent.click(screen.getByRole('radio', { name: 'Deep' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Recent' }))
    await userEvent.click(screen.getByRole('button', { name: 'N64' }))
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }))
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Include Game-Key Cards' }),
    )
    expect(screen.getByRole('button', { name: 'N64' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: /^Generate/ }))
    const post = calls.find((call) => call.method === 'POST')
    expect(JSON.parse(post.body)).toEqual({
      kind: 'discover',
      popularity: 'deep',
      window: 'recent',
      platforms: [4, 130],
      include_key_cards: true,
    })
    expect(await screen.findByRole('status')).toHaveTextContent('1 pick')
  })

  it('Already own posts /own and takes the card away', async () => {
    const calls = stubApi({
      'POST /api/recommendations/a/own': () => ({
        ok: true,
        status: 201,
        json: async () => ({}),
      }),
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Already own Pick a' }),
    )
    expect(
      calls.some((call) => call.path === '/api/recommendations/a/own'),
    ).toBe(true)
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Pick a' })).toBeNull(),
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Added Pick a to the collection',
    )
  })

  it('shows a 409 as the answer it is and drops the card', async () => {
    stubApi({
      'POST /api/recommendations/b/want': () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: 'Already on your shelf' }),
      }),
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Want Pick b' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Pick b: Already on your shelf',
    )
    expect(screen.queryByRole('heading', { name: 'Pick b' })).toBeNull()
  })

  it('asks for a few ratings when finished games have none', async () => {
    stubApi({
      'GET /api/items': () => ({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'i1',
            type: 'game',
            title: 'Celeste',
            status: 'finished',
            rating: null,
          },
        ],
      }),
    })
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'Rate a few' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'Rating for Celeste' }),
    ).toBeInTheDocument()
  })

  it('says what an empty generation found', async () => {
    let listed = DISCOVER
    stubApi({
      'POST /api/recommendations/generate': () => {
        listed = { ...DISCOVER, picks: [], ranked_by: null, model_note: null }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            count: 0,
            ranked_by: 'template',
            model_note: 'Nothing in the catalogue fits yet',
          }),
        }
      },
      'GET /api/recommendations': () => ({
        ok: true,
        status: 200,
        json: async () => listed,
      }),
    })
    renderPage()
    await screen.findByRole('heading', { name: 'Pick a' })
    await userEvent.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(
      await screen.findByText(
        'Nothing to pick: Nothing in the catalogue fits yet.',
      ),
    ).toBeInTheDocument()
  })

  it('says nothing is left once every pick is answered', async () => {
    stubApi(
      {
        'POST /api/recommendations/a/skip': () => ({
          ok: true,
          status: 200,
          json: async () => ({}),
        }),
      },
      { ...DISCOVER, picks: [pick('a')] },
    )
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Skip Pick a' }),
    )
    expect(
      await screen.findByText('Nothing left to answer. Generate for more.'),
    ).toBeInTheDocument()
  })

  it('says it has not generated yet', async () => {
    stubApi({}, { ...DISCOVER, generated_at: null, picks: [] })
    renderPage()
    expect(
      await screen.findByText('Nothing yet. Generate to read the sources.'),
    ).toBeInTheDocument()
  })

  it('says when the ranking is not personal yet', async () => {
    stubApi({}, { ...DISCOVER, personalised: false })
    renderPage()
    expect(
      await screen.findByText(/Ranked by the community alone/),
    ).toBeInTheDocument()
  })

  it('Want says so and takes the card away', async () => {
    stubApi({
      'POST /api/recommendations/a/want': () => ({
        ok: true,
        status: 201,
        json: async () => ({}),
      }),
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Want Pick a' }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent('Wanted Pick a')
    expect(screen.queryByRole('heading', { name: 'Pick a' })).toBeNull()
  })

  it('after a rating, updates the note but never revives an answered pick', async () => {
    // The rating re-reads the note and invalidates the list: both are held.
    const held = []
    let reads = 0
    stubApi({
      'GET /api/recommendations': () => {
        reads += 1
        if (reads === 1)
          return {
            ok: true,
            status: 200,
            json: async () => ({ ...DISCOVER, personalised: false }),
          }
        // The re-reads after the rating: held until the answer is in.
        return new Promise((resolve) => {
          held.push(() =>
            resolve({ ok: true, status: 200, json: async () => DISCOVER }),
          )
        })
      },
      'GET /api/items': () => ({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'i1',
            type: 'game',
            title: 'Celeste',
            status: 'finished',
            rating: null,
          },
        ],
      }),
      'PATCH /api/items/i1': () => ({
        ok: true,
        status: 200,
        json: async () => ({}),
      }),
      'POST /api/recommendations/a/want': () => ({
        ok: true,
        status: 201,
        json: async () => ({}),
      }),
    })
    renderPage()
    expect(
      await screen.findByText(/Ranked by the community alone/),
    ).toBeInTheDocument()
    await userEvent.click(
      within(
        screen.getByRole('group', { name: 'Rating for Celeste' }),
      ).getByRole('radio', { name: 'Rate 9 out of 10' }),
    )
    await waitFor(() => expect(held.length).toBeGreaterThan(0))
    await userEvent.click(screen.getByRole('button', { name: 'Want Pick a' }))
    held.forEach((release) => release())
    await waitFor(() =>
      expect(screen.queryByText(/Ranked by the community alone/)).toBeNull(),
    )
    expect(screen.queryByRole('heading', { name: 'Pick a' })).toBeNull()
  })

  it('asks a signed-out visitor to sign in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })),
    )
    renderPage({ signedIn: false })
    expect(
      await screen.findByRole('link', { name: copy.signIn }),
    ).toHaveAttribute('href', '/admin')
  })

  it('reads the list again when signedIn flips to true', async () => {
    let signedIn = false
    const calls = stubApi({
      'GET /api/recommendations': () =>
        signedIn
          ? { ok: true, status: 200, json: async () => DISCOVER }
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
    expect(await screen.findByRole('heading', { name: 'Pick a' })).toBeVisible()
    expect(listReads()).toBe(before + 1)
  })

  it('says the read failed and reads again on Try again', async () => {
    let up = false
    stubApi({
      'GET /api/recommendations': async () => {
        if (!up) throw new TypeError('Failed to fetch')
        return { ok: true, status: 200, json: async () => DISCOVER }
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
      await screen.findByRole('heading', { name: copy.picks }),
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
        return { ok: true, status: 200, json: async () => DISCOVER }
      },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'Pick a' })
    await userEvent.click(
      screen.getByRole('button', {
        name: "Generate — uses one of today's Gemini requests",
      }),
    )
    await waitFor(() => expect(reads).toBe(2))
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: "Generate — uses one of today's Gemini requests",
        }),
      ).toBeEnabled(),
    )
    // The failed reload neither replaces the page nor the generate error.
    expect(screen.getByRole('heading', { name: 'Pick a' })).toBeInTheDocument()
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
    await screen.findByRole('heading', { name: 'Pick a' })
    await userEvent.click(
      screen.getByRole('button', {
        name: "Generate — uses one of today's Gemini requests",
      }),
    )
    await waitFor(() => expect(release).toBeTypeOf('function'))
    const before = fetch.mock.calls.length
    view.unmount()
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetch.mock.calls.length).toBe(before)
  })
})

describe('AdminDiscover keeps the shared items read fresh (#1082)', () => {
  const ok = () => ({ ok: true, status: 201, json: async () => ({}) })

  it('Already own invalidates', async () => {
    stubApi({ 'POST /api/recommendations/a/own': ok })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Already own Pick a' }),
    )
    await screen.findByText('Added Pick a to the collection')
    expect(watch.times()).toBe(1)
  })

  it('Want invalidates', async () => {
    stubApi({ 'POST /api/recommendations/a/want': ok })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Want Pick a' }),
    )
    await screen.findByText('Wanted Pick a')
    expect(watch.times()).toBe(1)
  })

  it('an answer landing after the page is gone still invalidates', async () => {
    let answer
    stubApi({
      'POST /api/recommendations/a/own': () =>
        new Promise((resolve) => {
          answer = () => resolve(ok())
        }),
    })
    const { client, unmount } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Already own Pick a' }),
    )
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    unmount()
    answer()
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a lost answer reply still invalidates', async () => {
    stubApi({
      'POST /api/recommendations/a/own': () => {
        throw new Error('offline')
      },
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Already own Pick a' }),
    )
    await screen.findByRole('alert')
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a refused answer does not invalidate', async () => {
    stubApi({
      'POST /api/recommendations/a/own': () => ({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'down' }),
      }),
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Already own Pick a' }),
    )
    await screen.findByRole('alert')
    expect(watch.times()).toBe(0)
  })
})
