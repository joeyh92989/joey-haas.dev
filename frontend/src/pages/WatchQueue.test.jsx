import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import WatchQueue from './WatchQueue.jsx'

function entry(id, over = {}) {
  return {
    id,
    position: id,
    kind: 'carry',
    media_type: 'movie',
    tmdb_id: 1000 + id,
    title: `Film ${id}`,
    year: 2007,
    poster_url: null,
    slots_used: 2,
    minutes: 79,
    season: null,
    episode: null,
    episodes: null,
    reason: 'Carry-over: stopped 40 minutes in',
    status: 'open',
    available: null,
    title_id: null,
    title_public: null,
    ...over,
  }
}

function queue(entries, over = {}) {
  return {
    built_at: '2026-12-15T06:42:00Z',
    slots_total: 3,
    slots_used: entries.reduce((n, e) => n + e.slots_used, 0),
    entries,
    ...over,
  }
}

const json = (body, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

/** A fake API: `routes` maps "METHOD /path" to a body or a function. */
function api(routes) {
  const calls = []
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method ?? 'GET'
    calls.push({ method, url, body: options.body && JSON.parse(options.body) })
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ')
      return m === method && url === p
    })
    if (!key) return json({ detail: `no route ${method} ${url}` }, 404)
    const route = routes[key]
    return typeof route === 'function' ? route(url, options) : json(route)
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

function renderPage() {
  return render(
    <MemoryRouter>
      <WatchQueue />
    </MemoryRouter>,
  )
}

const Q = '/api/watching/queue'
const RECHECK = `${Q}/recheck`
const SKIPPED = { ok: true, skipped: 'tmdb not configured', checked: 0 }

// jsdom has no showModal or modal close; these do what the tests need of them.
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

describe('WatchQueue', () => {
  it('shows the week: slot meter, built time, a row per entry, open slots', async () => {
    api({
      [`GET ${Q}`]: queue([
        entry(1, { title: 'Michael Clayton' }),
        entry(2, {
          kind: 'new',
          media_type: 'tv',
          title: 'Andor',
          slots_used: 1,
          season: 1,
          episode: 1,
          episodes: 1,
          reason: 'New pick: spy thriller',
        }),
      ]),
      [`POST ${RECHECK}`]: SKIPPED,
    })
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'This week' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Michael Clayton')).toBeInTheDocument()
    expect(screen.getByText('Andor')).toBeInTheDocument()
    expect(screen.getByText('3 of 3 used')).toBeInTheDocument()
    expect(
      screen.getByRole('img', { name: '3 of 3 slots used' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/^Built Dec 14/)).toBeInTheDocument()
    expect(screen.getByText('2 slots')).toBeInTheDocument()
    expect(screen.getByText('S1E1')).toBeInTheDocument()
    // A film has Stopped here; a show does not.
    expect(
      screen.getByRole('button', { name: 'Stopped here, Michael Clayton' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Stopped here, Andor' }),
    ).toBeNull()
  })

  it('says the queue builds Monday night when it is empty', async () => {
    api({
      [`GET ${Q}`]: queue([], { slots_used: 0, built_at: null }),
      [`POST ${RECHECK}`]: SKIPPED,
    })
    renderPage()
    expect(
      await screen.findByText('The queue builds Monday night.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'This week' })).toBeNull()
    expect(screen.getByText('0 of 3 used')).toBeInTheDocument()
  })

  it('credits TMDB and JustWatch, last', async () => {
    api({ [`GET ${Q}`]: queue([entry(1)]), [`POST ${RECHECK}`]: SKIPPED })
    renderPage()
    await screen.findByText('Film 1')
    const tmdb = screen.getByRole('link', { name: /TMDB API/ })
    const jw = screen.getByText('Streaming availability from JustWatch.')
    expect(jw.tagName).toBe('P')
    expect(jw.querySelector('a')).toBeNull()
    expect(
      tmdb.compareDocumentPosition(jw) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(jw.parentElement.lastElementChild).toBe(jw)
  })

  describe('re-check on open', () => {
    it('re-reads the queue after a re-check that looked', async () => {
      let reads = 0
      const calls = api({
        [`GET ${Q}`]: () => {
          reads += 1
          return json(
            queue([entry(1, { available: reads > 1 ? false : null })]),
          )
        },
        [`POST ${RECHECK}`]: { ok: true, checked: 1 },
      })
      renderPage()
      expect(
        await screen.findByText('No longer on your services'),
      ).toBeInTheDocument()
      expect(calls.filter((c) => c.url === RECHECK)).toHaveLength(1)
    })

    it('stays silent when TMDB is not set', async () => {
      const calls = api({
        [`GET ${Q}`]: queue([entry(1)]),
        [`POST ${RECHECK}`]: SKIPPED,
      })
      renderPage()
      await screen.findByText('Film 1')
      await waitFor(() =>
        expect(calls.some((c) => c.url === RECHECK)).toBe(true),
      )
      expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1)
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('stays silent when the re-check fails', async () => {
      const calls = api({
        [`GET ${Q}`]: queue([entry(1)]),
        [`POST ${RECHECK}`]: () => json({ detail: 'boom' }, 500),
      })
      renderPage()
      await screen.findByText('Film 1')
      await waitFor(() =>
        expect(calls.some((c) => c.url === RECHECK)).toBe(true),
      )
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByText('Film 1')).toBeInTheDocument()
    })

    it('stays silent when the re-check cannot be reached', async () => {
      api({
        [`GET ${Q}`]: queue([entry(1)]),
        [`POST ${RECHECK}`]: () => Promise.reject(new TypeError('offline')),
      })
      renderPage()
      await screen.findByText('Film 1')
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })

  it('shows the read error with Try again when the queue will not load', async () => {
    api({ [`GET ${Q}`]: () => json({ detail: 'down' }, 500) })
    renderPage()
    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
  })

  describe('the unavailable state', () => {
    async function gone() {
      const calls = api({
        [`GET ${Q}`]: queue([
          entry(1, { title: 'Michael Clayton', available: false }),
        ]),
        [`POST ${RECHECK}`]: SKIPPED,
      })
      renderPage()
      await screen.findByText('Michael Clayton')
      return calls
    }

    it('names it, keeps progress, leads with Swap and drops Stopped here', async () => {
      await gone()
      expect(screen.getByText('No longer on your services')).toBeInTheDocument()
      expect(screen.getByText(/progress is kept/i)).toBeInTheDocument()
      const buttons = screen
        .getAllByRole('button')
        .map((b) => b.textContent)
        .filter(Boolean)
      expect(buttons.slice(0, 2)).toEqual(['Swap', 'Watched'])
      expect(screen.queryByRole('button', { name: /Stopped here/ })).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Not this week, Michael Clayton' }),
      ).toBeInTheDocument()
    })

    it('is not shown for an entry that was never checked', async () => {
      api({
        [`GET ${Q}`]: queue([entry(1, { available: null })]),
        [`POST ${RECHECK}`]: SKIPPED,
      })
      renderPage()
      await screen.findByText('Film 1')
      expect(screen.queryByText('No longer on your services')).toBeNull()
    })
  })

  describe('Wrap up', () => {
    async function open(user, extra = {}) {
      const calls = api({
        [`GET ${Q}`]: queue([entry(5, { title: 'Michael Clayton' })]),
        [`POST ${RECHECK}`]: SKIPPED,
        [`POST ${Q}/5/watched`]: { ok: true },
        ...extra,
      })
      renderPage()
      await user.click(
        await screen.findByRole('button', { name: 'Watched Michael Clayton' }),
      )
      const dialog = await screen.findByRole('dialog', { name: 'Wrap up' })
      return { calls, dialog }
    }

    it('saves the date, a rating and a note, then says so', async () => {
      const user = userEvent.setup()
      const { calls, dialog } = await open(user)
      const sheet = within(dialog)
      await user.clear(sheet.getByLabelText('Date'))
      await user.type(sheet.getByLabelText('Date'), '2026-12-12')
      await user.click(sheet.getByRole('radio', { name: '8' }))
      await user.type(sheet.getByLabelText(/Note/), ' Tight. ')
      await user.click(sheet.getByRole('button', { name: 'Save' }))
      await screen.findByText(
        /^Saved\. Michael Clayton \(2007\), watched Dec 12, 8\/10\./,
      )
      expect(calls.find((c) => c.url === `${Q}/5/watched`).body).toEqual({
        watched_on: '2026-12-12',
        rating: 8,
        note: 'Tight.',
      })
      // The queue is read again after the save.
      expect(calls.filter((c) => c.method === 'GET').length).toBeGreaterThan(1)
    })

    it('sends only the date when nothing else is given', async () => {
      const user = userEvent.setup()
      const { calls, dialog } = await open(user)
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))
      await screen.findByText(/^Saved\./)
      const body = calls.find((c) => c.url === `${Q}/5/watched`).body
      expect(Object.keys(body)).toEqual(['watched_on'])
    })

    it('keeps the sheet open and shows a refusal', async () => {
      const user = userEvent.setup()
      const { dialog } = await open(user, {
        [`POST ${Q}/5/watched`]: () => json({ detail: 'Already logged.' }, 422),
      })
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Already logged.',
      )
    })

    it('cancels without a call', async () => {
      const user = userEvent.setup()
      const { calls, dialog } = await open(user)
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Wrap up' })).toBeNull(),
      )
      expect(calls.some((c) => c.url.endsWith('/watched'))).toBe(false)
    })
  })

  describe('Stopped here', () => {
    async function open(user, extra = {}) {
      const calls = api({
        [`GET ${Q}`]: queue([entry(5, { title: 'Michael Clayton' })]),
        [`POST ${RECHECK}`]: SKIPPED,
        [`POST ${Q}/5/stopped`]: { ok: true },
        ...extra,
      })
      renderPage()
      await user.click(
        await screen.findByRole('button', {
          name: 'Stopped here, Michael Clayton',
        }),
      )
      return calls
    }

    it('keeps Save off until the minutes are whole and above zero', async () => {
      const user = userEvent.setup()
      await open(user)
      const field = screen.getByRole('spinbutton')
      const save = screen.getByRole('button', { name: 'Save' })
      expect(save).toBeDisabled()
      await user.type(field, '0')
      expect(save).toBeDisabled()
      expect(screen.getByText(/whole number/)).toBeInTheDocument()
      await user.clear(field)
      await user.type(field, '4.5')
      expect(save).toBeDisabled()
      await user.clear(field)
      await user.type(field, '40')
      expect(save).toBeEnabled()
    })

    it('posts the minutes and says so', async () => {
      const user = userEvent.setup()
      const calls = await open(user)
      await user.type(screen.getByRole('spinbutton'), '40')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText(
        'Saved. Michael Clayton (2007), stopped 40 min in.',
      )
      expect(calls.find((c) => c.url === `${Q}/5/stopped`).body).toEqual({
        minutes_in: 40,
      })
    })

    it('shows a refusal in the row and stays open', async () => {
      const user = userEvent.setup()
      await open(user, {
        [`POST ${Q}/5/stopped`]: () => json({ detail: 'Not a film.' }, 422),
      })
      await user.type(screen.getByRole('spinbutton'), '40')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Not a film.')
      expect(screen.getByRole('spinbutton')).toBeInTheDocument()
    })

    it('cancels back to the actions', async () => {
      const user = userEvent.setup()
      await open(user)
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('spinbutton')).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Watched Michael Clayton' }),
      ).toBeInTheDocument()
    })
  })

  describe('Swap and Not this week', () => {
    it('swaps and names the new pick', async () => {
      const user = userEvent.setup()
      let swapped = false
      const calls = api({
        [`GET ${Q}`]: () =>
          json(
            queue([
              swapped
                ? entry(9, { position: 1, title: 'The Conversation' })
                : entry(1, { title: 'Michael Clayton' }),
            ]),
          ),
        [`POST ${RECHECK}`]: SKIPPED,
        [`POST ${Q}/1/swap`]: () => {
          swapped = true
          return json({ ok: true })
        },
      })
      renderPage()
      await user.click(
        await screen.findByRole('button', { name: 'Swap Michael Clayton' }),
      )
      await screen.findByText(
        'Swapped. Michael Clayton is out, The Conversation is in.',
      )
      expect(calls.some((c) => c.url === `${Q}/1/swap`)).toBe(true)
      expect(screen.getByText('The Conversation')).toBeInTheDocument()
    })

    it('after a 409 shows the reason and turns Swap off', async () => {
      const user = userEvent.setup()
      api({
        [`GET ${Q}`]: queue([entry(1, { title: 'Michael Clayton' })]),
        [`POST ${RECHECK}`]: SKIPPED,
        [`POST ${Q}/1/swap`]: () =>
          json({ detail: 'No other pick fits two slots.' }, 409),
      })
      renderPage()
      await user.click(
        await screen.findByRole('button', { name: 'Swap Michael Clayton' }),
      )
      expect(
        await screen.findByText('Swap is off: No other pick fits two slots.'),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Swap Michael Clayton' }),
      ).toBeDisabled()
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('after a no-longer-open 409 reloads the queue and keeps Swap on', async () => {
      const user = userEvent.setup()
      let reads = 0
      api({
        [`GET ${Q}`]: () => {
          reads += 1
          return json(queue([entry(1, { title: 'Michael Clayton' })]))
        },
        [`POST ${RECHECK}`]: SKIPPED,
        [`POST ${Q}/1/swap`]: () =>
          json({ detail: 'This entry is no longer open.' }, 409),
      })
      renderPage()
      await user.click(
        await screen.findByRole('button', { name: 'Swap Michael Clayton' }),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This entry is no longer open.',
      )
      expect(reads).toBe(2)
      expect(
        screen.getByRole('button', { name: 'Swap Michael Clayton' }),
      ).toBeEnabled()
    })

    it('drops an entry for the week and counts the open slots', async () => {
      const user = userEvent.setup()
      let skipped = false
      const calls = api({
        [`GET ${Q}`]: () =>
          json(
            skipped
              ? queue([], { slots_used: 0 })
              : queue([entry(1, { title: 'Michael Clayton' })]),
          ),
        [`POST ${RECHECK}`]: SKIPPED,
        [`POST ${Q}/1/skip`]: () => {
          skipped = true
          return json({ ok: true })
        },
      })
      renderPage()
      await user.click(
        await screen.findByRole('button', {
          name: 'Not this week, Michael Clayton',
        }),
      )
      await screen.findByText('Not this week: Michael Clayton. 3 slots open.')
      expect(calls.some((c) => c.url === `${Q}/1/skip`)).toBe(true)
    })

    it('shows a failed action as an alert', async () => {
      const user = userEvent.setup()
      api({
        [`GET ${Q}`]: queue([entry(1, { title: 'Michael Clayton' })]),
        [`POST ${RECHECK}`]: SKIPPED,
        [`POST ${Q}/1/skip`]: () => json({ detail: 'Not open.' }, 500),
      })
      renderPage()
      await user.click(
        await screen.findByRole('button', {
          name: 'Not this week, Michael Clayton',
        }),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent('Not open.')
    })
  })

  it('shows a watched entry with its pill and no actions', async () => {
    api({
      [`GET ${Q}`]: queue([
        entry(1, { title: 'Michael Clayton', status: 'watched' }),
        entry(2, { title: 'Andor', status: 'stopped' }),
      ]),
      [`POST ${RECHECK}`]: SKIPPED,
    })
    renderPage()
    await screen.findByText('Michael Clayton')
    expect(screen.getByText('Watched')).toBeInTheDocument()
    expect(screen.getByText('Stopped')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Swap/ })).toBeNull()
  })

  it('says "not on any of your services" and never "left streaming"', async () => {
    api({
      [`GET ${Q}`]: queue([entry(1, { available: false })]),
      [`POST ${RECHECK}`]: SKIPPED,
    })
    const { container } = renderPage()
    await screen.findByText('No longer on your services')
    expect(container).toHaveTextContent(/not on any of your services/)
    expect(container).not.toHaveTextContent(/left streaming/i)
  })

  describe('title visibility', () => {
    const TITLE = '/api/watch/titles/7'

    async function logged(over = {}, routes = {}) {
      const calls = api({
        [`GET ${Q}`]: queue([
          entry(1, {
            title: 'Michael Clayton',
            status: 'watched',
            title_id: '7',
            title_public: false,
            ...over,
          }),
        ]),
        [`POST ${RECHECK}`]: SKIPPED,
        ...routes,
      })
      renderPage()
      await screen.findByText('Michael Clayton')
      return calls
    }

    it('shows nothing when there is no log title yet', async () => {
      api({
        [`GET ${Q}`]: queue([entry(1, { title: 'Michael Clayton' })]),
        [`POST ${RECHECK}`]: SKIPPED,
      })
      renderPage()
      await screen.findByText('Michael Clayton')
      expect(screen.queryByRole('button', { name: /Make p/ })).toBeNull()
      expect(screen.queryByText('Private')).toBeNull()
      expect(screen.queryByText('Public')).toBeNull()
    })

    it('shows Private and Make public for a private title, without changing it', async () => {
      const calls = await logged()
      expect(screen.getByText('Private')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Make public, Michael Clayton' }),
      ).toHaveTextContent('Make public')
      expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
    })

    it('shows Public and Make private for a public title', async () => {
      await logged({ title_public: true })
      expect(screen.getByText('Public')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Make private, Michael Clayton' }),
      ).toBeInTheDocument()
    })

    it('also shows on an open carry-over row that has a title', async () => {
      await logged({ status: 'open' })
      expect(
        screen.getByRole('button', { name: 'Make public, Michael Clayton' }),
      ).toBeInTheDocument()
    })

    it('PATCHes is_public true on click and flips the state', async () => {
      const user = userEvent.setup()
      const calls = await logged(
        {},
        {
          [`PATCH ${TITLE}`]: {
            id: '7',
            is_public: true,
            hidden_by_item: false,
          },
        },
      )
      await user.click(
        screen.getByRole('button', { name: 'Make public, Michael Clayton' }),
      )
      expect(
        await screen.findByRole('button', {
          name: 'Make private, Michael Clayton',
        }),
      ).toBeInTheDocument()
      expect(screen.getByText('Public')).toBeInTheDocument()
      const patch = calls.find((c) => c.method === 'PATCH')
      expect(patch.body).toEqual({ is_public: true })
      expect(screen.queryByText(/Still hidden/)).toBeNull()
    })

    it('PATCHes is_public false for Make private', async () => {
      const user = userEvent.setup()
      const calls = await logged(
        { title_public: true },
        {
          [`PATCH ${TITLE}`]: {
            id: '7',
            is_public: false,
            hidden_by_item: false,
          },
        },
      )
      await user.click(
        screen.getByRole('button', { name: 'Make private, Michael Clayton' }),
      )
      expect(await screen.findByText('Private')).toBeInTheDocument()
      expect(calls.find((c) => c.method === 'PATCH').body).toEqual({
        is_public: false,
      })
    })

    it('is disabled while the request is out', async () => {
      const user = userEvent.setup()
      let release
      await logged(
        {},
        {
          [`PATCH ${TITLE}`]: () =>
            new Promise((resolve) => {
              release = () =>
                resolve(
                  new Response(
                    JSON.stringify({ is_public: true, hidden_by_item: false }),
                  ),
                )
            }),
        },
      )
      const button = screen.getByRole('button', {
        name: 'Make public, Michael Clayton',
      })
      await user.click(button)
      expect(button).toBeDisabled()
      release()
      await screen.findByRole('button', { name: /Make private/ })
    })

    it('shows the error and keeps the state when the change fails', async () => {
      const user = userEvent.setup()
      await logged(
        {},
        { [`PATCH ${TITLE}`]: () => json({ detail: 'Not saved.' }, 500) },
      )
      await user.click(
        screen.getByRole('button', { name: 'Make public, Michael Clayton' }),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(/\S/)
      expect(screen.getByText('Private')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Make public, Michael Clayton' }),
      ).toBeEnabled()
    })

    it('notes that a public title is still hidden by a private disc', async () => {
      const user = userEvent.setup()
      await logged(
        {},
        {
          [`PATCH ${TITLE}`]: {
            id: '7',
            is_public: true,
            hidden_by_item: true,
          },
        },
      )
      await user.click(
        screen.getByRole('button', { name: 'Make public, Michael Clayton' }),
      )
      expect(
        await screen.findByText('Still hidden: its disc is private.'),
      ).toBeInTheDocument()
    })
  })

  it('has no serious accessibility violations', async () => {
    api({
      [`GET ${Q}`]: queue([
        entry(1, { title: 'Michael Clayton', available: false }),
        entry(2, {
          title: 'Andor',
          kind: 'new',
          media_type: 'tv',
          slots_used: 1,
        }),
      ]),
      [`POST ${RECHECK}`]: SKIPPED,
    })
    const { container } = renderPage()
    await screen.findByText('Michael Clayton')
    expect(await axeViolations(container)).toEqual([])
  })
})
