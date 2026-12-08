import '@testing-library/jest-dom'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { readSnapshot } from '../lib/snapshot.js'
import Games from './Games.jsx'
import { listFromState, readFrom } from '../lib/shelfFrom.js'
import { daily } from '../content/daily.js'
import { spine } from '../content/spine.js'
import { STALE_HOURS } from '../lib/nightly.js'

// A wide screen. The shelf's sort is a select at every width; the chips and
// narrow variants of SortControl are covered in SortControl.test.jsx.
const media = vi.hoisted(() => ({ narrow: false }))
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: () => media.narrow,
}))

vi.mock('../lib/snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(readSnapshot).mockReset()
  vi.mocked(readSnapshot).mockResolvedValue(null)
})

/** A snapshot of the given rows and stats, as the build wrote them. */
function stubSnapshot({ items = ITEMS, stats = STATS } = {}) {
  vi.mocked(readSnapshot).mockImplementation(async (name) =>
    name === 'items' ? items : name === 'stats' ? stats : null,
  )
}

/**
 * Queries scoped to the poster grid.
 *
 * A favourite's title also appears in the favourites row, so an unscoped
 * query would fail on the duplication rather than on anything being wrong.
 */
function grid() {
  return within(document.querySelector('.poster-grid'))
}

function gridTitles() {
  return [...document.querySelectorAll('.poster-grid .poster-title')].map(
    (node) => node.textContent,
  )
}

const ITEMS = [
  {
    id: '1',
    type: 'game',
    title: 'Dune',
    year: 2021,
    creator: 'Denis Villeneuve',
    cover_url: 'https://image.tmdb.org/t/p/w342/a.jpg',
    status: 'finished',
    rating: 9,
    favorite: true,
    finished_at: '2026-03-14',
    genres: ['Science Fiction'],
    community_score: 7.8,
    platforms: [],
    created_at: '2026-01-01T00:00:00Z',
    wanted: false,
    pinned: false,
  },
  {
    id: '2',
    type: 'game',
    title: 'Gloomhaven',
    year: null,
    creator: null,
    cover_url: null,
    status: 'backlog',
    rating: null,
    favorite: false,
    finished_at: null,
    genres: [],
    community_score: null,
    platforms: [],
    created_at: '2026-02-01T00:00:00Z',
    wanted: false,
    pinned: false,
  },
]

const WANTED = {
  ...ITEMS[1],
  id: '9',
  title: 'Hollow Knight',
  created_at: '2026-04-01T00:00:00Z',
  wanted: true,
}

const STATS = {
  total: 2,
  by_type: { movie: 1, boardgame: 1 },
  by_status: { finished: 1, backlog: 1 },
  rating_histogram: { 9: 1 },
  finishes_by_month: { '2026-03': 1 },
  owned: 1,
  finished_this_year: 1,
  average_rating: 9,
  by_platform: {},
  by_format: {},
}

const STATUS_BODY = {
  refreshed_at: '2026-10-21T00:40:00Z',
  titles: 5724,
  platforms: 2,
  stores_watched: 12,
  listings: 121958,
}

function stubApi({
  items = ITEMS,
  stats = STATS,
  itemsOk = true,
  statsOk = true,
  status = null,
  next = null,
} = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const path = String(url)
      if (status && path.includes('/api/public/status')) {
        return { ok: true, status: 200, json: async () => status }
      }
      if (next && path.includes('/api/public/next')) {
        return { ok: true, status: 200, json: async () => next }
      }
      if (path.includes('/api/public/items')) {
        return {
          ok: itemsOk,
          status: itemsOk ? 200 : 500,
          json: async () => items,
        }
      }
      return {
        ok: statsOk,
        status: statsOk ? 200 : 500,
        json: async () => stats,
      }
    }),
  )
}

function renderPage(path = '/shelf/games') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Games />
    </MemoryRouter>,
  )
}

/** Opens the Filters disclosure, as a visitor does before any chip. */
function openFilters() {
  const button = screen.queryByRole('button', { name: /^Filters/ })
  if (button?.getAttribute('aria-expanded') === 'false') fireEvent.click(button)
}

/** Renders and waits for the grid, the last thing a ready page draws. */
async function renderReady(path, { open = true } = {}) {
  renderPage(path)
  await waitFor(() =>
    expect(document.querySelector('.poster-grid')).not.toBeNull(),
  )
  if (open) openFilters()
}

afterEach(() => {
  // Unconditional, so a test that fails before its own cleanup cannot leave
  // fake timers installed and time out every test after it.
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe("Games: arriving at #overview (the 3D room's link)", () => {
  function arrive({ push }) {
    const seen = []
    Element.prototype.scrollIntoView = vi.fn(function scroll(options) {
      seen.push({ id: this.id, options })
    })
    const routes = (
      <Routes>
        <Route path="/" element={<Link to="/shelf/games#overview">go</Link>} />
        <Route path="/shelf/games" element={<Games />} />
      </Routes>
    )
    render(
      <MemoryRouter initialEntries={push ? ['/'] : ['/shelf/games#overview']}>
        {routes}
      </MemoryRouter>,
    )
    if (push) fireEvent.click(screen.getByRole('link', { name: 'go' }))
    return seen
  }
  afterEach(() => {
    delete Element.prototype.scrollIntoView
    media.narrow = false
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
  })

  it('scrolls to the overview once, when it exists, on a PUSH arrival', async () => {
    stubApi()
    const seen = arrive({ push: true })
    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toEqual({ id: 'overview', options: { block: 'start' } })
    // Waited for the section: the grid was there when it scrolled.
    expect(document.querySelector('.poster-grid')).not.toBeNull()
  })

  it('does not scroll again when the data is replaced (snapshot to live)', async () => {
    stubApi()
    const seen = arrive({ push: true })
    await waitFor(() => expect(seen).toHaveLength(1))
    // Let the live read land and settle.
    await new Promise((resolve) => setTimeout(resolve, 100))
    await waitFor(() => expect(grid().getByText('Dune')).toBeInTheDocument())
    expect(seen).toHaveLength(1)
  })

  it('does not scroll when the visitor has already scrolled', async () => {
    stubApi()
    const seen = arrive({ push: true })
    fireEvent.wheel(window)
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(seen).toHaveLength(0)
  })

  it('scrolls on a fresh load of the hash (POP at scrollY 0) (#786)', async () => {
    stubApi()
    const seen = arrive({ push: false })
    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toEqual({ id: 'overview', options: { block: 'start' } })
  })

  it('opens the charts on a narrow screen when the hash is #overview (#786)', async () => {
    media.narrow = true
    stubApi()
    arrive({ push: false })
    const toggle = await screen.findByRole('button', {
      name: /Status, ratings and finishes/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById('shelf-charts')).not.toBeNull()
  })

  it('opens the charts on a phone when the hash changes to #overview after load (#786)', async () => {
    media.narrow = true
    stubApi()
    render(
      <MemoryRouter initialEntries={['/shelf/games']}>
        <Link to="#overview">in-page</Link>
        <Routes>
          <Route path="/shelf/games" element={<Games />} />
        </Routes>
      </MemoryRouter>,
    )
    const toggle = await screen.findByRole('button', {
      name: /Status, ratings and finishes/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('link', { name: 'in-page' }))
    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'true'))
  })

  it('leaves the browser’s scroll alone on Back and Forward (POP)', async () => {
    stubApi()
    Object.defineProperty(window, 'scrollY', { value: 300, configurable: true })
    const seen = arrive({ push: false })
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(seen).toHaveLength(0)
  })
})

describe('Games', () => {
  it('renders a poster for every public item', async () => {
    stubApi()
    await renderReady()

    expect(grid().getByText('Dune')).toBeInTheDocument()
    expect(grid().getByText('Gloomhaven')).toBeInTheDocument()
  })

  it('shows the game being played in the Now playing band', async () => {
    stubApi({
      items: [
        ...ITEMS,
        {
          ...ITEMS[0],
          id: 'p',
          type: 'game',
          title: 'Hollow',
          status: 'active',
          favorite: false,
          playing_since: '2026-11-03',
        },
      ],
    })
    await renderReady()

    const band = screen.getByRole('region', { name: 'Now playing' })
    expect(within(band).getByRole('link', { name: /Hollow/ })).toHaveAttribute(
      'href',
      '/shelf/p/',
    )
    expect(band).toHaveTextContent('Playing since Nov 3, 2026')
  })

  it('has no Now playing band when nothing is being played', async () => {
    stubApi()
    await renderReady()

    expect(
      screen.queryByRole('region', { name: 'Now playing' }),
    ).not.toBeInTheDocument()
  })

  it('links each card to its item page', async () => {
    stubApi()
    await renderReady()

    expect(grid().getByRole('link', { name: /Dune/ })).toHaveAttribute(
      'href',
      '/shelf/1/',
    )
  })

  it('adds no from to a card link while the list is in its default state', async () => {
    stubApi()
    await renderReady()

    for (const link of document.querySelectorAll('.poster-grid a')) {
      expect(link.getAttribute('href')).not.toContain('from=')
    }
  })

  it('carries the list state to each card link as from once it is narrowed', async () => {
    stubApi()
    await renderReady('/shelf/games?sort=rating&q=dune')

    const href = grid().getByRole('link', { name: /Dune/ }).getAttribute('href')
    expect(href.startsWith('/shelf/1/?from=')).toBe(true)
    const from = new URLSearchParams(href.split('?')[1]).get('from')
    expect(readFrom(from).query).toBe('dune')
    expect(readFrom(from).sort.value).toBe('rating')
  })

  it('lists the grid order the way listFromState does', async () => {
    stubApi()
    await renderReady('/shelf/games?sort=rating')

    const state = readFrom('sort=rating')
    expect(gridTitles()).toEqual(
      listFromState(ITEMS, state).map((item) => item.title),
    )
  })

  it('shows the figures as stat tiles, from the games-only stats', async () => {
    stubApi({
      stats: {
        ...STATS,
        owned: 68,
        by_status: { finished: 17 },
        finished_this_year: 9,
      },
    })
    await renderReady()

    const tiles = within(document.querySelector('.stat-tiles'))
    expect(tiles.getByText('68')).toBeInTheDocument()
    expect(tiles.getByText('Owned')).toBeInTheDocument()
    expect(tiles.getByText('17')).toBeInTheDocument()
    expect(tiles.getByText('9')).toBeInTheDocument()
    expect(tiles.getByText(/^Finished in \d{4}$/)).toBeInTheDocument()
    expect(document.querySelectorAll('.stat-tiles .stat-tile')).toHaveLength(3)
    expect(tiles.queryByText('Average rating')).not.toBeInTheDocument()
  })

  it('puts the grid before the overview, and drops the strips and cards', async () => {
    stubApi({ status: STATUS_BODY })
    await renderReady()

    const grid = document.querySelector('.poster-grid')
    const overview = document.getElementById('overview')
    const favourites = screen.getByRole('region', { name: 'Favorites' })
    const follows = Node.DOCUMENT_POSITION_FOLLOWING
    expect(grid.compareDocumentPosition(overview) & follows).toBeTruthy()
    expect(overview).toContainElement(favourites)
    expect(overview).toContainElement(document.querySelector('.stat-status'))
    expect(
      screen.getByRole('heading', { level: 2, name: 'Overview' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: 'What it does' }),
    ).not.toBeInTheDocument()
    expect(document.querySelector('.tour-status')).toBeNull()
    expect(document.querySelector('.next-band')).toBeNull()
  })

  it('points to Tour under the overview, with the catalogue line', async () => {
    stubApi({ status: STATUS_BODY })
    await renderReady()

    const line = await screen.findByText(/Catalog of 5,724 titles/)
    expect(line).toHaveTextContent('12 stores watched')
    expect(document.getElementById('overview')).toContainElement(line)
    expect(within(line).getByRole('link', { name: 'Tour' })).toHaveAttribute(
      'href',
      '/shelf/how',
    )
  })

  it('links Tonight, the daily game and the overview from the totals line', async () => {
    stubSnapshot()
    stubApi()
    await renderReady()

    const links = document.querySelector('.shelf-links')
    expect(
      within(links).getByRole('link', { name: /What’s next|Tonight/ }),
    ).toHaveAttribute('href', '/shelf/next')
    expect(
      within(links).getByRole('link', { name: 'Overview' }),
    ).toHaveAttribute('href', '#overview')
  })

  it('labels the filter rows, the sort and the view', async () => {
    stubApi()
    await renderReady()

    expect(screen.getByRole('group', { name: 'Status' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Sort' })).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Time to beat' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Display' })).toBeInTheDocument()
    expect(
      screen.getByRole('list', { name: 'Key to the marks on covers' }),
    ).toBeInTheDocument()
  })

  it('keeps the filters behind a Filters button, closed to begin with (#473)', async () => {
    stubApi()
    await renderReady('/shelf/games', { open: false })

    const button = screen.getByRole('button', { name: /^Filters/ })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    const panel = document.getElementById(button.getAttribute('aria-controls'))
    expect(panel).toHaveAttribute('hidden')
    expect(
      screen.queryByRole('group', { name: 'Status' }),
    ).not.toBeInTheDocument()

    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(panel).not.toHaveAttribute('hidden')
    expect(screen.getByRole('group', { name: 'Status' })).toBeInTheDocument()
  })

  it('says how many filters are on, on the closed button (#473)', async () => {
    stubApi()
    await renderReady()
    await userEvent.click(screen.getByRole('button', { name: /^Finished/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Filters/ }))
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveTextContent(
      'Filters (1 on)',
    )
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('puts the count between the search and the grid, the toggles apart from the filters (#473)', async () => {
    stubApi()
    await renderReady('/shelf/games', { open: false })
    const search = document.getElementById('shelf-search')
    const bar = document.querySelector('.resultbar')
    const controls = document.querySelector('.shelf-toolbar')
    const grid = document.querySelector('.poster-grid')
    const before = (a, b) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(before(search, bar)).toBe(true)
    expect(before(bar, grid)).toBe(true)
    expect(before(controls, grid)).toBe(true)
    // Display toggles sit in their own group, outside the filters panel.
    const panel = document.getElementById(
      screen
        .getByRole('button', { name: /^Filters/ })
        .getAttribute('aria-controls'),
    )
    const display = screen.getByRole('group', { name: 'Display' })
    expect(panel.contains(display)).toBe(false)
    expect(
      within(display).getByRole('button', { name: 'Dim finished' }),
    ).toBeInTheDocument()
  })

  it('names the owner and links back to the site (#470)', async () => {
    stubApi()
    await renderReady('/shelf/games', { open: false })
    expect(screen.getByText('Joey Haas’s shelf')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Part of joey-haas.dev' }),
    ).toHaveAttribute('href', '/')
  })

  it('counts the titles, and offers Clear filters only while filtered', async () => {
    stubApi()
    await renderReady()

    const bar = document.querySelector('.resultbar')
    expect(bar).toHaveTextContent('2 games')
    expect(
      screen.queryByRole('button', { name: 'Clear filters' }),
    ).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^Finished/ }))
    expect(bar).toHaveTextContent('1 of 2 games')

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(bar).toHaveTextContent('2 games')
    expect(gridTitles()).toHaveLength(2)
  })

  it('names the search field for the browser (#651)', async () => {
    stubApi()
    await renderReady()
    expect(screen.getByRole('searchbox')).toHaveAttribute('name', 'q')
  })

  it('clears a search with Clear filters', async () => {
    stubApi()
    await renderReady()

    await userEvent.type(screen.getByRole('searchbox'), 'dune')
    expect(document.querySelector('.resultbar')).toHaveTextContent(
      '1 of 2 games',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(gridTitles()).toHaveLength(2)
  })

  // The button unmounts itself, so focus must be handed on or it falls to the
  // body and a keyboard user restarts from the top of the page.
  it('moves focus to the search field after Clear filters', async () => {
    stubApi()
    await renderReady()

    await userEvent.click(screen.getByRole('button', { name: /^Finished/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByRole('searchbox')).toHaveFocus()
  })

  it('keeps Overview as the one h2, with its blocks one level down', async () => {
    stubApi()
    await renderReady()

    const overview = document.getElementById('overview')
    expect(overview).toHaveAccessibleName('Overview')
    expect(within(overview).getAllByRole('heading', { level: 2 })).toHaveLength(
      1,
    )
    expect(
      within(overview).getByRole('heading', { level: 3, name: 'Ratings' }),
    ).toBeInTheDocument()
  })

  it('has one polite live region over the grid, not two', async () => {
    stubApi()
    await renderReady()
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1)
  })

  it('says in words when the catalog is stale, and not when it is fresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-21T20:00:00Z'))
    stubApi({ status: STATUS_BODY })
    await renderReady()
    const fresh = await screen.findByText(/Catalog of 5,724 titles/)
    expect(fresh).toHaveTextContent('refreshed October 21, 2026')
    expect(fresh).not.toHaveTextContent('not refreshed')
    cleanup()

    vi.setSystemTime(new Date('2026-10-25T00:00:00Z'))
    stubApi({ status: STATUS_BODY })
    await renderReady()
    expect(
      await screen.findByText(/Catalog of 5,724 titles/),
    ).toHaveTextContent(spine.shelf.behindStale)
    expect(spine.shelf.behindStale).toContain(String(STALE_HOURS))
  })

  it('pages the grid by whole rows, and a filter returns to the first page', async () => {
    const many = Array.from({ length: 60 }, (_, index) => ({
      ...ITEMS[0],
      id: `m${index}`,
      title: `Movie ${String(index).padStart(2, '0')}`,
      favorite: false,
      type: 'game',
      status: index % 2 ? 'finished' : 'backlog',
    }))
    stubApi({ items: many, stats: { ...STATS, total: 60 } })
    await renderReady()

    expect(gridTitles()).toHaveLength(28)
    expect(screen.getByText('Showing 28 of 60')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show 28 more' }))
    expect(gridTitles()).toHaveLength(56)

    await userEvent.click(screen.getByRole('button', { name: /^Finished/ }))
    expect(gridTitles()).toHaveLength(28)
    expect(screen.getByText('Showing 28 of 30')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(gridTitles()).toHaveLength(28)
  })

  it("links today's daily game when the shelf has a game to guess", async () => {
    const game = {
      ...ITEMS[0],
      id: '77',
      type: 'game',
      title: 'Sea of Stars',
      platform: 'Nintendo Switch',
      year: 2023,
      genres: ['Role-playing (RPG)'],
      time_to_beat_hours: 30,
      favorite: false,
    }
    stubSnapshot({ items: [...ITEMS, game] })
    await renderReady()
    expect(screen.getByRole('link', { name: daily.entry })).toHaveAttribute(
      'href',
      '/daily',
    )
  })

  it('has no daily game link when no game could be the answer', async () => {
    stubSnapshot()
    await renderReady()
    expect(screen.queryByRole('link', { name: daily.entry })).toBeNull()
  })

  it('has no axe violations on the landing', async () => {
    stubApi({ status: STATUS_BODY })
    await renderReady()
    await screen.findByText(/Catalog of 5,724 titles/)

    // The render container, like the other page tests: the page is drawn
    // without RootLayout's <main>, so the whole body has no landmarks.
    expect(await axeViolations(document.body.firstElementChild)).toEqual([])
  }, 15_000)

  it('shows favourites, highest rated first, up to four', async () => {
    const favourites = [
      { ...ITEMS[0], id: 'a', title: 'Low', rating: 2 },
      { ...ITEMS[0], id: 'b', title: 'High', rating: 10 },
      { ...ITEMS[0], id: 'c', title: 'Mid', rating: 6 },
      { ...ITEMS[0], id: 'd', title: 'Also Mid', rating: 6 },
      { ...ITEMS[0], id: 'e', title: 'Unrated', rating: null },
    ]
    stubApi({ items: favourites })
    await renderReady()

    const row = within(screen.getByRole('region', { name: 'Favorites' }))
    expect(row.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'High',
      'Also Mid',
      'Mid',
      'Low',
    ])
  })

  it('has no favourites row when nothing is a favourite', async () => {
    stubApi({ items: ITEMS.map((item) => ({ ...item, favorite: false })) })
    await renderReady()

    expect(
      screen.queryByRole('region', { name: 'Favorites' }),
    ).not.toBeInTheDocument()
  })

  it('does not ask visitors to pick favourites when there are none', async () => {
    stubApi({ items: ITEMS.map((item) => ({ ...item, favorite: false })) })
    await renderReady()

    expect(screen.queryByText(/pick your favorites/i)).toBeNull()
  })

  it('draws the status bar with named segments and a legend', async () => {
    stubApi({ stats: { ...STATS, by_status: { backlog: 50, finished: 17 } } })
    await renderReady()

    const bar = document.querySelector('.status-bar')
    expect(within(bar).getByRole('img', { name: 'Backlog: 50' })).toBeVisible()
    expect(within(bar).getByRole('img', { name: 'Finished: 17' })).toBeVisible()
    // Segments follow shelf order, not response order.
    expect(
      within(bar)
        .getAllByRole('img')
        .map((segment) => segment.getAttribute('aria-label')),
    ).toEqual(['Backlog: 50', 'Finished: 17'])
    expect(
      within(document.querySelector('.status-legend')).getByText('Backlog'),
    ).toBeInTheDocument()
  })

  it('draws ten rating bars, each focusable and named, with the average', async () => {
    stubApi({
      stats: {
        ...STATS,
        rating_histogram: { 7: 3, 9: 1 },
        average_rating: 7.5,
      },
    })
    await renderReady()

    const ratings = screen.getByRole('region', { name: 'Ratings' })
    const bars = within(ratings).getAllByRole('img')
    expect(bars).toHaveLength(10)
    const seven = within(ratings).getByRole('img', { name: 'Rated 7: 3 items' })
    expect(seven).toHaveAttribute('tabindex', '0')
    expect(
      within(ratings).getByRole('img', { name: 'Rated 9: 1 item' }),
    ).toBeInTheDocument()
    expect(
      within(ratings).getByRole('img', { name: 'Rated 1: 0 items' }),
    ).toBeInTheDocument()
    expect(within(ratings).getByText('7.5')).toBeInTheDocument()
  })

  it('draws twelve months of finishes ending this month', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'))
    stubApi({
      stats: {
        ...STATS,
        finishes_by_month: { '2026-03': 2, '2025-01': 5 },
        finished_this_year: 2,
      },
    })
    await renderReady()

    const finishes = screen.getByRole('region', { name: 'Finishes' })
    const months = within(finishes).getAllByRole('img')
    expect(months).toHaveLength(12)
    expect(months.at(-1)).toHaveAccessibleName('Sep 2026: 0 finished')
    // Reachable by keyboard, like the rating bars: the count is not hover-only.
    expect(months.every((month) => month.tabIndex === 0)).toBe(true)
    expect(months[0]).toHaveAccessibleName('Oct 2025: 0 finished')
    expect(
      within(finishes).getByRole('img', { name: 'Mar 2026: 2 finished' }),
    ).toBeInTheDocument()
    expect(within(finishes).getByText(/2 in 2026/)).toBeInTheDocument()
  })

  it('hides the ratings and finishes blocks when they have no data', async () => {
    stubApi({
      stats: {
        ...STATS,
        rating_histogram: {},
        average_rating: null,
        finishes_by_month: {},
      },
    })
    await renderReady()

    expect(document.querySelector('.status-bar')).not.toBeNull()
    expect(
      screen.queryByRole('region', { name: 'Ratings' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: 'Finishes' }),
    ).not.toBeInTheDocument()
  })

  it('counts the chips from the whole collection', async () => {
    stubApi()
    await renderReady()

    expect(screen.getByRole('button', { name: /Finished/ })).toHaveTextContent(
      '1',
    )
    expect(screen.getByRole('button', { name: /Backlog/ })).toHaveTextContent(
      '1',
    )
    // Nothing is abandoned, so there is no chip for it.
    expect(
      screen.queryByRole('button', { name: /Abandoned/ }),
    ).not.toBeInTheDocument()
  })

  it('shows no comic, and offers no Type chips', async () => {
    stubApi({
      items: [
        ...ITEMS,
        { ...ITEMS[0], id: 'c1', type: 'comic', title: 'Saga' },
      ],
    })
    await renderReady()

    expect(gridTitles()).toEqual(expect.not.arrayContaining(['Saga']))
    expect(gridTitles()).toHaveLength(2)
    expect(screen.getByText('2 games')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: /Comics|Film|Board/ }),
    ).toBeNull()
  })

  it('asks for the games-only stats', async () => {
    stubApi()
    await renderReady()

    const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(
      asked.some((url) => url.includes('/api/public/stats?type=game')),
    ).toBe(true)
  })

  it('searches the shelf by title', async () => {
    stubApi()
    await renderReady()

    await userEvent.type(
      screen.getByRole('searchbox', { name: 'Search games' }),
      'gloom',
    )
    expect(gridTitles()).toEqual(['Gloomhaven'])

    await userEvent.clear(screen.getByRole('searchbox'))
    await userEvent.type(screen.getByRole('searchbox'), 'zelda')
    expect(screen.getByText('No games match “zelda”.')).toBeInTheDocument()
  })

  // The site search's no-match link: /shelf?q=… opens already searched.
  it('starts searched when the URL carries ?q=', async () => {
    stubApi()
    await renderReady('/shelf/games?q=gloom')

    expect(screen.getByRole('searchbox', { name: 'Search games' })).toHaveValue(
      'gloom',
    )
    expect(gridTitles()).toEqual(['Gloomhaven'])
  })

  // Already on /shelf, the no-match link only changes the query string, so
  // the page stays mounted and has to pick the new ?q= up.
  it('follows ?q= when it changes while the page is open', async () => {
    stubApi()
    render(
      <MemoryRouter initialEntries={['/shelf/games']}>
        <Link to="/shelf/games?q=gloom">search gloom</Link>
        <Routes>
          <Route path="/shelf/games" element={<Games />} />
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )
    await userEvent.click(screen.getByRole('link', { name: 'search gloom' }))

    expect(screen.getByRole('searchbox', { name: 'Search games' })).toHaveValue(
      'gloom',
    )
    expect(gridTitles()).toEqual(['Gloomhaven'])
  })

  it('says so when filters match nothing, rather than looking empty', async () => {
    stubApi()
    await renderReady()

    await userEvent.click(screen.getByRole('button', { name: /^Finished/ }))
    await userEvent.type(screen.getByRole('searchbox'), 'Gloom')

    expect(screen.getByText('No games match “Gloom”.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(gridTitles()).toHaveLength(2)
  })

  it('sorts by recently added by default, and re-sorts on request', async () => {
    stubApi()
    await renderReady()

    expect(gridTitles()).toEqual(['Gloomhaven', 'Dune'])

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Sort' }),
      'Title',
    )
    expect(gridTitles()).toEqual(['Dune', 'Gloomhaven'])

    await userEvent.click(screen.getByRole('button', { name: 'Order: A to Z' }))
    expect(gridTitles()).toEqual(['Gloomhaven', 'Dune'])
  })

  // Asserts the seed changes rather than the order: two shuffles of a
  // two-item fixture agree half the time.
  it('reseeds on Shuffle', async () => {
    stubApi()
    await renderReady()

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Sort' }),
      'Random',
    )
    const control = document.querySelector('.sort-control')
    const before = control.getAttribute('data-seed')

    await userEvent.click(screen.getByRole('button', { name: 'Shuffle' }))

    expect(control.getAttribute('data-seed')).not.toBe(before)
  })

  it('switches poster size and remembers it', async () => {
    stubApi()
    await renderReady()

    await userEvent.click(screen.getByRole('button', { name: 'Compact' }))

    expect(document.querySelector('.poster-grid')).toHaveAttribute(
      'data-size',
      'compact',
    )
    expect(localStorage.getItem('shelf.public.size')).toBe('"compact"')
  })

  it('starts from a remembered size and dimming', async () => {
    localStorage.setItem('shelf.public.size', '"compact"')
    localStorage.setItem('shelf.public.dim', 'true')
    stubApi()
    await renderReady()

    expect(document.querySelector('.poster-grid')).toHaveAttribute(
      'data-size',
      'compact',
    )
    expect(grid().getByText('Dune').closest('.poster-card')).toHaveAttribute(
      'data-dimmed',
    )
  })

  it('dims finished items only when asked, and remembers it', async () => {
    stubApi()
    await renderReady()

    const dune = () => grid().getByText('Dune').closest('.poster-card')
    expect(dune()).not.toHaveAttribute('data-dimmed')

    await userEvent.click(screen.getByRole('button', { name: 'Dim finished' }))

    expect(dune()).toHaveAttribute('data-dimmed')
    // Backlog is never dimmed: it is what the toggle is for.
    expect(
      grid().getByText('Gloomhaven').closest('.poster-card'),
    ).not.toHaveAttribute('data-dimmed')
    expect(localStorage.getItem('shelf.public.dim')).toBe('true')
  })

  it('chips, bars and never dims a paused game', async () => {
    const paused = {
      ...ITEMS[1],
      id: '3',
      type: 'game',
      title: 'Elden Ring',
      status: 'paused',
      wanted: false,
    }
    stubApi({
      items: [...ITEMS, paused],
      stats: { ...STATS, by_status: { active: 2, paused: 1, finished: 1 } },
    })
    await renderReady()

    expect(screen.getByRole('button', { name: /Paused/ })).toHaveTextContent(
      '1',
    )
    // Between Playing and Finished, as on the chips.
    expect(
      within(document.querySelector('.status-bar'))
        .getAllByRole('img')
        .map((segment) => segment.getAttribute('aria-label')),
    ).toEqual(['Playing: 2', 'Paused: 1', 'Finished: 1'])

    await userEvent.click(screen.getByRole('button', { name: 'Dim finished' }))
    expect(
      grid().getByText('Elden Ring').closest('.poster-card'),
    ).not.toHaveAttribute('data-dimmed')
  })

  // Storage throws outright in some private-browsing modes.
  it('still renders and toggles when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    stubApi()
    await renderReady()

    await userEvent.click(screen.getByRole('button', { name: 'Compact' }))

    expect(document.querySelector('.poster-grid')).toHaveAttribute(
      'data-size',
      'compact',
    )
  })

  it('shows twelve skeleton cards while loading', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderPage()

    expect(document.querySelectorAll('.skeleton-card')).toHaveLength(12)
  })

  it('announces the cold start rather than showing a bare spinner', async () => {
    // The free tier sleeps after about fifteen minutes; a spinner for thirty
    // seconds reads as broken rather than slow.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    // Fake timers: the notice is a three-second timer, and a real-time wait
    // flaked when a loaded CI runner started it late. afterEach restores them.
    vi.useFakeTimers()
    renderPage()

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(3000))
    expect(screen.getByText(/waking the server/i)).toBeInTheDocument()
  })

  it('reports a failed load instead of an empty collection', async () => {
    stubApi({ itemsOk: false })
    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent(/didn’t load/i)
  })

  it('keeps the header on a failed load, and Try again shows the shelf', async () => {
    let up = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const body = String(url).includes('/api/public/items') ? ITEMS : STATS
        return { ok: up, status: up ? 200 : 500, json: async () => body }
      }),
    )
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent(/didn’t load/i)
    expect(
      screen.getByRole('heading', { level: 1, name: 'Games' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('No games on the shelf yet.')).toBeNull()
    up = true
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect((await screen.findAllByText('Dune')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('treats a live body of the wrong shape as a failed load', async () => {
    // A 200 whose body is not a list would otherwise throw in the render.
    stubApi({ items: { detail: 'not a list' }, stats: { total: 1 } })
    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent(/didn’t load/i)
  })

  it('credits IGDB, and carries no film or comic credit it has no use for', async () => {
    stubApi()
    renderPage()

    expect(await screen.findByRole('link', { name: 'IGDB' })).toHaveAttribute(
      'href',
      'https://www.igdb.com/',
    )
    expect(screen.queryByText(/TMDB/)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Comic Vine' })).toBeNull()
  })

  it('shows a rating as a star and number without claiming one that is absent', async () => {
    stubApi()
    await renderReady()

    expect(screen.getByLabelText('9 out of 10')).toBeInTheDocument()
    // Gloomhaven has no rating, so exactly one rating exists rather
    // than an empty or zero one implying it was rated badly.
    expect(screen.getAllByLabelText(/out of 10/)).toHaveLength(1)
  })

  it('says nothing here yet on an empty collection, and nothing else', async () => {
    stubApi({
      items: [],
      stats: {
        ...STATS,
        total: 0,
        by_type: {},
        by_status: {},
        rating_histogram: {},
        finishes_by_month: {},
        owned: 0,
        finished_this_year: 0,
        average_rating: null,
      },
    })
    renderPage()

    expect(
      await screen.findByText('No games on the shelf yet.'),
    ).toBeInTheDocument()
    expect(document.querySelector('.stat-tiles')).toBeNull()
    expect(document.querySelector('.status-bar')).toBeNull()
    expect(document.querySelector('.shelf-toolbar')).toBeNull()
    expect(
      screen.queryByRole('region', { name: 'Favorites' }),
    ).not.toBeInTheDocument()
  })
})

describe('Games platforms and formats', () => {
  const SWITCH_2 = { platform: 'Nintendo Switch 2' }

  it('has no platform chips while every item is on one platform', async () => {
    stubApi({ items: ITEMS.map((item) => ({ ...item, ...SWITCH_2 })) })
    await renderReady()
    expect(
      screen.queryByRole('group', { name: 'Platform' }),
    ).not.toBeInTheDocument()
  })

  it('filters by platform once there are two', async () => {
    stubApi({
      items: [
        { ...ITEMS[0], ...SWITCH_2 },
        { ...ITEMS[1], platform: 'Nintendo 64' },
      ],
    })
    await renderReady()

    const chips = screen.getByRole('group', { name: 'Platform' })
    await userEvent.click(within(chips).getByRole('button', { name: /64/ }))

    expect(gridTitles()).toEqual(['Gloomhaven'])
  })

  it('states the on-cartridge line with unknowns kept apart', async () => {
    stubApi({
      stats: {
        ...STATS,
        by_format: {
          508: {
            game_card: 61,
            game_key_card: 3,
            code_in_box: 0,
            unknown: 4,
            total: 68,
          },
        },
      },
    })
    await renderReady()

    const block = screen.getByRole('region', { name: 'On cartridge' })
    expect(block.closest('.shelf-stats')).not.toBeNull()
    expect(
      within(block).getByText('Nintendo Switch 2 — 61 of 68'),
    ).toBeInTheDocument()
    expect(
      within(block).getByText('3 Game-Key Cards · 4 not recorded'),
    ).toBeInTheDocument()
  })

  it('labels the ends of the ratings axis and titles every bar', async () => {
    stubApi()
    await renderReady()

    const ratings = screen.getByRole('region', { name: 'Ratings' })
    const axis = ratings.querySelector('.bar-axis')
    expect(axis).toHaveAttribute('aria-hidden', 'true')
    expect([...axis.children].map((label) => label.textContent)).toEqual([
      '1',
      '10',
    ])
    for (const bar of within(ratings).getAllByRole('img')) {
      expect(bar).toHaveAttribute('title', bar.getAttribute('aria-label'))
    }
  })

  it('labels each month of the finishes strip with its initial', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-20T12:00:00Z'))
    stubApi()
    await renderReady()

    const finishes = screen.getByRole('region', { name: 'Finishes' })
    const axis = finishes.querySelector('.bar-axis')
    expect(axis).toHaveAttribute('aria-hidden', 'true')
    expect(axis.textContent).toBe('AMJJASONDJFM')
    for (const bar of within(finishes).getAllByRole('img')) {
      expect(bar).toHaveAttribute('title', bar.getAttribute('aria-label'))
    }
  })

  it('has no on-cartridge line before any format is recorded', async () => {
    stubApi({
      stats: {
        ...STATS,
        by_format: {
          508: {
            game_card: 0,
            game_key_card: 0,
            code_in_box: 0,
            unknown: 9,
            total: 9,
          },
        },
      },
    })
    await renderReady()

    expect(screen.queryByRole('region', { name: 'On cartridge' })).toBeNull()
  })
})

describe('Games snapshot', () => {
  it('paints the snapshot while the server wakes, with no waking notice', async () => {
    stubSnapshot()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    await renderReady()

    expect(gridTitles()).toEqual(['Gloomhaven', 'Dune'])
    expect(screen.queryByText(/waking the server/i)).toBeNull()
  })

  it('replaces the snapshot with live data when it arrives', async () => {
    stubSnapshot({ items: [ITEMS[0]] })
    stubApi()
    renderPage()

    await waitFor(() => expect(gridTitles()).toEqual(['Gloomhaven', 'Dune']))
  })

  it('keeps the snapshot when the live load fails', async () => {
    stubSnapshot()
    stubApi({ itemsOk: false })
    await renderReady()

    await new Promise((done) => setTimeout(done, 50))
    expect(screen.queryByText(/didn’t load/i)).toBeNull()
    expect(gridTitles()).toHaveLength(2)
  })

  it('keeps the snapshot stats when live items load but live stats fail', async () => {
    stubSnapshot({
      items: [ITEMS[0]],
      stats: { ...STATS, owned: 68 },
    })
    stubApi({ statsOk: false })
    renderPage()

    await waitFor(() => expect(gridTitles()).toEqual(['Gloomhaven', 'Dune']))
    const tiles = within(document.querySelector('.stat-tiles'))
    expect(tiles.getByText('68')).toBeInTheDocument()
    expect(tiles.getByText('Owned')).toBeInTheDocument()
  })

  it('ignores a snapshot that arrives after the live data', async () => {
    const releases = []
    vi.mocked(readSnapshot).mockImplementation(
      (name) =>
        new Promise((done) => {
          releases.push(() => done(name === 'items' ? [ITEMS[0]] : STATS))
        }),
    )
    stubApi()
    await renderReady()
    expect(gridTitles()).toEqual(['Gloomhaven', 'Dune'])

    for (const release of releases) release()
    await new Promise((done) => setTimeout(done, 50))
    expect(gridTitles()).toEqual(['Gloomhaven', 'Dune'])
  })
})

describe('Games and What’s next', () => {
  it('leaves the living strips to What’s next', async () => {
    stubSnapshot()
    stubApi()
    await renderReady()

    for (const name of ['Recent picks', 'Coming to cartridge', 'On the radar'])
      expect(screen.queryByRole('heading', { name })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Up next' })).toBeNull()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole('navigation', { name: 'My Shelf sections' }),
    ).toBeInTheDocument()
  })

  it('puts the project line at the foot of the page', async () => {
    stubSnapshot()
    stubApi()
    await renderReady()

    expect(document.querySelector('.attribution .spine-project')).not.toBeNull()
  })

  it('keeps the header and its tabs while loading and on error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    const { unmount } = renderPage()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole('navigation', { name: 'My Shelf sections' }),
    ).toBeInTheDocument()
    unmount()

    stubApi({ itemsOk: false })
    renderPage()
    await screen.findByText(/didn’t load/i)
    expect(
      screen.getByRole('heading', { level: 1, name: 'Games' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('navigation', { name: 'My Shelf sections' }),
    ).toBeInTheDocument()
  })
})

describe('Games header', () => {
  it('names the page Games under the My Shelf band, and links the post and the source', async () => {
    stubApi()
    await renderReady()

    expect(
      screen.getByRole('heading', { level: 1, name: 'Games' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'My Shelf' })).toBeInTheDocument()
    expect(
      screen.getByText(/^A tracker for my physical game and comic collection:/),
    ).toBeInTheDocument()
    expect(screen.getByText(/^I built this myself:/)).toBeInTheDocument()
    // The tab row has its own Tour link; this is the project line's.
    const project = document.querySelector('.spine-project')
    expect(within(project).getByRole('link', { name: /Tour/ })).toHaveAttribute(
      'href',
      '/shelf/how',
    )
    expect(screen.getByRole('link', { name: /Source/ })).toHaveAttribute(
      'href',
      'https://github.com/joeyh92989/joey-haas.dev',
    )
  })

  // A cold start leads with the waking notice, not a project pitch.
  it('keeps the project line out of the loading state', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderPage()

    expect(
      screen.getByRole('heading', { level: 1, name: 'Games' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^I built this myself:/)).toBeNull()
  })
})

describe('Games tags', () => {
  const styled = (n, ...tags) => ({
    ...ITEMS[1],
    id: `t${n}`,
    title: `Game ${n}`,
    wanted: false,
    tags,
  })
  const style = (tag) => ({ group: 'play_style', tag })
  const setting = (tag) => ({ group: 'setting', tag })

  // Ten games: shooter on four, RPG on three, puzzle on one; sci-fi on three.
  const SHELF = [
    styled(1, style('shooter'), setting('sci-fi')),
    styled(2, style('shooter'), setting('sci-fi')),
    styled(3, style('shooter'), setting('horror')),
    styled(4, style('shooter')),
    styled(5, style('rpg'), setting('fantasy')),
    styled(6, style('rpg'), setting('sci-fi')),
    styled(7, style('rpg')),
    styled(8, style('puzzle')),
    styled(9),
    styled(10),
  ]

  it('filters by labelled Play style, Setting and Tone groups', async () => {
    stubApi({ items: SHELF })
    await renderReady()

    for (const name of ['Play style', 'Setting']) {
      expect(screen.getByRole('group', { name })).toBeInTheDocument()
    }
    // Tone has no chip with anything behind it, so it is not drawn.
    expect(screen.queryByRole('group', { name: 'Tone' })).toBeNull()

    await userEvent.click(
      within(screen.getByRole('group', { name: 'Play style' })).getByRole(
        'button',
        { name: /Shooter/ },
      ),
    )
    expect(gridTitles()).toHaveLength(4)
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Setting' })).getByRole(
        'button',
        { name: /Sci-fi/ },
      ),
    )
    expect(gridTitles().sort()).toEqual(['Game 1', 'Game 2'])
  })

  it('counts each chip from the whole shelf', async () => {
    stubApi({ items: SHELF })
    await renderReady()
    const group = screen.getByRole('group', { name: 'Play style' })
    expect(
      within(group).getByRole('button', { name: 'Shooter 4' }),
    ).toBeInTheDocument()
    expect(
      within(group).getByRole('button', { name: 'RPG 3' }),
    ).toBeInTheDocument()
  })

  it('draws no chip that matches more than half the games it is given', async () => {
    const wide = [
      ...SHELF,
      ...[11, 12, 13, 14, 15, 16].map((n) => styled(n, style('shooter'))),
    ]
    stubApi({ items: wide })
    await renderReady()

    // Ten of sixteen are shooters: over half, so no chip for it.
    const group = screen.getByRole('group', { name: 'Play style' })
    expect(within(group).queryByRole('button', { name: /Shooter/ })).toBeNull()
    const total = wide.length
    for (const chip of document.querySelectorAll(
      '.chip-rows .chip[aria-pressed]',
    )) {
      const count = Number(chip.querySelector('.chip-count')?.textContent)
      if (count) expect(count).toBeLessThanOrEqual(total / 2)
    }
  })

  it('leaves out IGDB’s raw genres', async () => {
    stubApi({
      items: SHELF.map((item) => ({ ...item, genres: ['Adventure'] })),
    })
    await renderReady()
    expect(screen.queryByRole('button', { name: /Adventure/ })).toBeNull()
  })

  it('clears the tag filters with Clear filters', async () => {
    stubApi({ items: SHELF })
    await renderReady()
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Play style' })).getByRole(
        'button',
        { name: /Puzzle/ },
      ),
    )
    expect(gridTitles()).toEqual(['Game 8'])
    await userEvent.click(screen.getByRole('button', { name: /Clear filters/ }))
    expect(gridTitles()).toHaveLength(10)
  })
})

// The look (#532): record cards with a catalogue number and a status word,
// the shared search field, and the spine view kept in the URL.
function Where() {
  const { search } = useLocation()
  return <output data-testid="where">{search}</output>
}

async function renderAt(path) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Games />
      <Where />
    </MemoryRouter>,
  )
  await waitFor(() =>
    expect(document.querySelector('.poster-grid')).not.toBeNull(),
  )
  openFilters()
}

const cardNumbers = () =>
  [...document.querySelectorAll('.poster-card [data-strip]')].map(
    (strip) => strip.textContent.match(/No\. \d+/)?.[0],
  )

describe('Games as record cards', () => {
  it('numbers each card by its place on the whole shelf, oldest first', async () => {
    stubApi()
    await renderAt('/shelf/games')
    // Newest first by default: Gloomhaven (No. 002) leads Dune (No. 001).
    expect(gridTitles()).toEqual(['Gloomhaven', 'Dune'])
    expect(cardNumbers()).toEqual(['No. 002', 'No. 001'])
  })

  it('keeps a card’s number when a search or filter narrows the list', async () => {
    stubApi()
    await renderAt('/shelf/games')
    await userEvent.type(screen.getByRole('searchbox'), 'Gloom')
    expect(gridTitles()).toEqual(['Gloomhaven'])
    expect(cardNumbers()).toEqual(['No. 002'])
  })

  it('says each status in words on the strip', async () => {
    stubApi()
    await renderAt('/shelf/games')
    const strips = [...document.querySelectorAll('.poster-card [data-strip]')]
    expect(strips[0]).toHaveTextContent('Backlog')
    expect(strips[1]).toHaveTextContent('Finished')
  })

  it('searches in the shared field, still named by the page', async () => {
    stubApi()
    await renderAt('/shelf/games')
    const field = screen.getByRole('searchbox', { name: spine.games.search })
    expect(field).toHaveAttribute('data-slot', 'input')
    expect(field).toHaveAttribute('id', 'shelf-search')
  })

  it('draws the card grid with wider columns for the strip', async () => {
    stubApi()
    await renderAt('/shelf/games')
    expect(document.querySelector('.poster-grid')).toHaveAttribute(
      'data-layout',
      'records',
    )
  })
})

describe('Games spine view', () => {
  it('opens as cards, never as spines, when the URL says nothing', async () => {
    stubApi()
    await renderAt('/shelf/games')
    expect(document.querySelector('.shelf-spine')).toBeNull()
    expect(screen.getByRole('button', { name: 'Cards' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('opens as spines at ?view=spines, one spine for each card', async () => {
    stubApi()
    await renderAt('/shelf/games?view=spines')
    expect(document.querySelector('.poster-grid')).toHaveAttribute(
      'data-layout',
      'spines',
    )
    const spines = [...document.querySelectorAll('.shelf-spine')]
    expect(spines).toHaveLength(2)
    expect(spines[0]).toHaveAccessibleName(/^Gloomhaven\b/)
    expect(spines[0]).toHaveAccessibleName(/Backlog/)
    expect(spines[0]).toHaveAttribute('href', '/shelf/2/')
    expect(screen.getByRole('button', { name: 'Spines' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('keeps the choice only in the URL, and keeps other parameters', async () => {
    stubApi()
    await renderAt('/shelf/games?q=dune')
    await userEvent.click(screen.getByRole('button', { name: 'Spines' }))
    expect(screen.getByTestId('where')).toHaveTextContent(
      /^\?view=spines&q=dune$/,
    )
    expect(document.querySelectorAll('.shelf-spine')).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Cards' }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\?q=dune$/)
    expect(document.querySelector('.shelf-spine')).toBeNull()
    expect(localStorage.length).toBe(0)
  })

  it('follows the same filters as the cards, and shows the same numbers', async () => {
    stubApi()
    await renderAt('/shelf/games?view=spines')
    await userEvent.type(screen.getByRole('searchbox'), 'Dune')
    const spines = [...document.querySelectorAll('.shelf-spine')]
    expect(spines).toHaveLength(1)
    expect(spines[0]).toHaveTextContent('001')
  })

  it('offers no poster size or dimming over spines', async () => {
    stubApi()
    await renderAt('/shelf/games?view=spines')
    expect(screen.queryByRole('button', { name: 'Compact' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Dim finished' })).toBeNull()
  })

  it('has no axe violations as spines', async () => {
    stubApi()
    await renderAt('/shelf/games?view=spines')
    expect(await axeViolations(document.body.firstElementChild)).toEqual([])
  })

  it('ignores any other value of view', async () => {
    stubApi()
    await renderAt('/shelf/games?view=banana')
    expect(document.querySelector('.shelf-spine')).toBeNull()
  })
})

describe('Games: owned and want list', () => {
  const NEXT = {
    generated_at: '2026-12-06T00:00:00Z',
    tonight: { picks: [], continuing: [] },
    wanted: [],
    buy_now: [
      {
        title: 'Celeste',
        platform: 'Nintendo Switch',
        release_date: '2018-01-25',
        release_precision: 'day',
        cover_url: null,
        igdb_url: 'https://www.igdb.com/games/celeste',
        reasons: [],
      },
    ],
    preorders: [
      {
        title: 'Ravenswatch',
        platform: 'Nintendo Switch 2',
        release_date: '2999-12-10',
        release_precision: 'day',
        cover_url: null,
        igdb_url: null,
        reasons: [],
      },
    ],
    later: [],
    not_on_cartridge: [],
  }

  it('leaves wanted rows out of the grid, the count and the chips', async () => {
    stubApi({ items: [...ITEMS, WANTED] })
    await renderReady()

    expect(gridTitles()).toEqual(['Gloomhaven', 'Dune'])
    expect(screen.getByText('2 games')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Want\b/ })).toBeNull()
  })

  it('keeps a played game I no longer own in the grid, marked, and out of Owned', async () => {
    const sold = {
      ...WANTED,
      id: '10',
      title: 'Sold Quest',
      status: 'finished',
    }
    stubApi({
      items: [...ITEMS, WANTED, sold],
      stats: { ...STATS, owned: 2 },
      next: NEXT,
    })
    await renderReady()

    expect(gridTitles()).toEqual(['Sold Quest', 'Gloomhaven', 'Dune'])
    expect(screen.getByText('3 games')).toBeInTheDocument()
    expect(screen.getAllByText('No longer own')).toHaveLength(1)
    expect(screen.getByRole('tab', { name: /^Owned/ })).toHaveTextContent('2')
    expect(screen.getByText(/No longer own: sold or given away/)).toBeVisible()
    // Only the unplayed want is on the list.
    await userEvent.click(screen.getByRole('tab', { name: /^Want list/ }))
    const marked = screen.getByRole('region', { name: /^Marked on the shelf/ })
    expect(within(marked).getByText('Hollow Knight')).toBeInTheDocument()
    expect(within(marked).queryByText('Sold Quest')).toBeNull()
  })

  it('words the Finished tile over the games I own', async () => {
    stubApi({
      stats: {
        ...STATS,
        owned: 109,
        by_status: { finished: 64 },
        finished_owned: 58,
      },
    })
    await renderReady()

    expect(
      screen.getByText('58 of the 109 I own (53%) · 6 I no longer own'),
    ).toBeInTheDocument()
  })

  it('leaves out "no longer own" when the two counts agree', async () => {
    stubApi({
      stats: { ...STATS, owned: 10, by_status: { finished: 5 } },
    })
    await renderReady()

    expect(screen.getByText('5 of the 10 I own (50%)')).toBeInTheDocument()
  })

  it('shows both tabs with their counts, owned selected', async () => {
    stubApi({ items: [...ITEMS, WANTED], next: NEXT })
    await renderReady()

    const owned = screen.getByRole('tab', { name: /^Owned/ })
    expect(owned).toHaveAttribute('aria-selected', 'true')
    // The tab counts what I own (stats.owned), as the figures do.
    expect(owned).toHaveTextContent('1')
    // 1 Out now + 1 preorder + 1 marked on the shelf.
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /^Want list/ })).toHaveTextContent(
        '3',
      ),
    )
  })

  it('switches to the want list, with its groups and no grid toolbar', async () => {
    stubApi({ items: [...ITEMS, WANTED], next: NEXT })
    await renderReady()
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /^Want list/ })).toHaveTextContent(
        '3',
      ),
    )
    await userEvent.click(screen.getByRole('tab', { name: /^Want list/ }))

    expect(
      screen.getByRole('heading', { level: 2, name: /^Out now/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: /^Preorders/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: /^Marked on the shelf/ }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /^Later/ })).toBeNull()
    expect(screen.getByText('Games I want and do not own yet.')).toBeVisible()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByText('Overview')).toBeNull()
    expect(screen.getByText('Coming Dec 10, 2999')).toBeInTheDocument()
    // The figures row now counts the want list, not the shelf.
    expect(screen.getByText('On the list')).toBeInTheDocument()
    expect(screen.queryByText('Finished')).toBeNull()
  })

  it('opens on the want list at ?show=want and an older ?want=1', async () => {
    for (const path of ['/shelf/games?show=want', '/shelf/games?want=1']) {
      stubApi({ next: NEXT })
      renderPage(path)
      expect(
        await screen.findByRole('tab', { name: /^Want list/, selected: true }),
      ).toBeInTheDocument()
      cleanup()
    }
  })

  it('reads an unknown show as owned', async () => {
    stubApi({ next: NEXT })
    await renderReady('/shelf/games?show=banana')
    expect(screen.getByRole('tab', { name: /^Owned/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('moves between the tabs by arrow key, and has no axe violations', async () => {
    stubApi({ next: NEXT })
    await renderReady('/shelf/games?show=want')
    await screen.findByText('Celeste')

    expect(await axeViolations(document.body.firstElementChild)).toEqual([])
    screen.getByRole('tab', { name: /^Want list/ }).focus()
    await userEvent.keyboard('{ArrowLeft}{Enter}')
    expect(screen.getByRole('tab', { name: /^Owned/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })
})

describe('Games: decade and studio filters', () => {
  const MORE = ITEMS.map((item, index) => ({
    ...item,
    year: index === 0 ? 1998 : 2021,
    creator: index === 0 ? 'Rare' : 'Nintendo',
  }))

  it('reads them from the URL and Clear filters clears both', async () => {
    stubApi({ items: MORE })
    await renderReady('/shelf/games?decade=1990s&studio=Rare')
    expect(document.querySelector('.resultbar')).toHaveTextContent(
      '1 of 2 games',
    )
    expect(screen.getByRole('button', { name: /^1990s/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: /^Rare/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(gridTitles()).toHaveLength(2)
    expect(screen.getByRole('button', { name: /^Rare/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('narrows by a studio chip', async () => {
    stubApi({ items: MORE })
    await renderReady()
    await userEvent.click(screen.getByRole('button', { name: /^Nintendo/ }))
    expect(gridTitles()).toEqual(['Gloomhaven'])
  })
})
