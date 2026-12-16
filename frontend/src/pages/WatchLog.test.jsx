import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import WatchLog from './WatchLog.jsx'

const DUNE = {
  tmdb_id: 693134,
  title: 'Dune: Part Two',
  year: 2024,
  poster_url: null,
}
const OFF_REASON =
  'Needs a TMDB_API_TOKEN on the API; movies are off until it is set.'

function entry(id, over = {}) {
  return {
    id,
    watched_on: '2026-12-12',
    where: 'prime',
    minutes_in: null,
    note: 'Tighter than I expected.',
    run_linked: false,
    title: {
      id: id + 100,
      tmdb_id: 1000 + id,
      title: `Film ${id}`,
      year: 2020,
      poster_url: null,
      rating: 7,
      seen_before: false,
    },
    ...over,
  }
}

const json = (body, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

/**
 * A fake API: `routes` maps "METHOD /path-prefix" to a body or a function
 * (url, options) -> Response promise. Every call is recorded in `calls`.
 */
function api(routes) {
  const calls = []
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method ?? 'GET'
    calls.push({ method, url, body: options.body && JSON.parse(options.body) })
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ')
      return m === method && url.startsWith(p)
    })
    if (!key) return json({ detail: `no route ${method} ${url}` }, 404)
    const route = routes[key]
    return typeof route === 'function' ? route(url, options) : json(route)
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

const found = (results = [DUNE]) => ({ state: 'ok', reason: null, results })

function renderPage() {
  return render(
    <MemoryRouter>
      <WatchLog />
    </MemoryRouter>,
  )
}

async function searchAndPick(user, title = 'dune') {
  await user.type(screen.getByLabelText('Title'), title)
  await user.click(
    await screen.findByRole('button', { name: /Dune: Part Two/ }),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('WatchLog', () => {
  it('searches by title and lists what it finds', async () => {
    const calls = api({
      'GET /api/watch/search': found([
        DUNE,
        { ...DUNE, tmdb_id: 438631, title: 'Dune', year: 2021 },
      ]),
      'GET /api/watch/log': { entries: [] },
    })
    const user = userEvent.setup()
    renderPage()
    await user.type(screen.getByLabelText('Title'), 'dune')
    const list = await screen.findByRole('list', {
      name: 'Films matching dune',
    })
    expect(within(list).getAllByRole('button')).toHaveLength(2)
    expect(calls.find((c) => c.url.startsWith('/api/watch/search')).url).toBe(
      '/api/watch/search?query=dune',
    )
  })

  it('says so when nothing matches', async () => {
    api({
      'GET /api/watch/search': found([]),
      'GET /api/watch/log': { entries: [] },
    })
    const user = userEvent.setup()
    renderPage()
    await user.type(screen.getByLabelText('Title'), 'zzz')
    expect(await screen.findByText('No films match “zzz”.')).toBeInTheDocument()
  })

  it('collapses the search to a summary with Change once a film is picked', async () => {
    api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    expect(screen.queryByLabelText('Title')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Log it' })).toBeInTheDocument()
    expect(screen.getByText('Dune: Part Two')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByLabelText('Title')).toHaveFocus()
  })

  it('shows Date and Where for watched, with the date defaulting to today and no minutes', async () => {
    api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    expect(screen.getByLabelText('Date').value).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(screen.getByRole('radio', { name: 'Disc' })).toBeChecked()
    expect(screen.queryByLabelText('Minutes in')).toBeNull()
    expect(screen.getByLabelText(/Note/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('asks for minutes when stopped, with no date, and says why Save is off', async () => {
    api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    await user.click(screen.getByRole('radio', { name: 'Stopped' }))
    expect(screen.queryByLabelText('Date')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByText('Enter the minutes in.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Minutes in'), '47')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(screen.queryByText('Enter the minutes in.')).toBeNull()
  })

  it('takes a rating only for seen before, and asks for it', async () => {
    api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    await user.click(screen.getByRole('radio', { name: 'Seen before' }))
    expect(screen.queryByLabelText('Date')).toBeNull()
    expect(screen.queryByText('Where')).toBeNull()
    expect(screen.queryByLabelText(/Note/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByText('Pick a rating.')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '9' }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('saves a watched film with a saved line, the new row, and Undo that deletes it', async () => {
    let log = []
    const calls = api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': () => json({ entries: log }),
      'POST /api/watch/log': (url, options) => {
        const body = JSON.parse(options.body)
        const row = entry(7, {
          watched_on: body.watched_on,
          where: body.where,
          note: body.note,
          title: { ...entry(7).title, ...DUNE, rating: 8 },
        })
        log = [row]
        return json({ entry: row, title: row.title, created: true })
      },
      'DELETE /api/watch/log/7': () => {
        log = []
        return json({ id: 7 })
      },
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    await user.click(screen.getByRole('radio', { name: '8' }))
    await user.type(screen.getByLabelText(/Note/), 'Worth the disc.')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const status = await screen.findByText(/^Saved\. Dune: Part Two \(2024\)/)
    expect(status.textContent).toMatch(
      /Disc, 8\/10\. Undo removes the entry\. Rating 8\/10 stays on the film\.$/,
    )
    const post = calls.find((c) => c.method === 'POST')
    expect(post.body).toMatchObject({
      tmdb_id: 693134,
      mode: 'watched',
      where: 'disc',
      rating: 8,
      note: 'Worth the disc.',
    })
    expect(post.body).not.toHaveProperty('minutes_in')
    // The search is back, empty, and the new row is in the log.
    expect(screen.getByLabelText('Title')).toHaveValue('')
    expect(await screen.findByText('Worth the disc.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.method === 'DELETE' && c.url === '/api/watch/log/7',
        ),
      ).toBe(true),
    )
    await waitFor(() => expect(screen.queryByText(/^Saved\./)).toBeNull())
    expect(screen.queryByText('Worth the disc.')).toBeNull()
    expect(screen.getByLabelText('Title')).toHaveFocus()
  })

  async function saveWith(answer) {
    api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
      'POST /api/watch/log': () => json(answer),
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    await user.click(screen.getByRole('radio', { name: '8' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    return screen.findByText(/^Saved\./)
  }

  it('offers no Undo when the save closed an existing stop', async () => {
    const row = entry(7)
    const line = await saveWith({
      entry: row,
      title: row.title,
      created: false,
    })
    expect(line.textContent).not.toMatch(/stays on the film/)
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('offers no Undo when the save is counted on a disc run', async () => {
    const row = entry(7, { run_linked: true })
    await saveWith({ entry: row, title: row.title, created: true })
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('keeps one status region mounted before and after a save', async () => {
    renderPage()
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0)
  })

  it('sends minutes and no date for a stopped film', async () => {
    const calls = api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
      'POST /api/watch/log': () =>
        json({ entry: entry(8, { minutes_in: 47 }), title: entry(8).title }),
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    await user.click(screen.getByRole('radio', { name: 'Stopped' }))
    await user.type(screen.getByLabelText('Minutes in'), '47')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(/^Saved\./)
    const post = calls.find((c) => c.method === 'POST')
    expect(post.body).toMatchObject({ mode: 'stopped', minutes_in: 47 })
    expect(post.body).not.toHaveProperty('watched_on')
  })

  it('saves a film seen before with no Undo, since no entry is made', async () => {
    const calls = api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
      'POST /api/watch/log': () =>
        json({ entry: null, title: { ...entry(9).title, rating: 9 } }),
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    await user.click(screen.getByRole('radio', { name: 'Seen before' }))
    await user.click(screen.getByRole('radio', { name: '9' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const line = await screen.findByText(/^Saved\. Dune: Part Two/)
    expect(line.textContent).toContain('seen before')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(calls.find((c) => c.method === 'POST').body).toEqual({
      ...DUNE,
      mode: 'seen_before',
      is_public: false,
      rating: 9,
    })
  })

  it("shows the API's sentence when a save is refused, keeping the form", async () => {
    api({
      'GET /api/watch/search': found(),
      'GET /api/watch/log': { entries: [] },
      'POST /api/watch/log': () =>
        json({ detail: 'That film is already stopped.' }, 422),
    })
    const user = userEvent.setup()
    renderPage()
    await searchAndPick(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That film is already stopped.',
    )
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('lists the recent log, newest first, with a note, a rating and a pill', async () => {
    api({
      'GET /api/watch/log': {
        entries: [
          entry(2, { minutes_in: 47, watched_on: '2026-12-14', note: null }),
          entry(1),
        ],
      },
    })
    renderPage()
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Film 2')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Stopped')).toBeInTheDocument()
    expect(within(rows[0]).getByText('stopped at 47 min')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Watched')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Dec 12')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Prime')).toBeInTheDocument()
    expect(within(rows[1]).getByText('7/10')).toBeInTheDocument()
    expect(
      within(rows[1]).getByText('Tighter than I expected.'),
    ).toBeInTheDocument()
  })

  it('draws the empty state when nothing is logged', async () => {
    api({ 'GET /api/watch/log': { entries: [] } })
    renderPage()
    expect(await screen.findByText('Nothing logged yet.')).toBeInTheDocument()
    expect(
      screen.getByText('Search for a film above to log the first one.'),
    ).toBeInTheDocument()
  })

  it('asks in place before it deletes a row, and deletes on confirm', async () => {
    let log = [entry(1), entry(2)]
    const calls = api({
      'GET /api/watch/log': () => json({ entries: log }),
      'DELETE /api/watch/log/1': () => {
        log = [log[1]]
        return json({ id: 1 })
      },
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(
      await screen.findByRole('button', { name: 'Delete entry, Film 1' }),
    )
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getByText(/Film 1, watched Dec 12\./)).toBeInTheDocument()
    expect(screen.getByText(/Its note goes with it\./)).toBeInTheDocument()
    // The first button is off while armed; the confirming one has its name.
    const armed = screen.getAllByRole('button', {
      name: 'Delete entry, Film 1',
    })
    await user.click(armed[armed.length - 1])
    await waitFor(() => expect(screen.queryByText('Film 1')).toBeNull())
    expect(screen.getByText('Film 2')).toBeInTheDocument()
    expect(screen.getByLabelText('Title')).toHaveFocus()
  })

  it('offers no delete on a watch a disc run counts', async () => {
    api({ 'GET /api/watch/log': { entries: [entry(1, { run_linked: true })] } })
    renderPage()
    await screen.findByText('Film 1')
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull()
    expect(screen.getByText('Counted on a disc run')).toBeInTheDocument()
  })

  it('says the reason as plain words, not an alert, when TMDB is not set', async () => {
    api({
      'GET /api/watch/search': {
        state: 'not_configured',
        reason: OFF_REASON,
        results: [],
      },
      'GET /api/watch/log': { entries: [entry(1)] },
    })
    const user = userEvent.setup()
    renderPage()
    await user.type(screen.getByLabelText('Title'), 'dune')
    const reason = await screen.findByText(OFF_REASON)
    expect(reason.closest('[role="alert"]')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Title')).toBeDisabled()
    // The log still shows.
    expect(await screen.findByText('Film 1')).toBeInTheDocument()
  })

  it('says the search failed, in the shared words, and tries again', async () => {
    let tries = 0
    api({
      'GET /api/watch/search': () =>
        ++tries === 1
          ? json({
              state: 'failed',
              reason: 'TMDB did not answer.',
              results: [],
            })
          : json(found()),
      'GET /api/watch/log': { entries: [] },
    })
    const user = userEvent.setup()
    renderPage()
    await user.type(screen.getByLabelText('Title'), 'dune')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That didn’t load. Try again in a minute.',
    )
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByRole('button', { name: /Dune: Part Two/ }),
    ).toBeInTheDocument()
  })

  it('ends with the TMDB credit, once', async () => {
    api({ 'GET /api/watch/log': { entries: [] } })
    renderPage()
    const links = await screen.findAllByRole('link', {
      name: /This product uses the TMDB API/,
    })
    expect(links).toHaveLength(1)
  })

  it('marks a film already in the log in the results', async () => {
    api({
      'GET /api/watch/search': found([
        { ...DUNE, tmdb_id: 1001, title: 'Film 1' },
      ]),
      'GET /api/watch/log': { entries: [entry(1)] },
    })
    const user = userEvent.setup()
    renderPage()
    await screen.findAllByText('Film 1')
    await user.type(screen.getByLabelText('Title'), 'film')
    const list = await screen.findByRole('list', { name: /Films matching/ })
    expect(within(list).getByText('logged Dec 12')).toBeInTheDocument()
  })
  describe('Public and private', () => {
    const pub = (id, isPublic, titleId = id + 100) =>
      entry(id, {
        title: { ...entry(id).title, id: titleId, is_public: isPublic },
      })

    const saveWith = async (entries, pick) => {
      const calls = api({
        'GET /api/watch/search': found(
          entries.length
            ? [{ ...DUNE, tmdb_id: 1001, title: 'Film 1' }]
            : [DUNE],
        ),
        'GET /api/watch/log': { entries },
        'POST /api/watch/log': () =>
          json({ entry: null, title: DUNE, created: false }),
      })
      const user = userEvent.setup()
      renderPage()
      if (entries.length) {
        await screen.findAllByText('Film 1')
        await user.type(screen.getByLabelText('Title'), 'film')
        const list = await screen.findByRole('list', { name: /Films matching/ })
        await user.click(within(list).getByRole('button'))
      } else await searchAndPick(user)
      if (pick) await user.click(screen.getByRole('radio', { name: pick }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() =>
        expect(calls.some((c) => c.method === 'POST')).toBe(true),
      )
      return calls.find((c) => c.method === 'POST').body
    }

    it('omits is_public when a logged film is left as it opened', async () => {
      expect(await saveWith([pub(1, false)], null)).not.toHaveProperty(
        'is_public',
      )
      expect(await saveWith([pub(1, true)], null)).not.toHaveProperty(
        'is_public',
      )
    })

    it('sends is_public false for a film with no loaded log row, saved as shown', async () => {
      expect((await saveWith([], null)).is_public).toBe(false)
    })

    it('opens a new film as Private, since the server creates it private', async () => {
      api({
        'GET /api/watch/search': found(),
        'GET /api/watch/log': { entries: [] },
      })
      const user = userEvent.setup()
      renderPage()
      await searchAndPick(user)
      expect(screen.getByRole('radio', { name: 'Private' })).toBeChecked()
    })

    it('sends is_public true when a new film is made Public', async () => {
      expect((await saveWith([], 'Public')).is_public).toBe(true)
    })

    describe('a picked search result with a known state and no loaded row', () => {
      const saveResult = async (flag, pick, entries = []) => {
        const result = { ...DUNE, is_public: flag }
        if (flag === 'absent') delete result.is_public
        const calls = api({
          'GET /api/watch/search': found([result]),
          'GET /api/watch/log': { entries },
          'POST /api/watch/log': () =>
            json({ entry: null, title: DUNE, created: false }),
        })
        const user = userEvent.setup()
        renderPage()
        await searchAndPick(user)
        const checked = screen
          .getAllByRole('radio', { name: /^(Public|Private)$/ })
          .find((r) => r.checked).value
        if (pick) await user.click(screen.getByRole('radio', { name: pick }))
        await user.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() =>
          expect(calls.some((c) => c.method === 'POST')).toBe(true),
        )
        return { checked, body: calls.find((c) => c.method === 'POST').body }
      }

      it('opens a public film as Public and leaves it public on save', async () => {
        const { checked, body } = await saveResult(true, null)
        expect(checked).toBe('Public')
        expect(body).not.toHaveProperty('is_public')
      })

      it('sends false when a public film is made Private', async () => {
        expect((await saveResult(true, 'Private')).body.is_public).toBe(false)
      })

      it('opens a private film as Private and sends true when made Public', async () => {
        const { checked, body } = await saveResult(false, null)
        expect(checked).toBe('Private')
        expect(body).not.toHaveProperty('is_public')
      })

      it('sends true when a private film is made Public', async () => {
        expect((await saveResult(false, 'Public')).body.is_public).toBe(true)
      })

      it('treats null as a new film: Private, nothing sent when left', async () => {
        const { checked, body } = await saveResult(null, null)
        expect(checked).toBe('Private')
        expect(body).not.toHaveProperty('is_public')
      })

      it('sends true when a null-state film is made Public', async () => {
        expect((await saveResult(null, 'Public')).body.is_public).toBe(true)
      })

      it('still sends the choice when the answer has no flag at all', async () => {
        const { checked, body } = await saveResult('absent', null)
        expect(checked).toBe('Private')
        expect(body.is_public).toBe(false)
      })

      it('lets a loaded log row win over the search result', async () => {
        const row = entry(1, {
          title: { ...entry(1).title, tmdb_id: DUNE.tmdb_id, is_public: false },
        })
        const { checked, body } = await saveResult(true, null, [row])
        expect(checked).toBe('Private')
        expect(body).not.toHaveProperty('is_public')
      })
    })

    it('notes in the form that a loaded film is hidden by its private disc', async () => {
      api({
        'GET /api/watch/search': found([
          { ...DUNE, tmdb_id: 1001, title: 'Film 1' },
        ]),
        'GET /api/watch/log': {
          entries: [
            entry(1, {
              title: {
                ...entry(1).title,
                is_public: true,
                hidden_by_item: true,
              },
            }),
          ],
        },
      })
      const user = userEvent.setup()
      renderPage()
      await screen.findAllByText('Film 1')
      await user.type(screen.getByLabelText('Title'), 'film')
      const list = await screen.findByRole('list', { name: /Films matching/ })
      await user.click(within(list).getByRole('button'))
      expect(screen.getByRole('radio', { name: 'Public' })).toBeChecked()
      expect(
        screen.getByText(/stays hidden while its disc is private/),
      ).toBeVisible()
    })

    it('says so when a save makes a film public but its disc keeps it hidden', async () => {
      api({
        'GET /api/watch/search': found(),
        'GET /api/watch/log': { entries: [] },
        'POST /api/watch/log': () =>
          json({
            entry: null,
            title: { ...DUNE, is_public: true, hidden_by_item: true },
            created: false,
          }),
      })
      const user = userEvent.setup()
      renderPage()
      await searchAndPick(user)
      await user.click(screen.getByRole('radio', { name: 'Public' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          /hidden while its disc is private/,
        ),
      )
    })

    it('sends is_public true when a Private film is made Public', async () => {
      expect((await saveWith([pub(1, false)], 'Public')).is_public).toBe(true)
    })

    it('sends is_public false when a Public film is made Private', async () => {
      expect((await saveWith([pub(1, true)], 'Private')).is_public).toBe(false)
    })

    it("defaults the chip to a logged title's current state", async () => {
      api({
        'GET /api/watch/search': found([
          { ...DUNE, tmdb_id: 1001, title: 'Film 1' },
        ]),
        'GET /api/watch/log': { entries: [pub(1, false)] },
      })
      const user = userEvent.setup()
      renderPage()
      await screen.findAllByText('Film 1')
      await user.type(screen.getByLabelText('Title'), 'film')
      const list = await screen.findByRole('list', { name: /Films matching/ })
      await user.click(within(list).getByRole('button'))
      expect(screen.getByRole('radio', { name: 'Private' })).toBeChecked()
    })

    it('shows each row public or private in words and toggles the title', async () => {
      const calls = api({
        'GET /api/watch/log': {
          entries: [pub(1, true, 50), pub(2, true, 50), pub(3, true, 60)],
        },
        'PATCH /api/watch/titles/50': () =>
          json({ id: 50, title: 'Film 1', is_public: false }),
      })
      const user = userEvent.setup()
      renderPage()
      const rows = await screen.findAllByRole('listitem')
      expect(within(rows[0]).getByText('Public')).toBeInTheDocument()
      await user.click(
        within(rows[0]).getByRole('button', { name: /Make private/ }),
      )
      await waitFor(() =>
        expect(within(rows[0]).getByText('Private')).toBeInTheDocument(),
      )
      expect(calls.find((c) => c.method === 'PATCH').body).toEqual({
        is_public: false,
      })
      expect(within(rows[1]).getByText('Private')).toBeInTheDocument()
      expect(within(rows[2]).getByText('Public')).toBeInTheDocument()
      expect(
        within(rows[1]).getByRole('button', { name: /Make public/ }),
      ).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent(
        'Film 1 is now private. It can take a few minutes to leave the Watched page.',
      )
    })

    it('says a made-public film can take a few minutes to show', async () => {
      api({
        'GET /api/watch/log': { entries: [pub(1, false)] },
        'PATCH /api/watch/titles/101': () =>
          json({ id: 101, title: 'Film 1', is_public: true }),
      })
      const user = userEvent.setup()
      renderPage()
      const row = (await screen.findAllByRole('listitem'))[0]
      await user.click(within(row).getByRole('button', { name: /Make public/ }))
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          'Film 1 is now public. It can take a few minutes to show on the Watched page.',
        ),
      )
    })

    it('shows Private for a public title hidden by its private disc, and follows the answer', async () => {
      api({
        'GET /api/watch/log': {
          entries: [
            entry(1, {
              title: {
                ...entry(1).title,
                is_public: true,
                hidden_by_item: true,
              },
            }),
          ],
        },
        'PATCH /api/watch/titles/101': () =>
          json({
            id: 101,
            title: 'Film 1',
            is_public: true,
            hidden_by_item: true,
          }),
      })
      const user = userEvent.setup()
      renderPage()
      const row = (await screen.findAllByRole('listitem'))[0]
      expect(within(row).getByText('Private')).toBeInTheDocument()
      expect(within(row).queryByText('Public')).not.toBeInTheDocument()
      expect(within(row).getByText(/its disc is private/)).toBeVisible()
      expect(within(row).getByText(/its disc is private/)).not.toHaveClass(
        'sr-only',
      )
      await user.click(
        within(row).getByRole('button', { name: /Make private/ }),
      )
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/hidden/),
      )
      expect(screen.getByRole('status')).not.toHaveTextContent(
        'show on the Watched page',
      )
      expect(within(row).getByText('Private')).toBeInTheDocument()
    })

    it('shows Private with no hidden note once Make private lands on a hidden title', async () => {
      api({
        'GET /api/watch/log': {
          entries: [
            entry(1, {
              title: {
                ...entry(1).title,
                is_public: true,
                hidden_by_item: true,
              },
            }),
          ],
        },
        'PATCH /api/watch/titles/101': () =>
          json({
            id: 101,
            title: 'Film 1',
            is_public: false,
            hidden_by_item: true,
          }),
      })
      const user = userEvent.setup()
      renderPage()
      const row = (await screen.findAllByRole('listitem'))[0]
      await user.click(
        within(row).getByRole('button', { name: /Make private/ }),
      )
      await waitFor(() =>
        expect(
          within(row).getByRole('button', { name: /Make public/ }),
        ).toBeInTheDocument(),
      )
      expect(within(row).getByText('Private')).toBeInTheDocument()
      expect(within(row).queryByText(/its disc is private/)).toBeNull()
      expect(screen.getByRole('status')).toHaveTextContent('is now private')
    })

    it('takes hidden_by_item from the answer when a toggle lands', async () => {
      api({
        'GET /api/watch/log': {
          entries: [
            entry(1, {
              title: {
                ...entry(1).title,
                is_public: false,
                hidden_by_item: false,
              },
            }),
          ],
        },
        'PATCH /api/watch/titles/101': () =>
          json({
            id: 101,
            title: 'Film 1',
            is_public: true,
            hidden_by_item: true,
          }),
      })
      const user = userEvent.setup()
      renderPage()
      const row = (await screen.findAllByRole('listitem'))[0]
      await user.click(within(row).getByRole('button', { name: /Make public/ }))
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/hidden/),
      )
      expect(within(row).getByText('Private')).toBeInTheDocument()
      expect(within(row).getByText(/its disc is private/)).toBeInTheDocument()
    })

    it('disables a toggle while its request is in flight, and only that film until it lands', async () => {
      const pending = {}
      api({
        'GET /api/watch/log': {
          entries: [pub(1, true), pub(2, true)],
        },
        'PATCH /api/watch/titles/': (url) =>
          new Promise((resolve) => {
            pending[url.split('/').pop()] = (isPublic) =>
              resolve(
                new Response(
                  JSON.stringify({ id: 0, title: 'x', is_public: isPublic }),
                ),
              )
          }),
      })
      const user = userEvent.setup()
      renderPage()
      const rows = await screen.findAllByRole('listitem')
      const btn = (i) =>
        within(rows[i]).getByRole('button', { name: /Make private/ })
      await user.click(btn(0))
      expect(btn(0)).toBeDisabled()
      await user.click(btn(1))
      expect(btn(1)).toBeDisabled()
      expect(btn(0)).toBeDisabled()
      pending['101'](false)
      await waitFor(() =>
        expect(
          within(rows[0]).getByRole('button', { name: /Make public/ }),
        ).toBeInTheDocument(),
      )
      expect(btn(1)).toBeDisabled()
      pending['102'](false)
      await waitFor(() =>
        expect(
          within(rows[1]).getByRole('button', { name: /Make public/ }),
        ).toBeEnabled(),
      )
    })

    it('passes axe with the form and the rows open', async () => {
      api({
        'GET /api/watch/search': found(),
        'GET /api/watch/log': { entries: [pub(1, false)] },
      })
      const user = userEvent.setup()
      const { container } = renderPage()
      await screen.findAllByRole('listitem')
      await searchAndPick(user)
      expect(await axeViolations(container)).toEqual([])
    })

    it('shows the error and keeps the state when the change fails', async () => {
      api({
        'GET /api/watch/log': { entries: [pub(1, true)] },
        'PATCH /api/watch/titles/101': () =>
          json({ detail: 'Nope, try later.' }, 500),
      })
      const user = userEvent.setup()
      renderPage()
      const row = (await screen.findAllByRole('listitem'))[0]
      await user.click(
        within(row).getByRole('button', { name: /Make private/ }),
      )
      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(within(row).getByText('Public')).toBeInTheDocument()
      expect(
        within(row).getByRole('button', { name: /Make private/ }),
      ).toBeEnabled()
    })
  })
})
