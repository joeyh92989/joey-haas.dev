import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import books from '../../e2e/fixtures/api/admin-volumes.json'
import AdminComic from './AdminComic.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'

const COMIC = {
  id: 'abc',
  type: 'comic',
  title: 'Waterworld: Children of Leviathan',
  status: 'backlog',
  rating: null,
  notes: 'private words',
  is_public: true,
  favorite: false,
  following: false,
  year: 1997,
  creator: 'Acclaim',
  cover_url: null,
  external_source: 'comicvine',
  external_id: '22918',
  owned_format: 'physical',
  issues_owned: '1–4',
  issues_skipped: '6',
  editions: [],
  read_to: null,
  source_metadata: { publisher: 'Acclaim', issue_count: 4 },
  comic_run: { owned: 4, released: 4, missing: 0, read: 0 },
  playthroughs: [],
}

const ROWS = [1, 2, 3, 4, 5].map((n) => ({
  number: n,
  name: null,
  store_date: null,
  cover_url: null,
  owned: n <= 4,
  read: false,
}))

const WALL = {
  wall: {
    series_title: 'Waterworld',
    publisher: 'Acclaim',
    issues: ROWS,
    editions: [],
  },
  comic: {
    owned_text: '1–4',
    released: 5,
    read_to: null,
    read: 0,
    next_issue: null,
    editions: [],
  },
}

/** The API: reads answer, writes are recorded and answer ok. */
function stubApi({ item = COMIC, wall = WALL, fail = {}, mark = {} } = {}) {
  const writes = []
  const fetch = vi.fn(async (url, options = {}) => {
    const path = String(url)
    const method = options.method ?? 'GET'
    if (method === 'GET') {
      if (path.endsWith('/volumes'))
        return { ok: true, status: 200, json: async () => books }
      if (path.endsWith('/wall'))
        return { ok: true, status: 200, json: async () => wall }
      if (path.includes('search-metadata'))
        return { ok: true, status: 200, json: async () => [] }
      return { ok: true, status: 200, json: async () => item }
    }
    if (path.endsWith('/api/items/delete-preview')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: 1,
          playthroughs: 0,
          play_sessions: 0,
          comic_issues: 5,
          pick_events: 0,
          titles: [item.title],
        }),
      }
    }
    writes.push([method, path, options.body ? JSON.parse(options.body) : null])
    const refusal = Object.entries(fail).find(([key]) => path.includes(key))
    if (refusal)
      return {
        ok: false,
        status: refusal[1].status,
        json: async () => ({ detail: refusal[1].detail }),
      }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ...item,
        ...(path.endsWith('/mark') ? mark : {}),
        ...JSON.parse(options.body ?? '{}'),
      }),
    }
  })
  vi.stubGlobal('fetch', fetch)
  return { fetch, writes }
}

function renderPage() {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={['/admin/shelf/comics/abc']}>
      <Routes>
        <Route path="/admin/shelf/comics/:id" element={<AdminComic />} />
        <Route path="/admin/collection/:id" element={<p>the game page</p>} />
        <Route path="/admin/shelf/comics" element={<p>the comics list</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('AdminComic', () => {
  it('has the panels, a breadcrumb and no range field or run cells', async () => {
    stubApi()
    renderPage()
    expect(
      await screen.findByRole('heading', { level: 1, name: COMIC.title }),
    ).toBeInTheDocument()
    for (const name of [
      'Series',
      'Issues',
      'Books',
      'Comic Vine match',
      'Delete',
    ])
      expect(screen.getByRole('heading', { name })).toBeInTheDocument()
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(trail).getByRole('link', { name: 'Comics' })).toHaveAttribute(
      'href',
      '/admin/shelf/comics',
    )
    // The range text, the read-to number and the run cells are gone.
    expect(screen.queryByLabelText('Single issues I own')).toBeNull()
    expect(screen.queryByLabelText('Read to')).toBeNull()
    expect(screen.queryByLabelText(/^Skipped/)).toBeNull()
    expect(document.querySelector('.run-box, .comic-run-editor')).toBeNull()
    expect(screen.queryByRole('button', { name: /Pin as Up next/ })).toBeNull()
    expect(screen.queryByLabelText('Platform')).toBeNull()
    expect(screen.queryByLabelText('Format')).toBeNull()
    expect(screen.queryByText('Minutes')).toBeNull()
  })

  it('puts the title beside the cover, and Delete under Series on a wide screen', async () => {
    stubApi()
    renderPage()
    const h1 = await screen.findByRole('heading', {
      level: 1,
      name: COMIC.title,
    })
    const head = document.querySelector('.admin-comic-head')
    expect(head).toContainElement(h1)
    expect(head.querySelector('.admin-comic-cover')).not.toBeNull()
    const order = (a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
    const h = (name) => screen.getByRole('heading', { name })
    expect(order(h('Series'), h('Delete'))).toBeTruthy()
    expect(order(h('Delete'), h('Issues'))).toBeTruthy()
  })

  it('puts Issues before Delete in one column', async () => {
    vi.stubGlobal('matchMedia', (query) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    stubApi()
    renderPage()
    await screen.findByRole('heading', { level: 1, name: COMIC.title })
    const h = (name) => screen.getByRole('heading', { name })
    expect(
      h('Issues').compareDocumentPosition(h('Delete')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      h('Comic Vine match').compareDocumentPosition(h('Delete')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('draws the same wall with taps, and a tap posts to the mark route', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.click(
      await screen
        .findByRole('button', {
          name: `${COMIC.title}, Missing. Mark owned`,
        })
        .catch(() => screen.findByRole('button', { name: /#5, Missing/ })),
    )
    await waitFor(() => expect(writes.length).toBe(1))
    expect(writes[0]).toEqual([
      'POST',
      expect.stringContaining('/api/comics/abc/issues/5/mark'),
      { state: 'owned' },
    ])
  })

  it('Read earlier and Undo post the dates they mean (#1301)', async () => {
    const cleared = [{ number: 5, read_on: '2026-01-02' }]
    const { writes } = stubApi({ mark: { dated: [5], cleared } })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: /#5, Missing/ }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Read earlier' }),
    )
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1][2]).toEqual({
      state: 'owned',
      read_on: null,
      restore: [{ number: 5, read_on: null }],
    })
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(writes).toHaveLength(3))
    expect(writes[2][2]).toEqual({
      state: 'missing',
      read_on: null,
      restore: cleared,
    })
  })

  it('keeps Undo after a partial failure, reads again, and a retry never un-skips (#1301)', async () => {
    const item = { ...COMIC, issues_skipped: '5' }
    stubApi({ item })
    const server = globalThis.fetch
    let patches = 0
    let wallReads = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        if (String(url).endsWith('/wall')) wallReads += 1
        if (options.method === 'PATCH') {
          patches += 1
          if (patches === 1)
            return {
              ok: false,
              status: 422,
              json: async () => ({ detail: 'Skip refused' }),
            }
          Object.assign(item, JSON.parse(options.body))
        }
        // Owning the issue drops its skip, as the mark route does.
        if (
          options.method === 'POST' &&
          JSON.parse(options.body).state === 'owned'
        )
          item.issues_skipped = null
        return server(url, options)
      }),
    )
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: /#5, Skipped/ }),
    )
    const undo = await screen.findByRole('button', { name: 'Undo' })
    await waitFor(() => expect(undo).toBeEnabled())
    const before = wallReads
    await userEvent.click(undo)
    expect(await screen.findByRole('alert')).toHaveTextContent('Skip refused')
    expect(wallReads).toBeGreaterThan(before)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull(),
    )
    expect(item.issues_skipped).toBe('5')
  })

  it('shows the owner’s skip on the wall', async () => {
    stubApi()
    renderPage()
    expect(
      await screen.findByRole('button', { name: /#5, Missing/ }),
    ).toBeInTheDocument()
  })

  it('links to the site only when public, and a private series has no issue links', async () => {
    stubApi({ item: { ...COMIC, is_public: false } })
    renderPage()
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('link', { name: 'View on the site' })).toBeNull()
    expect(screen.queryByRole('link', { name: /Open Waterworld/ })).toBeNull()
    expect(screen.getByText(/Private/)).toBeInTheDocument()
  })

  it('links to the public page when public', async () => {
    stubApi()
    renderPage()
    expect(
      await screen.findByRole('link', { name: 'View on the site' }),
    ).toHaveAttribute('href', '/shelf/abc/')
    expect(
      screen.getAllByRole('link', { name: /Open .* #1/ })[0],
    ).toHaveAttribute('href', '/shelf/abc/1/')
  })

  it('saves only the series fields that changed', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByLabelText('Following'))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0][0]).toBe('PATCH')
    expect(writes[0][2]).toEqual({ rating: 8, following: true })
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
  })

  it('picks a series’ tags from the comic vocabulary and saves them alone', async () => {
    const { writes } = stubApi({
      item: { ...COMIC, tags: [{ group: 'genre', tag: 'horror' }] },
    })
    renderPage()
    const picker = await screen.findByRole('group', { name: 'Form' })
    expect(screen.getByRole('button', { name: 'Horror' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(
      within(picker).getByRole('button', { name: 'Ongoing' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0][2]).toEqual({
      tags: [
        { group: 'genre', tag: 'horror' },
        { group: 'form', tag: 'ongoing' },
      ],
    })
  })

  it('says nothing changed rather than sending an empty save', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Save changes' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nothing has changed.',
    )
    expect(writes).toHaveLength(0)
  })

  it('shows the server’s refusal for a fifth favorite', async () => {
    stubApi({
      fail: {
        '/api/items/abc': { status: 409, detail: 'Four favorites at most.' },
      },
    })
    renderPage()
    await userEvent.click(await screen.findByLabelText('Favorite'))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Four favorites at most.',
    )
  })

  it('moves the status through the status route', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'Reading',
    )
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0][1]).toContain('/api/items/abc/status')
  })

  it('shows a status 422 detail', async () => {
    stubApi({
      fail: { '/status': { status: 422, detail: 'Not that status.' } },
    })
    renderPage()
    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'Reading',
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not that status.',
    )
  })

  it('shows its own words, not a string detail, when the status fails with a 500', async () => {
    stubApi({
      fail: { '/status': { status: 500, detail: 'Internal Server Error' } },
    })
    renderPage()
    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'Reading',
    )
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Couldn’t change the status.')
    expect(alert).not.toHaveTextContent('Internal Server Error')
  })

  it('shows a refresh 409 detail', async () => {
    stubApi({
      fail: {
        '/refresh': {
          status: 409,
          detail: 'This comic is not linked to Comic Vine',
        },
      },
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh from Comic Vine' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This comic is not linked to Comic Vine',
    )
  })

  it.each([
    [429, 'Comic Vine throttled this request'],
    [503, 'COMICVINE_API_KEY is not set'],
    [502, 'Comic Vine said no'],
  ])('shows a refresh %i detail', async (status, detail) => {
    stubApi({ fail: { '/refresh': { status, detail } } })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh from Comic Vine' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })

  it('shows its own words, not a string detail, when the refresh fails with a 500', async () => {
    stubApi({
      fail: { '/refresh': { status: 500, detail: 'Internal Server Error' } },
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh from Comic Vine' }),
    )
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Couldn’t refresh from Comic Vine.')
    expect(alert).not.toHaveTextContent('Internal Server Error')
  })

  it('has a Books panel in place of Editions, and writes no items.editions', async () => {
    const { writes } = stubApi()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Books' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Editions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save editions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add a book' })).toBeNull()
    expect(
      await screen.findByRole('link', { name: 'Saga, Book Two' }),
    ).toHaveAttribute('href', '/admin/shelf/comics/abc/vol-2')
    // Saving the series sends no editions either.
    await userEvent.clear(screen.getByLabelText('Title'))
    await userEvent.type(screen.getByLabelText('Title'), 'Waterworld II')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(Object.keys(writes[0][2])).not.toContain('editions')
  })

  it('refreshes from Comic Vine', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh from Comic Vine' }),
    )
    await waitFor(() =>
      expect(writes[0][1]).toContain('/api/comics/abc/refresh'),
    )
  })

  it('relinking refreshes the issues through the comics route and syncs untouched fields', async () => {
    const candidate = {
      external_source: 'comicvine',
      external_id: '555',
      title: 'Waterworld Reboot',
      year: 2001,
      thumbnail_url: null,
    }
    const relinked = {
      ...COMIC,
      title: 'Waterworld Reboot',
      external_id: '555',
    }
    let linked = false
    const writes = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const path = String(url)
        const method = options.method ?? 'GET'
        const ok = (body) => ({ ok: true, status: 200, json: async () => body })
        if (method === 'GET') {
          if (path.endsWith('/volumes')) return ok(books)
          if (path.endsWith('/wall')) return ok(WALL)
          if (path.includes('search-metadata')) return ok([candidate])
          return ok(linked ? relinked : COMIC)
        }
        writes.push([method, path])
        if (method === 'PATCH') linked = true
        return ok(relinked)
      }),
    )
    renderPage()
    await userEvent.type(await screen.findByLabelText('Look up'), 'Waterworld')
    await userEvent.click(
      await screen.findByRole('button', { name: /Waterworld Reboot/ }),
    )
    await waitFor(() =>
      expect(writes.map((write) => write[1])).toContain(
        '/api/comics/abc/refresh',
      ),
    )
    expect(writes.map((write) => write[1])).not.toContain(
      '/api/items/abc/refresh-metadata',
    )
    await waitFor(() =>
      expect(screen.getByLabelText('Title')).toHaveValue('Waterworld Reboot'),
    )
  })

  it('keeps the link when the comics refresh fails, and says so', async () => {
    const candidate = {
      external_source: 'comicvine',
      external_id: '555',
      title: 'Waterworld Reboot',
      year: 2001,
      thumbnail_url: null,
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const path = String(url)
        const method = options.method ?? 'GET'
        const ok = (body) => ({ ok: true, status: 200, json: async () => body })
        if (method === 'GET') {
          if (path.endsWith('/volumes')) return ok(books)
          if (path.endsWith('/wall')) return ok(WALL)
          if (path.includes('search-metadata')) return ok([candidate])
          return ok(COMIC)
        }
        if (path.endsWith('/api/comics/abc/refresh'))
          return { ok: false, status: 502, json: async () => ({}) }
        return ok({ ...COMIC, external_id: '555' })
      }),
    )
    renderPage()
    await userEvent.type(await screen.findByLabelText('Look up'), 'Waterworld')
    await userEvent.click(
      await screen.findByRole('button', { name: /Waterworld Reboot/ }),
    )
    expect(
      await screen.findByText(
        'Linked, but the metadata couldn’t be fetched. Try refreshing.',
      ),
    ).toBeInTheDocument()
  })

  it('links each issue by the series slug, not its id', async () => {
    stubApi({ item: { ...COMIC, slug: 'waterworld' } })
    renderPage()
    const link = await screen.findByRole('link', { name: /#1/ })
    expect(link).toHaveAttribute('href', '/shelf/waterworld/1/')
  })

  it('says so for a series not linked to Comic Vine', async () => {
    stubApi({ item: { ...COMIC, external_source: null, external_id: null } })
    renderPage()
    expect(
      await screen.findByText('Not linked to Comic Vine.'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Refresh from Comic Vine' }),
    ).toBeNull()
  })

  it('confirms before it deletes, then goes back to the list', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: `Delete ${COMIC.title}` }),
    )
    await userEvent.click(
      await screen.findByRole('button', {
        name: `Delete ${COMIC.title} for good`,
      }),
    )
    expect(await screen.findByText('the comics list')).toBeInTheDocument()
    expect(writes.at(-1)).toEqual([
      'DELETE',
      expect.stringContaining('/api/items/abc'),
      null,
    ])
  })

  it('sends a game to its own page', async () => {
    stubApi({ item: { ...COMIC, type: 'game' } })
    renderPage()
    expect(await screen.findByText('the game page')).toBeInTheDocument()
  })

  it('adds an issue by number, owned, whether or not Comic Vine lists it', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.type(await screen.findByLabelText('Add issue #'), '9999')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0]).toEqual([
      'POST',
      expect.stringContaining('/api/comics/abc/issues/9999/mark'),
      { state: 'owned' },
    ])
    expect(screen.getByText(/whole number from 1 to 9999/)).toBeVisible()
  })

  it('refuses a number outside 1 to 9999 before sending anything', async () => {
    const { writes } = stubApi()
    renderPage()
    await userEvent.type(await screen.findByLabelText('Add issue #'), '10000')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Issue numbers are whole numbers from 1 to 9999.',
    )
    expect(writes).toHaveLength(0)
  })

  it('draws the wall and the add box for a series with nothing yet', async () => {
    stubApi({
      item: {
        ...COMIC,
        issues_owned: null,
        comic_run: { owned: 0, released: 0, missing: 0, read: 0 },
      },
      wall: {
        wall: { ...WALL.wall, issues: [] },
        comic: { ...WALL.comic, owned_text: '', released: 0 },
      },
    })
    renderPage()
    expect(await screen.findByLabelText('Add issue #')).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Every book in the run' }),
    ).toBeNull()
  })

  it('has no axe violations', async () => {
    stubApi()
    const { container } = renderPage()
    await screen.findByRole('heading', { level: 1, name: COMIC.title })
    expect(await axeViolations(container)).toEqual([])
  })

  it('names the title kind in the header, a run when the body has none', async () => {
    stubApi()
    renderPage()
    await screen.findByRole('heading', { level: 1, name: COMIC.title })
    expect(
      await screen.findByText(/Comic · Run of issues · Acclaim/),
    ).toBeInTheDocument()
  })

  it.each([
    ['book_line', 'Line of books'],
    ['single_book', 'Single book'],
    ['both', 'Books and issues'],
  ])('says %s as %s, beside the Books panel', async (kind, word) => {
    stubApi({ wall: { ...WALL, comic: { ...WALL.comic, kind } } })
    renderPage()
    await screen.findByRole('heading', { level: 1, name: COMIC.title })
    expect(
      await screen.findByText(new RegExp(`Comic · ${word} · Acclaim`)),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Books' })).toBeInTheDocument()
  })
})

describe('AdminComic keeps the shared items read fresh (#1082)', () => {
  const CANDIDATE = {
    external_source: 'comicvine',
    external_id: '555',
    title: 'Waterworld Reboot',
    year: 2001,
    thumbnail_url: null,
  }

  /** stubApi, with a Comic Vine candidate for the re-link picker. */
  function stubWithCandidate(options) {
    const { fetch, writes } = stubApi(options)
    const base = fetch.getMockImplementation()
    fetch.mockImplementation(async (url, init = {}) =>
      String(url).includes('search-metadata')
        ? { ok: true, status: 200, json: async () => [CANDIDATE] }
        : base(url, init),
    )
    return { fetch, writes }
  }

  /** Holds the first request whose path matches, until the test lets it go. */
  function holdWrite(fetch, part) {
    const base = fetch.getMockImplementation()
    const held = { answer: null }
    fetch.mockImplementation(async (url, init = {}) => {
      if ((init.method ?? 'GET') !== 'GET' && String(url).includes(part)) {
        await new Promise((resolve) => {
          held.answer = resolve
        })
      }
      return base(url, init)
    })
    return held
  }

  it('a tap on a cover invalidates', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: /#5, Missing/ }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a tap finishing after the page is gone still invalidates', async () => {
    const { fetch } = stubApi()
    const held = holdWrite(fetch, '/mark')
    const { client, unmount } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: /#5, Missing/ }),
    )
    await waitFor(() => expect(held.answer).toBeTypeOf('function'))
    unmount()
    held.answer()
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('adding an issue by number invalidates', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.type(await screen.findByLabelText('Add issue #'), '9')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a refused mark still reads again, since a step before it may have written', async () => {
    stubApi({ fail: { '/mark': { status: 409, detail: 'held' } } })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: /#5, Missing/ }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('save invalidates and holds Saving… until the read is back', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    const release = watch.hold()
    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(watch.times()).toBe(1))
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    release()
    expect(
      await screen.findByRole('button', { name: 'Save changes' }),
    ).toBeInTheDocument()
  })

  it('a lost save reply still invalidates', async () => {
    stubApi()
    const base = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        if ((options.method ?? 'GET') !== 'GET') throw new Error('offline')
        return base(url, options)
      }),
    )
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('alert')
    await waitFor(() => expect(watch.times()).toBe(1))
    expect(
      await screen.findByRole('button', { name: 'Save changes' }),
    ).toBeInTheDocument()
  })

  it('a refused save does not invalidate', async () => {
    stubApi({ fail: { '/api/items/abc': { status: 500, detail: 'no' } } })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('alert')
    expect(watch.times()).toBe(0)
  })

  it('a status move invalidates', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'Reading',
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a status move finishing after the page is gone still invalidates', async () => {
    const { fetch } = stubApi()
    const held = holdWrite(fetch, '/status')
    const { client, unmount } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'Reading',
    )
    await waitFor(() => expect(held.answer).toBeTypeOf('function'))
    unmount()
    held.answer()
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('refreshing from Comic Vine invalidates', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh from Comic Vine' }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('re-link invalidates', async () => {
    stubWithCandidate()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.type(await screen.findByLabelText('Look up'), 'Waterworld')
    await userEvent.click(
      await screen.findByRole('button', { name: /Waterworld Reboot/ }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('re-link invalidates even when the comics refresh then fails', async () => {
    stubWithCandidate({ fail: { '/api/comics/abc/refresh': { status: 502 } } })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.type(await screen.findByLabelText('Look up'), 'Waterworld')
    await userEvent.click(
      await screen.findByRole('button', { name: /Waterworld Reboot/ }),
    )
    await screen.findByText(/Linked, but the metadata/)
    expect(watch.times()).toBe(1)
  })

  it('delete invalidates before it navigates away', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    const release = watch.hold()
    await userEvent.click(
      await screen.findByRole('button', { name: `Delete ${COMIC.title}` }),
    )
    await userEvent.click(
      await screen.findByRole('button', {
        name: `Delete ${COMIC.title} for good`,
      }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
    expect(screen.queryByText('the comics list')).not.toBeInTheDocument()
    release()
    expect(await screen.findByText('the comics list')).toBeInTheDocument()
  })
})
