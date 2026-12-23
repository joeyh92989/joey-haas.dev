import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import '@testing-library/jest-dom'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { kitchen } from './content/kitchen.js'
import { countTitledRoutes } from './testing/countTitledRoutes.js'

vi.mock('./lib/snapshot.js', () => ({ readSnapshot: vi.fn(async () => null) }))
vi.mock('./lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))

/** Prints the router's current path, so a redirect can be observed. */
function Location() {
  return <output data-testid="location">{useLocation().pathname}</output>
}

/** The path and the query, for a redirect that must keep the query. */
function SearchLocation() {
  const { pathname, search } = useLocation()
  return <output data-testid="search-location">{pathname + search}</output>
}

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Location />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  // Signed in, so the admin routes get past AdminLayout's session check;
  // nothing else answers, so every API-backed page stays in its loading
  // state.
  vi.stubGlobal(
    'fetch',
    vi.fn((url) =>
      String(url).endsWith('/api/auth/me')
        ? Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ email: 'admin@example.com' }),
          })
        : new Promise(() => {}),
    ),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('App redirects', () => {
  it('sends /shelf to Games', async () => {
    renderAt('/shelf')
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        /^\/shelf\/games$/,
      ),
    )
  })

  it('sends /shelf/daily to the daily game', async () => {
    renderAt('/shelf/daily')
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/daily$/),
    )
  })

  it('keeps the query on the way from /shelf to Games', async () => {
    render(
      <MemoryRouter initialEntries={['/shelf?q=zelda']}>
        <App />
        <SearchLocation />
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(screen.getByTestId('search-location')).toHaveTextContent(
        '/shelf/games?q=zelda',
      ),
    )
  })

  it('sends /admin/collection to the admin Games list, keeping query and state', async () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/admin/collection',
            search: '?q=x',
            state: { prefill: { type: 'comic', title: 'Saga' } },
          },
        ]}
      >
        <App />
        <SearchLocation />
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(screen.getByTestId('search-location')).toHaveTextContent(
        '/admin/shelf/games?q=x',
      ),
    )
  })

  it('lands /admin/import on Shelf’s Add page (AC 15)', async () => {
    renderAt('/admin/import')
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        /^\/admin\/collection\/add$/,
      ),
    )
  })

  // Each pre-rename URL lands on its /shelf page in one hop.
  it.each([
    ['/spine', /^\/shelf\/games$/],
    ['/spine/next', /^\/shelf\/next$/],
    ['/spine/how', /^\/shelf\/how$/],
    ['/spine/year', new RegExp(`^/shelf/year/${new Date().getFullYear()}/$`)],
    ['/spine/year/2025', /^\/shelf\/year\/2025\/$/],
    ['/spine/journal/2026-10', /^\/shelf\/journal\/2026-10\/$/],
    ['/spine/42', /^\/shelf\/42\/$/],
    ['/spine/42/', /^\/shelf\/42\/$/],
    ['/collection', /^\/shelf\/games$/],
    ['/collection/42', /^\/shelf\/42\/$/],
  ])('sends %s to its /shelf page', async (from, to) => {
    renderAt(from)
    // /spine/year lands through a lazy page, whose chunk loads on first use.
    await waitFor(
      () => expect(screen.getByTestId('location')).toHaveTextContent(to),
      { timeout: 5000 },
    )
  })
})

/** [path, title]; each later task adds its routes' rows. */
const TITLES = [
  ['/', 'Joey Haas · Senior software engineer, Denver'],
  ['/about', 'About · Joey Haas'],
  ['/projects', 'Projects · Joey Haas'],
  ['/now', 'Now · Joey Haas'],
  ['/colophon', 'Colophon · Joey Haas'],
  ['/stats', 'Stats · Joey Haas'],
  ['/daily', 'Daily game · My Shelf'],
  // Kitchen is hidden behind `kitchen.enabled` (#1262): NotFound while off.
  ...(kitchen.enabled
    ? [
        ['/kitchen', 'Kitchen · Joey Haas'],
        [
          '/kitchen/cast-iron-skillet-cornbread/',
          'Cast-Iron Skillet Cornbread · Kitchen · Joey Haas',
        ],
      ]
    : [
        ['/kitchen', 'Not found · Joey Haas'],
        ['/kitchen/cast-iron-skillet-cornbread/', 'Not found · Joey Haas'],
      ]),
  ['/shelf/games', 'Games · My Shelf'],
  ['/shelf/3d', '3D shelf · My Shelf'],
  ['/nonsense-path', 'Not found · Joey Haas'],
  ['/admin', 'Home · Admin · Joey Haas'],
  ['/admin/analytics', 'Analytics · Admin · Joey Haas'],
  ['/admin/jobs', 'Jobs · Admin · Joey Haas'],
  ['/admin/site/submissions', 'Submissions · Admin · Joey Haas'],
  ['/admin/shelf/games', 'Games · Admin · Joey Haas'],
  ['/admin/shelf/comics', 'Comics · Admin · Joey Haas'],
  ['/admin/lists', 'Lists · Admin · Joey Haas'],
  // The editor, before its list has loaded.
  ['/admin/lists/42', 'List · Admin · Joey Haas'],
  // `add` outranks `:id`: the Add page, not an item called "add".
  ['/admin/collection/add', 'Add · Admin · Joey Haas'],
  ['/admin/collection/add/abc', 'Batch · Admin · Joey Haas'],
  // The new-batch page, before its kind has loaded.
  ['/admin/collection/add/new/comic', 'Add · Admin · Joey Haas'],
  ['/admin/closet/add', 'Add · Admin · Joey Haas'],
  ['/admin/closet/add/abc', 'Batch · Admin · Joey Haas'],
  ['/admin/closet/add/new/garment', 'Add · Admin · Joey Haas'],
  ['/admin/play-next', 'Play next · Admin · Joey Haas'],
  ['/admin/catalogue', 'Sources · Admin · Joey Haas'],
  ['/admin/radar', 'Radar · Admin · Joey Haas'],
  ['/admin/pull-list', 'Pull list · Admin · Joey Haas'],
  ['/admin/discover', 'Discover · Admin · Joey Haas'],
  ['/admin/store-list', 'Store list · Admin · Joey Haas'],
  ['/admin/collection/42', 'Item · Admin · Joey Haas'],
  ['/admin/shelf/comics/42', 'Comic · Admin · Joey Haas'],
  // The book's page, under its title's: not an issue and not a game.
  ['/admin/shelf/comics/42/vol-2', 'Book · Admin · Joey Haas'],
  ['/admin/watching/queue', 'Queue · Admin · Joey Haas'],
  ['/admin/watching/log', 'Film log · Admin · Joey Haas'],
  ['/admin/watching/discs', 'Disc shelf views · Admin · Joey Haas'],
  ['/admin/watching/rate', 'Rate a few · Admin · Joey Haas'],
  ['/admin/closet', 'Closet · Admin · Joey Haas'],
  ['/admin/closet/today', 'Today · Admin · Joey Haas'],
  ['/admin/closet/week', 'This week · Admin · Joey Haas'],
  ['/admin/closet/review', 'Review · Admin · Joey Haas'],
  ['/admin/closet/insights', 'Closet insights · Admin · Joey Haas'],
  ['/admin/closet/profile', 'Profile · Admin · Joey Haas'],
  ['/admin/closet/history', 'History · Admin · Joey Haas'],
  ['/admin/closet/looks', 'Looks · Admin · Joey Haas'],
  ['/admin/closet/trips', 'Trips · Admin · Joey Haas'],
  ['/admin/closet/trips/new', 'Plan a trip · Admin · Joey Haas'],
  ['/admin/closet/trips/5', 'Trip · Admin · Joey Haas'],
  ['/admin/closet/trips/5/edit', 'Edit trip · Admin · Joey Haas'],
  ['/admin/closet/7', 'Garment · Admin · Joey Haas'],
  ['/admin/no-such-page', 'Not found · Joey Haas'],
  ['/shelf/42', 'My Shelf · Joey Haas'],
  ['/shelf/42/58/', 'My Shelf · Joey Haas'],
  ['/shelf/comics', 'Comics · My Shelf'],
  ['/shelf/lists', 'Lists · My Shelf'],
  ['/shelf/taste', 'Taste Match · My Shelf'],
  ['/shelf/watched', 'Watched · My Shelf'],
  ['/shelf/queue', 'This week · My Shelf'],
  // A list page, before the list (or the snapshot's preview) has arrived.
  ['/shelf/lists/best', 'My Shelf · Joey Haas'],
  ['/shelf/intake', 'Try the intake · My Shelf'],
  ['/shelf/closet', 'Try the closet · My Shelf'],
  ['/shelf/next', 'What’s next · My Shelf'],
  ['/shelf/how', 'Tour · My Shelf'],
  ['/shelf/year/2025', '2025 in review · My Shelf'],
  ['/shelf/journal/2026-10', 'October 2026 · My Shelf'],
  // Redirects to this calendar year's page.
  ['/shelf/year', `${new Date().getFullYear()} in review · My Shelf`],
  // The pre-rename form, which goes straight to the same page.
  ['/spine/year', `${new Date().getFullYear()} in review · My Shelf`],
]

// Routes whose title test lives elsewhere (a flagged route needs its own
// session stub). None today: the 3D shelf's flag is on (#719).
const TITLED_ELSEWHERE = []

describe('App /shelf/3d', () => {
  function answerSession(signedIn) {
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        String(url).includes('/api/auth/me')
          ? Promise.resolve({
              ok: true,
              status: 200,
              json: async () => ({ signed_in: signedIn }),
            })
          : new Promise(() => {}),
      ),
    )
  }

  it('renders for a signed-out visitor', async () => {
    answerSession(false)
    renderAt('/shelf/3d')
    expect(
      await screen.findByRole('heading', { name: '3D shelf' }),
    ).toBeInTheDocument()
    // The title is set in an effect after the heading's commit.
    await waitFor(() => expect(document.title).toBe('3D shelf · My Shelf'))
  })

  it('renders when signed in', async () => {
    answerSession(true)
    renderAt('/shelf/3d')
    expect(
      await screen.findByRole('heading', { name: '3D shelf' }),
    ).toBeInTheDocument()
    // The title is set in an effect after the heading's commit.
    await waitFor(() => expect(document.title).toBe('3D shelf · My Shelf'))
  })

  it('leaves /shelf/some-game on the item page', async () => {
    answerSession(false)
    renderAt('/shelf/some-game')
    await waitFor(() => expect(document.title).toBe('My Shelf · Joey Haas'))
  })
})

describe('App page titles', () => {
  beforeEach(() => {
    document.title = 'Stale'
  })

  it.each(TITLES)('titles %s', async (path, title) => {
    renderAt(path)
    // Admin pages are lazy chunks: on a busy machine the dynamic import can
    // outlast waitFor's default second, which is a slow test, not a bug.
    await waitFor(() => expect(document.title).toBe(title), { timeout: 4000 })
  })

  // /shelf/:id/:part serves only a canonical issue number, edition or volume slug.
  it.each([
    'abc',
    '058',
    '0',
    '12345',
    '5x',
    'ed-01-6',
    'ed-1-6-1',
    'ed-1-6x',
    'ed-1',
    'vol-0',
    'vol-01',
    'vol-12345',
    'vol-1x',
    'vol-',
  ])('sends /shelf/42/%s/ to NotFound', async (part) => {
    renderAt(`/shelf/42/${part}/`)
    await waitFor(() => expect(document.title).toBe('Not found · Joey Haas'))
  })

  // The blog and TIL were removed: in the app their old URLs are 404s; on
  // Render they 301 to / (render.yaml).
  it.each(['/blog', '/blog/how-my-shelf-works', '/til', '/til/a-note'])(
    'does not route %s',
    async (path) => {
      renderAt(path)
      await waitFor(() => expect(document.title).toBe('Not found · Joey Haas'))
    },
  )

  // A route added to App.jsx without a row here fails this test. Layout
  // routes (the ones with children) and the two /collection redirects set
  // no title, so they are not counted.
  it('covers every titled route', () => {
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), 'App.jsx'),
      'utf8',
    )
    const routes = countTitledRoutes(source)
    expect(TITLES.length + TITLED_ELSEWHERE.length).toBe(routes)
  })
})
