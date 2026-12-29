import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  MemoryRouter,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigationType,
} from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STALE_COPY } from '../content/status.js'
import { spine } from '../content/spine.js'
import { axeViolations } from '../lib/axe.test-util.js'
import { readSnapshot } from '../lib/snapshot.js'
import Item from './Item.jsx'
import runTitle from '../../e2e/fixtures/api/public-comic-run.json'
import bookLine from '../../e2e/fixtures/api/public-comic-book_line.json'
import singleBook from '../../e2e/fixtures/api/public-comic-single_book.json'
import bothTitle from '../../e2e/fixtures/api/public-comic-both.json'
import bothWall from '../../e2e/fixtures/api/public-comic-wall-both.json'

import { resetGridGames, resetListWalks } from '../lib/gameShelf.js'

vi.mock('../lib/snapshot.js', () => ({ readSnapshot: vi.fn() }))

beforeEach(() => {
  resetGridGames()
  resetListWalks()
  vi.mocked(readSnapshot).mockReset()
  vi.mocked(readSnapshot).mockResolvedValue(null)
})

const ID = '11111111-1111-1111-1111-111111111111'

const DETAIL = {
  id: ID,
  type: 'game',
  title: 'Hades',
  year: 2020,
  creator: 'Supergiant Games',
  cover_url: 'https://images.igdb.com/hades.jpg',
  status: 'finished',
  rating: 9,
  favorite: true,
  finished_at: '2026-06-12',
  genres: ['Roguelike', 'Action'],
  tags: [
    { group: 'play_style', tag: 'roguelike' },
    { group: 'setting', tag: 'fantasy' },
    { group: 'tone', tag: 'drama' },
  ],
  community_score: 93.4,
  platforms: ['PC', 'Nintendo Switch'],
  created_at: '2026-01-01T00:00:00Z',
  wanted: false,
  description: 'Defy the god of the dead.',
  community_votes: 512,
  times_completed: 2,
  started_at: '2026-01-02',
  similar_in_collection: [
    { id: 'a', type: 'game', title: 'Dead Cells', cover_url: null },
    { id: 'b', type: 'game', title: 'Celeste', cover_url: null },
  ],
}

function stubApi(response) {
  const fetch = vi.fn(async () => response)
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function stubItem(overrides = {}) {
  return stubApi({
    ok: true,
    status: 200,
    json: async () => ({ ...DETAIL, ...overrides }),
  })
}

function renderPage({ signedIn = false, search = '' } = {}) {
  return render(
    <MemoryRouter initialEntries={[`/shelf/${ID}${search}`]}>
      <Routes>
        <Route element={<Outlet context={{ signedIn }} />}>
          <Route path="/shelf/:id" element={<Item />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

async function renderReady(options) {
  renderPage(options)
  return screen.findByRole('heading', { level: 1, name: 'Hades' })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Item take and lists', () => {
  it('draws the take beside the rating, and the lists after Activity', async () => {
    stubItem({
      take: 'Still holds up.',
      lists: [
        { slug: 'best-of-2026', title: 'Best of 2026', position: 4, count: 5 },
      ],
    })
    await renderReady()
    expect(screen.getByText('Still holds up.')).toBeInTheDocument()
    const panel = screen.getByRole('region', { name: 'On these lists' })
    expect(within(panel).getByText('4 of 5')).toBeInTheDocument()
    expect(
      within(panel).getByRole('link', { name: 'Best of 2026' }),
    ).toHaveAttribute('href', '/shelf/lists/best-of-2026/')
  })

  it('draws neither without a take or lists', async () => {
    stubItem({ take: null, lists: [] })
    await renderReady()
    expect(document.querySelector('blockquote')).toBeNull()
    expect(screen.queryByText('On these lists')).toBeNull()
  })
})

describe('Item opened from a list (from=list:<slug>)', () => {
  const ids = ['a', 'b', ID, 'd', 'e']
  const titles = ['Celeste', 'Tunic', 'Hades', 'Hollow Knight', 'Pizza Tower']
  const entries = ids.map((id, at) => ({
    position: at + 1,
    item: { id, type: 'game', title: titles[at], cover_url: null },
  }))
  function stubWalk(listResponse) {
    const fetch = vi.fn(async (url) => {
      const path = String(url)
      if (path.includes('/api/public/lists/')) return listResponse
      if (path.includes('/api/public/items/')) {
        return { ok: true, status: 200, json: async () => DETAIL }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetch)
    return fetch
  }
  const FROM = '?from=list%3Abest-of-2026'

  it('walks the list in its own order and keeps the from', async () => {
    stubWalk({
      ok: true,
      status: 200,
      json: async () => ({ title: 'Best of 2026', entries }),
    })
    await renderReady({ search: FROM })
    expect(await screen.findByText('3 of 5')).toBeInTheDocument()
    expect(screen.getByText(/In:\s*Best of 2026/)).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: /game/i })
    expect(within(nav).getByRole('link', { name: /Previous/ })).toHaveAttribute(
      'href',
      '/shelf/b/?from=list%3Abest-of-2026',
    )
    expect(within(nav).getByRole('link', { name: /Next/ })).toHaveAttribute(
      'href',
      '/shelf/d/?from=list%3Abest-of-2026',
    )
    expect(screen.getByRole('link', { name: 'Best of 2026' })).toHaveAttribute(
      'href',
      '/shelf/lists/best-of-2026/',
    )
  })

  it('collapses to the plain page when the list cannot be read', async () => {
    stubWalk({ ok: false, status: 404, json: async () => ({}) })
    await renderReady({ search: FROM })
    // While the list read is pending the crumb is the optimistic Lists one
    // and "of 5" is absent too, so only the Games crumb proves the read has
    // failed. Wait on it, then check the rest.
    expect(await screen.findByRole('link', { name: 'Games' })).toHaveAttribute(
      'href',
      '/shelf/games',
    )
    expect(screen.queryByText(/ of 5/)).toBeNull()
    expect(screen.queryByText(/^In:/)).toBeNull()
    // The list is gone: the crumb falls back to Games, not a 404 (#792).
    expect(screen.queryByRole('link', { name: 'Lists' })).toBeNull()
  })

  it('still reads a Games from as before', async () => {
    stubItem()
    await renderReady({ search: '?from=status%3Dfinished' })
    expect(
      screen.getByRole('link', { name: 'Games' }).getAttribute('href'),
    ).toMatch(/^\/shelf\/games\?/)
  })
})

describe('Item URLs (#479)', () => {
  function renderAt(path, signedIn = false) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Outlet context={{ signedIn }} />}>
            <Route path="/shelf/:id" element={<Item />} />
          </Route>
        </Routes>
        <Where />
      </MemoryRouter>,
    )
  }

  it('replaces an id URL with the slug URL once the item says its slug', async () => {
    const fetch = stubItem({ slug: 'hades' })
    renderAt(`/shelf/${ID}/?x=1`)
    await screen.findByRole('heading', { level: 1, name: 'Hades' })
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(
        '/shelf/hades/?x=1',
      ),
    )
    // The slug form is then read by its slug. The re-read is a fetch after
    // the URL changes, so wait for it: under CI load it lands a beat later.
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([url]) =>
          String(url).includes('/api/public/items/hades'),
        ),
      ).toBe(true),
    )
  })

  it('replaces the entry rather than adding one', async () => {
    stubItem({ slug: 'hades' })
    renderAt(`/shelf/${ID}`)
    await screen.findByRole('heading', { level: 1, name: 'Hades' })
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/shelf/hades/'),
    )
    expect(screen.getByTestId('history')).toHaveTextContent('1')
  })

  it('reads a slug URL by its slug and stays put', async () => {
    const fetch = stubItem({ slug: 'hades' })
    renderAt('/shelf/hades')
    await screen.findByRole('heading', { level: 1, name: 'Hades' })
    expect(String(fetch.mock.calls[0][0])).toContain('/api/public/items/hades')
    expect(screen.getByTestId('where')).toHaveTextContent('/shelf/hades')
    expect(screen.getByTestId('where')).not.toHaveTextContent('/shelf/hades/')
  })

  it('leaves an id URL alone when the API has no slug yet', async () => {
    stubItem()
    renderAt(`/shelf/${ID}`)
    await screen.findByRole('heading', { level: 1, name: 'Hades' })
    expect(screen.getByTestId('where')).toHaveTextContent(`/shelf/${ID}`)
  })

  it('shows not-found for an unknown key and does not redirect', async () => {
    stubApi({ ok: false, status: 404, json: async () => ({}) })
    renderAt('/shelf/no-such-game')
    await screen.findByRole('heading', { level: 1, name: /not found|lost/i })
    expect(screen.getByTestId('where')).toHaveTextContent('/shelf/no-such-game')
  })

  it('redirects from the snapshot slug before the API answers', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([{ ...DETAIL, slug: 'hades' }])
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderAt(`/shelf/${ID}`)
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/shelf/hades/'),
    )
  })
})

function Where() {
  const location = useLocation()
  const type = useNavigationType()
  return (
    <>
      <output data-testid="where">
        {location.pathname}
        {location.search}
      </output>
      <output data-testid="history">{type === 'REPLACE' ? 1 : 0}</output>
    </>
  )
}

/** Fake the layout jsdom lacks: a clamped paragraph taller (or not) than its box. */
function overflowing(yes) {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => (yes ? 200 : 100),
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 100,
  })
}

afterEach(() => {
  delete HTMLElement.prototype.scrollHeight
  delete HTMLElement.prototype.clientHeight
})

describe('Item', () => {
  it('fetches the public item by its id', async () => {
    const fetch = stubItem()
    await renderReady()
    const itemCalls = fetch.mock.calls.filter(([url]) =>
      String(url).includes(`/api/public/items/${ID}`),
    )
    expect(itemCalls).toHaveLength(1)
  })

  it('opens with the breadcrumb, then the cover, title, year, creator, status in words', async () => {
    stubItem()
    await renderReady()

    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(
      within(crumbs).getByRole('link', { name: 'My Shelf' }),
    ).toHaveAttribute('href', '/shelf')
    expect(crumbs.querySelector('[aria-current="page"]')).toHaveTextContent(
      DETAIL.title,
    )
    expect(document.querySelector('.item-hero')).toBeNull()
    expect(document.querySelector('.item-cover img')).toHaveAttribute(
      'src',
      DETAIL.cover_url,
    )
    expect(
      screen.getByText('Released 2020 · Supergiant Games'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Finished twice · last Jun 2026'),
    ).toBeInTheDocument()
  })

  it('dates a single finish by its month', async () => {
    stubItem({ times_completed: 1 })
    await renderReady()
    expect(screen.getByText('Finished · June 2026')).toBeInTheDocument()
  })

  it('shows the placeholder without a cover', async () => {
    stubItem({ cover_url: null })
    await renderReady()

    expect(document.querySelector('.cover-placeholder')).not.toBeNull()
  })

  it('names other statuses in words', async () => {
    stubItem({ status: 'abandoned', finished_at: null, times_completed: 0 })
    await renderReady()
    expect(screen.getByText('Abandoned')).toBeInTheDocument()
  })

  it('dates a first playthrough from its start', async () => {
    stubItem({ status: 'active', finished_at: null, times_completed: 0 })
    await renderReady()
    expect(screen.getByText('Playing · since Jan 2, 2026')).toBeInTheDocument()
  })

  it('dates a retry from its own run, not the abandoned one', async () => {
    stubItem({
      status: 'active',
      finished_at: null,
      times_completed: 0,
      playing_since: '2026-10-30',
    })
    await renderReady()
    expect(screen.getByText('Playing · since Oct 30, 2026')).toBeInTheDocument()
  })

  it('says again for a replay in progress, not the first run’s start', async () => {
    stubItem({ status: 'active', times_completed: 1 })
    await renderReady()
    expect(document.querySelector('.item-status')).toHaveTextContent(
      /^Playing again$/,
    )
    expect(
      within(document.querySelector('.item-facts')).getByText(
        'Playing again · last finished Jun 12, 2026',
      ),
    ).toBeInTheDocument()
  })

  it('dates a paused game from its pause', async () => {
    stubItem({
      status: 'paused',
      finished_at: null,
      times_completed: 0,
      paused_on: '2026-08-03',
    })
    await renderReady()
    expect(screen.getByText('Paused · since Aug 2026')).toBeInTheDocument()
  })

  function groups() {
    return [
      ...document.querySelectorAll('.item-groups > div, .item-facts > div'),
    ]
      .filter((group) => group.querySelector('.item-chips'))
      .map((group) => [
        group.querySelector('dt').textContent,
        [...group.querySelectorAll('li')].map((chip) => [
          chip.textContent,
          chip.classList.contains('item-chip-muted'),
        ]),
      ])
  }

  it('draws the tags in labelled groups and the platforms in their own row', async () => {
    stubItem()
    await renderReady()
    expect(groups()).toEqual([
      [
        'Platforms',
        [
          ['PC', true],
          ['Nintendo Switch', true],
        ],
      ],
      ['Play style', [['Roguelike', false]]],
      ['Setting', [['Fantasy', false]]],
      ['Tone', [['Drama', false]]],
    ])
  })

  it('never mixes a platform into a tag group or a raw genre into the tags', async () => {
    stubItem()
    await renderReady()
    const [platforms, style] = groups()
    expect(style[1].map(([name]) => name)).not.toContain('PC')
    expect(platforms[1].map(([name]) => name)).not.toContain('Roguelike')
    // IGDB's own genres ("Action") are not shown.
    expect(screen.queryByText('Action')).toBeNull()
  })

  it('omits a group that would be empty', async () => {
    stubItem({ tags: [], platforms: [] })
    await renderReady()
    expect(groups()).toEqual([])
  })

  it('shows only the tag groups when there is no platform', async () => {
    stubItem({ platforms: [] })
    await renderReady()
    expect(groups().map(([label]) => label)).toEqual([
      'Play style',
      'Setting',
      'Tone',
    ])
  })

  it('says Caught up for a comic whose owned issues are all read', async () => {
    stubItem({
      ...SAGA,
      title: DETAIL.title,
      status: 'backlog',
      comic: { ...SAGA.comic, caught_up: true, status: 'backlog' },
    })
    await renderReady()
    expect(document.querySelector('.item-status')).toHaveTextContent(
      'Caught up',
    )
  })

  it('names a comic series’ tags by Genre, Based on and Form', async () => {
    stubItem({
      type: 'comic',
      platforms: [],
      tags: [
        { group: 'genre', tag: 'horror' },
        { group: 'based_on', tag: 'original' },
        { group: 'form', tag: 'ongoing' },
      ],
    })
    await renderReady()
    expect(groups()).toEqual([
      ['Genre', [['Horror', false]]],
      ['Based on', [['Original', false]]],
      ['Form', [['Ongoing', false]]],
    ])
  })

  it('clamps the description, and More and Less toggle the clamp', async () => {
    overflowing(true)
    stubItem()
    await renderReady()

    const description = screen.getByText('Defy the god of the dead.')
    expect(description).toHaveClass('clamp-6')

    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(description).not.toHaveClass('clamp-6')

    await userEvent.click(screen.getByRole('button', { name: 'Less' }))
    expect(description).toHaveClass('clamp-6')
  })

  it('offers no More when the description fits its clamp', async () => {
    overflowing(false)
    stubItem()
    await renderReady()
    expect(screen.getByText('Defy the god of the dead.')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'More' }),
    ).not.toBeInTheDocument()
  })

  it('keeps Less once expanded, and sizes More for a phone', async () => {
    overflowing(true)
    stubItem()
    await renderReady()
    const more = screen.getByRole('button', { name: 'More' })
    expect(more).toHaveClass('tap-phone')
    await userEvent.click(more)
    // Unclamped, the text fits by definition; Less must stay.
    overflowing(false)
    expect(screen.getByRole('button', { name: 'Less' })).toBeInTheDocument()
  })

  // Comic Vine descriptions arrive as HTML; the page shows the text, never
  // the markup, and never renders it as HTML.
  it('shows a description as text, not markup', async () => {
    stubItem({ description: '<p>An <b>issue</b> summary.</p>' })
    await renderReady()
    expect(screen.getByText('An issue summary.')).toBeInTheDocument()
    expect(document.querySelector('.item-description b')).toBeNull()
  })

  it('has no description block when the snapshot has none', async () => {
    stubItem({ description: null })
    await renderReady()
    expect(document.querySelector('.item-description')).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'More' }),
    ).not.toBeInTheDocument()
  })

  it('shows the rating in the header, and the community and played facts in the rail', async () => {
    stubItem()
    await renderReady()

    const header = within(document.querySelector('.item-record'))
    expect(header.getByRole('img', { name: '9 out of 10' })).toHaveTextContent(
      '★9',
    )
    // The Rating already names "out of 10"; the visible suffix is not read twice.
    expect(header.getByText(spine.item.outOfTen)).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    // The old rating tile's "9 / 10" figure is gone with the tiles.
    expect(screen.queryByText('9 / 10')).not.toBeInTheDocument()
    const rail = within(document.querySelector('.item-facts'))
    expect(rail.getByText('93 / 100 (IGDB)')).toBeInTheDocument()
    expect(rail.getByText('512 votes')).toBeInTheDocument()
    expect(rail.getByText('Finished 2 times')).toBeInTheDocument()
    expect(rail.getByText('Jan 2, 2026 → Jun 12, 2026')).toBeInTheDocument()
  })

  it.each(['movie', 'boardgame'])(
    'keeps the cover-and-tiles layout for a %s',
    async (type) => {
      stubItem({ type, title: 'Hades' })
      await renderReady()
      expect(document.querySelector('.item-record')).toBeNull()
      expect(document.querySelector('.item-facts')).toBeNull()
      expect(document.querySelector('.item-head')).not.toBeNull()
      expect(screen.getByText('My rating')).toBeInTheDocument()
      // Year and creator stay under the title, and the description shows.
      expect(screen.getByText('2020 · Supergiant Games')).toBeInTheDocument()
      expect(screen.getByText('Defy the god of the dead.')).toBeInTheDocument()
    },
  )

  it('spans the dated finishes in the Played fact', async () => {
    stubItem({ finishes: ['2024-03-09', '2026-06-12'] })
    await renderReady()
    const rail = within(document.querySelector('.item-facts'))
    expect(rail.getByText('Finished 2 times')).toBeInTheDocument()
    expect(
      rail.getByText('Last Jun 12, 2026 · first Mar 2024'),
    ).toBeInTheDocument()
  })

  it('says Finished once for one finish', async () => {
    stubItem({ times_completed: 1 })
    await renderReady()
    expect(
      within(document.querySelector('.item-facts')).getByText('Finished once'),
    ).toBeInTheDocument()
  })

  it('says Not rated, hides Community, and hides Played when there is nothing to show', async () => {
    stubItem({
      rating: null,
      community_score: null,
      times_completed: 0,
      started_at: null,
      finished_at: null,
      status: 'backlog',
    })
    await renderReady()

    expect(
      within(document.querySelector('.item-record')).getByText('Not rated'),
    ).toBeInTheDocument()
    const rail = within(document.querySelector('.item-facts'))
    expect(rail.queryByText('Community')).not.toBeInTheDocument()
    expect(rail.queryByText('Played')).not.toBeInTheDocument()
  })

  it('shows more from this shelf as linked cards', async () => {
    stubItem()
    await renderReady()

    const strip = screen.getByRole('region', { name: 'More from this shelf' })
    expect(
      within(strip).getByRole('link', { name: 'Dead Cells' }),
    ).toHaveAttribute('href', '/shelf/a/')
    expect(within(strip).getAllByRole('link')).toHaveLength(2)
  })

  it('draws more from this shelf as record cards that wrap titles, in four columns', async () => {
    stubItem()
    await renderReady()

    const strip = screen.getByRole('region', { name: 'More from this shelf' })
    const list = within(strip).getByRole('list')
    expect(list.className).toContain('min-[701px]:grid-cols-4')
    const cards = strip.querySelectorAll('[data-slot="card"]')
    expect(cards).toHaveLength(2)
    // No catalogue number (not a numbered collection), the status word instead.
    expect(strip.textContent).not.toMatch(/No\. \d/)
    expect(within(strip).queryByText('Dead Cells')).not.toHaveClass('truncate')
  })

  it('has no strip when nothing is similar', async () => {
    stubItem({ similar_in_collection: [] })
    await renderReady()
    expect(
      screen.queryByRole('region', { name: 'More from this shelf' }),
    ).not.toBeInTheDocument()
  })

  it('renders NotFound on a 404', async () => {
    stubApi({
      ok: false,
      status: 404,
      json: async () => ({ detail: 'Not found' }),
    })
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'Not found' }),
    ).toBeInTheDocument()
  })

  it.each([404, 422])(
    'renders NotFound, not the retry state, on a %i for an unknown id',
    async (status) => {
      stubApi({
        ok: false,
        status,
        json: async () => ({ detail: 'Unknown item' }),
      })
      renderPage()
      expect(
        await screen.findByRole('heading', { name: 'Not found' }),
      ).toBeInTheDocument()
      expect(screen.queryByText(/didn’t load/i)).not.toBeInTheDocument()
    },
  )

  it('reports any other failure, with a heading', async () => {
    stubApi({ ok: false, status: 500, json: async () => ({}) })
    renderPage()
    expect(await screen.findByText(/didn’t load/i)).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('keeps the same breadcrumb while loading and when it failed', async () => {
    stubApi({ ok: false, status: 500, json: async () => ({}) })
    renderPage()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(crumbs).getByRole('link', { name: 'My Shelf' })).toBeVisible()
    await screen.findByText(/didn’t load/i)
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible()
  })

  it('shows the item after Try again', async () => {
    const answers = [
      { ok: false, status: 500, json: async () => ({}) },
      { ok: true, status: 200, json: async () => DETAIL },
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (answers.length > 1 ? answers.shift() : answers[0])),
    )
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    )
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Hades' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('announces the cold start while the server wakes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderPage()

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await waitFor(
      () => expect(screen.getByText(/waking the server/i)).toBeInTheDocument(),
      // The line appears after 3 s of real time; leave room for a loaded runner.
      { timeout: 9000 },
    )
  })

  it('draws the page’s shape, not a bare line, for an item the snapshot lacks', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([])
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    const { container } = renderPage()
    expect(container.querySelector('.item-skeleton')).not.toBeNull()
    expect(
      await screen.findByText(/waking the server/i, {}, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(container.querySelector('.item-skeleton')).not.toBeNull()
  })

  it('swaps the skeleton for the error and Try again when the read fails', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([])
    stubApi({ ok: false, status: 500, json: async () => ({}) })
    const { container } = renderPage()
    expect(await screen.findByText(/didn’t load/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(container.querySelector('.item-skeleton')).toBeNull()
  })

  it('links to the edit page when signed in', async () => {
    stubItem()
    await renderReady({ signedIn: true })
    expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute(
      'href',
      `/admin/collection/${ID}`,
    )
  })

  it('offers Save card on a game, beside Edit when signed in', async () => {
    stubItem()
    await renderReady({ signedIn: true })
    expect(
      screen.getByRole('button', { name: 'Save card' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit' })).toBeInTheDocument()
  })

  it('offers Save card to a visitor who is not signed in', async () => {
    stubItem()
    await renderReady()
    expect(
      screen.getByRole('button', { name: 'Save card' }),
    ).toBeInTheDocument()
  })

  // The layout already knows; the page must not ask the API again.
  it('shows no edit link, and makes no session check, when signed out', async () => {
    const fetch = stubItem()
    await renderReady()
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument()
    expect(fetch.mock.calls.map((call) => String(call[0]))).not.toContainEqual(
      expect.stringContaining('/api/auth/me'),
    )
  })

  it('renders outside the layout without throwing', async () => {
    stubItem()
    render(
      <MemoryRouter initialEntries={[`/shelf/${ID}`]}>
        <Routes>
          <Route path="/shelf/:id" element={<Item />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Hades' }),
    ).toBeInTheDocument()
  })
})

describe('Item title', () => {
  beforeEach(() => {
    document.title = 'Stale'
  })

  it('is My Shelf until the item is known', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderPage()
    expect(document.title).toBe('My Shelf · Joey Haas')
  })

  it('names the item once it loads', async () => {
    stubItem()
    await renderReady()
    // The title is set by a passive effect, which React flushes after the
    // commit that put the heading on screen: wait for it, don't read it.
    await waitFor(() => expect(document.title).toBe('Hades · My Shelf'))
  })

  it('names the item from the snapshot while the server wakes', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([
      {
        id: ID,
        type: 'game',
        title: 'Hades',
        cover_url: null,
        genres: [],
        platforms: [],
      },
    ])
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderPage()
    await waitFor(() => expect(document.title).toBe('Hades · My Shelf'))
  })

  it('leaves the title to NotFound on a 404', async () => {
    stubApi({ ok: false, status: 404, json: async () => ({}) })
    renderPage()
    await screen.findByRole('heading', { name: 'Not found' })
    await waitFor(() => expect(document.title).toBe('Not found · Joey Haas'))
  })
})

describe('Item copy details', () => {
  const COPY = {
    platform: 'Nintendo Switch',
    platforms: ['PC', 'Nintendo Switch', 'PlayStation 4'],
    themes: ['Fantasy'],
    physical_format: 'game_card',
    completeness: 'cib',
  }

  function chips() {
    return [...document.querySelectorAll('.item-chips li')].map((chip) => [
      chip.textContent,
      chip.classList.contains('item-chip-muted'),
    ])
  }

  it('keeps the game in the chips and the copy on its own line', async () => {
    stubItem(COPY)
    await renderReady()

    expect(chips()).toEqual([
      ['PC', true],
      ['Nintendo Switch', false],
      ['PlayStation 4', true],
      ['Roguelike', false],
      ['Fantasy', false],
      ['Drama', false],
    ])
    expect(
      screen.getByText(
        'Nintendo Switch · Full game on cartridge · Complete in box',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('My copy')).toBeInTheDocument()
  })

  it.each([
    ['game_key_card', 'Game-Key Card'],
    ['code_in_box', 'Code in a box'],
    ['disc', 'Disc'],
  ])('names a %s copy', async (format, label) => {
    stubItem({ ...COPY, physical_format: format })
    await renderReady()
    expect(
      screen.getByText(`Nintendo Switch · ${label} · Complete in box`),
    ).toBeInTheDocument()
  })

  it('says a Switch 2 copy with no recorded format is unrecorded', async () => {
    stubItem({ ...COPY, platform: 'Nintendo Switch 2', physical_format: null })
    await renderReady()
    expect(
      screen.getByText(
        'Nintendo Switch 2 · Format not recorded · Complete in box',
      ),
    ).toBeInTheDocument()
  })

  it('leaves the format out of My copy for another platform with no format', async () => {
    stubItem({ ...COPY, physical_format: null, completeness: null })
    await renderReady()
    expect(document.querySelector('.item-copy')).toHaveTextContent(
      /^Nintendo Switch$/,
    )
    expect(screen.queryByText(/Format not recorded/)).toBeNull()
  })

  it.each([
    [
      { normally: 11.6, completely: 18.2 },
      [
        ['Main story', '≈ 12 h'],
        ['To complete', '18 h'],
      ],
    ],
    [{ normally: 4.4, completely: null }, [['Main story', '≈ 4 h']]],
    [{ normally: null, completely: 18.2 }, [['To complete', '18 h']]],
  ])('shows time to beat with named figures', async (timeToBeat, figures) => {
    stubItem({ time_to_beat: { hastily: null, count: 3, ...timeToBeat } })
    await renderReady()
    const rail = within(document.querySelector('.item-facts'))
    expect(rail.getByText('Time to beat')).toBeInTheDocument()
    expect(rail.getByText('IGDB’s estimate')).toBeInTheDocument()
    const rows = [...document.querySelectorAll('.item-ttb')].map((row) => [
      row.children[0].textContent,
      row.children[1].textContent,
    ])
    expect(rows).toEqual(figures)
  })

  it('has no time-to-beat tile without data', async () => {
    stubItem({ time_to_beat: null })
    await renderReady()
    expect(screen.queryByText('Time to beat')).not.toBeInTheDocument()
  })
})

describe('Item voice and copy', () => {
  it.each([false, true])(
    'reads My rating (signed in: %s)',
    async (signedIn) => {
      stubItem()
      await renderReady({ signedIn })
      expect(screen.getByText('My rating')).toBeInTheDocument()
      expect(screen.queryByText('Your rating')).toBeNull()
    },
  )

  it('says what platform a wanted game is wanted for', async () => {
    stubItem({ wanted: true, platform: 'Nintendo Switch 2' })
    await renderReady()
    expect(screen.getByText('Wanted for Nintendo Switch 2')).toBeInTheDocument()
    expect(screen.queryByText(/^My copy/)).toBeNull()
  })

  it('says a wanted game with no platform is on the want list', async () => {
    stubItem({ wanted: true, platform: null })
    await renderReady()
    expect(screen.getByText('On my want list')).toBeInTheDocument()
  })
})

describe('Item snapshot preview', () => {
  const ROW = {
    id: ID,
    type: 'game',
    title: 'Hades',
    year: 2020,
    creator: 'Supergiant Games',
    cover_url: 'https://images.igdb.com/hades.jpg',
    status: 'finished',
    rating: 9,
    favorite: true,
    finished_at: '2026-06-12',
    genres: ['Roguelike', 'Action'],
    community_score: 93.4,
    platforms: ['PC', 'Nintendo Switch'],
    created_at: '2026-01-01T00:00:00Z',
    wanted: false,
    platform: 'Nintendo Switch',
    physical_format: 'game_card',
    completeness: null,
    pinned: false,
  }

  it('paints the card fields from the snapshot while the server wakes', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([ROW])
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    await renderReady()

    expect(screen.getByRole('img', { name: '9 out of 10' })).toHaveTextContent(
      '★9',
    )
    expect(
      screen.getByText('Nintendo Switch · Full game on cartridge'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Defy the god of the dead.')).toBeNull()
    expect(screen.queryByText('Community')).toBeNull()
    expect(screen.queryByText(/waking the server/i)).toBeNull()
  })

  it('keeps the preview up and says the server is waking once the wait is long', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([ROW])
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    await renderReady()
    expect(screen.queryByRole('status')).toBeNull()
    expect(
      await screen.findByText(/waking the server/i, {}, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Hades' }),
    ).toBeInTheDocument()
  })

  it('adds the detail when the API answers', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([ROW])
    stubItem()
    await renderReady()
    expect(
      await screen.findByText('Defy the god of the dead.'),
    ).toBeInTheDocument()
  })

  it('believes the API over the snapshot about a removed item', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([ROW])
    stubApi({ ok: false, status: 404, json: async () => ({}) })
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'Not found' }),
    ).toBeInTheDocument()
  })

  it('keeps the painted fields when the detail fails', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([ROW])
    stubApi({ ok: false, status: 500, json: async () => ({}) })
    await renderReady()
    expect(await screen.findByText(STALE_COPY)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    // The preview stays up with a note; the error page would replace it.
    expect(
      screen.getByRole('heading', { level: 1, name: 'Hades' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

const SAGA = {
  ...DETAIL,
  type: 'comic',
  title: 'Saga',
  year: 2012,
  creator: 'Image',
  status: 'active',
  rating: null,
  favorite: false,
  finished_at: null,
  genres: [],
  community_score: null,
  platforms: [],
  description: '<p>An epic space opera.</p>',
  community_votes: null,
  times_completed: 0,
  started_at: null,
  similar_in_collection: [],
  comic: {
    publisher: 'Image',
    owned_text: '1–4, 6–8',
    released: 8,
    ongoing: true,
    run_state: 'gaps',
    missing: 1,
    segments: [
      { kind: 'owned', length: 4 },
      { kind: 'missing', length: 1 },
      { kind: 'owned', length: 3 },
    ],
    read_to: 3,
    read: 3,
    editions: [{ kind: 'TPB', label: 'Vol. 2', from_issue: 6, to_issue: 8 }],
    next_issue: { number: '9', store_date: '2026-11-12' },
    shelf_format: 'trades',
    as_of: '2026-10-30',
  },
}

const SERIES = spine.comics.series

function stubSaga(comic = {}) {
  return stubItem({ ...SAGA, comic: { ...SAGA.comic, ...comic } })
}

async function renderSaga(options) {
  renderPage(options)
  return screen.findByRole('heading', { level: 1, name: 'Saga' })
}

/** The run box's tiles, as [text, kind] in order. */
function tiles() {
  return [...document.querySelectorAll('.run-box > *')].map((tile) => [
    tile.textContent,
    tile.dataset.k,
  ])
}

const box = () => document.querySelector('.run-box')

describe('Item series page (AC5)', () => {
  it('names the comic, its publisher and that it is ongoing, in comic words', async () => {
    stubSaga()
    await renderSaga()
    expect(
      screen.getByText('Comic · Image · 2012 – ongoing'),
    ).toBeInTheDocument()
    expect(document.querySelector('.item-status')).toHaveTextContent('Reading')
  })

  it('puts a series under Comics in the trail, as its issue pages do', async () => {
    stubSaga()
    await renderSaga()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(
      within(crumbs).getByRole('link', { name: 'Comics' }),
    ).toHaveAttribute('href', '/shelf/comics')
    expect(crumbs.querySelector('[aria-current="page"]')).toHaveTextContent(
      'Saga',
    )
  })

  it('states the run with its pill, then what is next', async () => {
    stubSaga()
    await renderSaga()
    const sum = document.querySelector('.comic-sum')
    expect(sum).toHaveTextContent('7 of 8+ 1 missing')
    expect(sum).toHaveTextContent('Trades')
    const next = screen.getByRole('region', { name: 'What’s next' })
    expect(next).toHaveTextContent('Next to read#44 unread')
    expect(next).toHaveTextContent('First gap#51 missing')
    expect(next).toHaveTextContent('Next out#9Nov 12')
  })

  it('names the edition the next issue to read is in', async () => {
    stubSaga({ read_to: 5, read: 4 })
    await renderSaga()
    expect(
      screen.getByRole('region', { name: 'What’s next' }),
    ).toHaveTextContent('Next to read#6in Vol. 2')
  })

  it('dates the run of an ongoing series', async () => {
    stubSaga()
    await renderSaga()
    expect(document.querySelector('.comic-sum')).toHaveTextContent(
      'as of Oct 2026',
    )
  })

  it('shows Next out only with a dated next issue (AC8)', async () => {
    stubSaga({ next_issue: null })
    await renderSaga()
    expect(
      screen.getByRole('region', { name: 'What’s next' }),
    ).not.toHaveTextContent('Next out')
  })

  it('says All read, and the run state with no gaps', async () => {
    stubSaga({
      owned_text: '1–8',
      missing: 0,
      run_state: 'up_to_date',
      read_to: 8,
      read: 8,
    })
    await renderSaga()
    const next = screen.getByRole('region', { name: 'What’s next' })
    expect(next).toHaveTextContent('ReadingAll readthrough #8')
    expect(next).toHaveTextContent('RunUp to date8 of 8+')
  })

  it('draws a short run as its box: an edition as one book, no lanes', async () => {
    stubSaga()
    await renderSaga()
    expect(tiles()).toEqual([
      ['1', 'read'],
      ['2', 'read'],
      ['3', 'read'],
      ['4', 'owned'],
      ['5', 'missing'],
      ['Vol. 26–8', 'owned'],
      ['9', 'upcoming'],
    ])
    // Twelve issues or fewer: the cells already show everything.
    expect(document.querySelector('.lanes')).toBeNull()
    expect(document.querySelector('.comic-sentence')).toHaveTextContent(
      'I own #1–4, 6–8 and have read to #3.',
    )
  })

  it('draws the lanes above the box for a longer run', async () => {
    stubSaga({ owned_text: '1–30', released: 40, missing: 10 })
    await renderSaga()
    expect(
      screen.getByRole('img', {
        name: '30 of 40 issues owned, 10 missing, series still coming out, read to number 3',
      }),
    ).toBeInTheDocument()
  })

  it('puts the run before the editions and About (AC7)', async () => {
    stubSaga()
    await renderSaga()
    const order = [...document.querySelectorAll('.item-card h2')].map(
      (heading) => heading.textContent,
    )
    expect(order).toEqual(['The run', SERIES.editions, SERIES.about])
  })

  it.each([
    [
      'a want',
      { owned_text: '', editions: [], released: 58 },
      { wanted: true },
      'Nothing owned yet. 58 issues are out so far.',
    ],
    [
      'a run with no issues recorded',
      { owned_text: '', editions: [] },
      {},
      'On the shelf, but which issues isn’t recorded yet.',
    ],
  ])(
    'draws a dashed box and no run card for %s',
    async (_, comic, item, text) => {
      stubItem({ ...SAGA, ...item, comic: { ...SAGA.comic, ...comic } })
      await renderSaga()
      expect(document.querySelector('.empty-state')).toHaveTextContent(text)
      expect(screen.queryByRole('heading', { name: 'The run' })).toBeNull()
    },
  )

  it('lists the editions with what each collects', async () => {
    stubSaga()
    await renderSaga()
    const editions = screen.getByRole('region', { name: SERIES.editions })
    expect(editions).toHaveTextContent('TPB')
    expect(editions).toHaveTextContent('Vol. 2')
    expect(editions).toHaveTextContent('collects #6–8')
  })

  it('has no Editions card without editions', async () => {
    stubSaga({ editions: [] })
    await renderSaga()
    expect(
      screen.queryByRole('region', { name: SERIES.editions }),
    ).not.toBeInTheDocument()
  })

  it('shows About as text and credits Comic Vine', async () => {
    stubSaga()
    await renderSaga()
    const about = screen.getByRole('region', { name: SERIES.about })
    expect(about).toHaveTextContent('An epic space opera.')
    expect(
      within(about).getByRole('link', { name: 'Comic Vine' }),
    ).toHaveAttribute('href', 'https://comicvine.gamespot.com/')
    expect(document.querySelector('.item-attribution')).toHaveTextContent(
      'Comic data from Comic Vine.',
    )
  })

  it('has no toggles: the run box is a picture, signed in or out', async () => {
    stubSaga()
    await renderSaga({ signedIn: true })
    expect(within(box()).queryAllByRole('button')).toHaveLength(0)
  })

  it('has no axe violations, signed out or in', async () => {
    stubSaga()
    const { container, unmount } = renderPage()
    await screen.findByRole('heading', { level: 1, name: 'Saga' })
    expect(await axeViolations(container)).toEqual([])
    unmount()
    const signedIn = renderPage({ signedIn: true })
    await screen.findByRole('heading', { level: 1, name: 'Saga' })
    expect(await axeViolations(signedIn.container)).toEqual([])
  })
})

describe('Item cover wall', () => {
  const ROWS = Array.from({ length: 8 }, (_, i) => ({
    number: String(i + 1),
    name: null,
    store_date: '2020-01-01',
    cover_url: null,
  }))

  function stubWall(issues) {
    const fetch = vi.fn(async (url) => {
      const body = String(url).endsWith('/issues')
        ? { series_title: 'Saga', publisher: 'Image', issues, editions: [] }
        : SAGA
      return { ok: true, status: 200, json: async () => body }
    })
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it('draws the wall in place of the run box when the series has issue rows', async () => {
    const fetch = stubWall(ROWS)
    await renderSaga()
    expect(
      await screen.findByRole('heading', { name: 'Every book in the run' }),
    ).toBeInTheDocument()
    expect(
      fetch.mock.calls.some(([url]) =>
        String(url).endsWith(`/api/public/items/${ID}/issues`),
      ),
    ).toBe(true)
    expect(document.querySelector('.run-box')).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Saga #5, Missing' }),
    ).toHaveAttribute('href', `/shelf/${ID}/5/`)
  })

  it("signed in, marks the owner's skipped issues from the row already fetched", async () => {
    const fetch = vi.fn(async (url) => {
      const text = String(url)
      const body = text.endsWith('/issues')
        ? {
            series_title: 'Saga',
            publisher: 'Image',
            issues: ROWS,
            editions: [],
          }
        : text.includes('/api/public/')
          ? SAGA
          : { issues_owned: '1–4', issues_skipped: '5', playthroughs: [] }
      return { ok: true, status: 200, json: async () => body }
    })
    vi.stubGlobal('fetch', fetch)
    await renderSaga({ signedIn: true })
    expect(
      await screen.findByRole('button', {
        name: 'Saga #5, Skipped. Mark owned',
      }),
    ).toBeInTheDocument()
    expect(
      fetch.mock.calls.filter(([url]) => !String(url).includes('/api/public/')),
    ).toHaveLength(1)
  })

  describe('tapping a cover, signed in', () => {
    /** The API: the public reads follow the marks the POSTs have written. */
    function stubMarks({
      fail = false,
      wallDownAfterPost = false,
      answer = {},
    } = {}) {
      const state = { marks: {}, posts: [] }
      const fetch = vi.fn(async (url, options = {}) => {
        const text = String(url)
        if (options.method === 'POST') {
          const body = JSON.parse(options.body)
          state.posts.push([text, body])
          if (fail) {
            return {
              ok: false,
              status: 409,
              json: async () => ({
                detail: 'In Vol. 2. Edit editions on the comic’s page.',
              }),
            }
          }
          state.marks[Number(text.match(/issues\/(\d+)\/mark/)[1])] = body.state
          return { ok: true, status: 200, json: async () => answer }
        }
        let body
        if (text.endsWith('/issues')) {
          if (wallDownAfterPost && state.posts.length > 0)
            return { ok: false, status: 502, json: async () => ({}) }
          body = {
            series_title: 'Saga',
            publisher: 'Image',
            editions: [],
            issues: ROWS.map((row) => {
              const mark = state.marks[Number(row.number)]
              return {
                ...row,
                owned: mark === 'owned' || mark === 'read',
                read: mark === 'read',
              }
            }),
          }
        } else if (text.includes('/api/public/')) {
          const held = Object.entries(state.marks).filter(
            ([, mark]) => mark !== 'missing',
          )
          body = {
            ...SAGA,
            comic: {
              ...SAGA.comic,
              owned_text: held.map(([n]) => n).join(', '),
            },
          }
        } else {
          body = { issues_owned: '', issues_skipped: null, playthroughs: [] }
        }
        return { ok: true, status: 200, json: async () => body }
      })
      vi.stubGlobal('fetch', fetch)
      return state
    }

    it('moves a book missing to owned to read to missing, one POST each', async () => {
      const state = stubMarks()
      await renderSaga({ signedIn: true })
      const tap = async (name) =>
        userEvent.click(await screen.findByRole('button', { name }))
      await tap('Saga #5, Missing. Mark owned')
      expect(
        await screen.findByRole('button', {
          name: 'Saga #5, Owned. Mark read',
        }),
      ).toBeInTheDocument()
      await tap('Saga #5, Owned. Mark read')
      await tap('Saga #5, Read. Mark missing')
      await screen.findByRole('button', {
        name: 'Saga #5, Missing. Mark owned',
      })
      expect(state.posts.map(([url, body]) => [url, body.state])).toEqual([
        [expect.stringContaining(`/api/comics/${ID}/issues/5/mark`), 'owned'],
        [expect.stringContaining(`/api/comics/${ID}/issues/5/mark`), 'read'],
        [expect.stringContaining(`/api/comics/${ID}/issues/5/mark`), 'missing'],
      ])
    })

    it('keeps the wall drawn when the read after a tap fails (#953)', async () => {
      const state = stubMarks({ wallDownAfterPost: true })
      await renderSaga({ signedIn: true })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Saga #5, Missing. Mark owned',
        }),
      )
      await waitFor(() => expect(state.posts).toHaveLength(1))
      // Let the refresh that follows the POST settle.
      await new Promise((done) => setTimeout(done, 50))
      expect(
        screen.getByRole('heading', { name: 'Every book in the run' }),
      ).toBeInTheDocument()
      expect(
        screen.getAllByRole('button', { name: /^Saga #\d+,/ }).length,
      ).toBeGreaterThan(0)
    })

    it('says what changed under the wall and Undo posts the previous state back', async () => {
      const state = stubMarks()
      await renderSaga({ signedIn: true })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Saga #5, Missing. Mark owned',
        }),
      )
      const status = await screen.findByRole('status')
      await waitFor(() =>
        expect(status).toHaveTextContent('Saga #5 marked owned. Undo'),
      )
      await userEvent.click(
        within(status).getByRole('button', { name: 'Undo' }),
      )
      await waitFor(() => expect(state.posts).toHaveLength(2))
      expect(state.posts[1][1]).toEqual({
        state: 'missing',
        read_on: null,
        restore: [],
      })
      await waitFor(() => expect(status).not.toHaveTextContent('Undo'))
    })

    it('keeps Undo after a partial failure, reads again, and a retry never un-skips (#1301)', async () => {
      const row = { issues_owned: '', issues_skipped: '5', playthroughs: [] }
      const marks = stubMarks()
      const server = globalThis.fetch
      let patches = 0
      let publicReads = 0
      const fetch = vi.fn(async (url, options = {}) => {
        const text = String(url)
        if (text.includes('/api/public/')) publicReads += 1
        if (options.method === 'PATCH') {
          patches += 1
          if (patches === 1)
            return {
              ok: false,
              status: 422,
              json: async () => ({ detail: 'Skip refused' }),
            }
          Object.assign(row, JSON.parse(options.body))
          return { ok: true, status: 200, json: async () => row }
        }
        const response = await server(url, options)
        if (text.includes('/api/public/')) return response
        // Owning the issue drops its skip, as the mark route does.
        if (options.method === 'POST') {
          if (JSON.parse(options.body).state === 'owned')
            row.issues_skipped = null
          return response
        }
        return { ok: true, status: 200, json: async () => ({ ...row }) }
      })
      vi.stubGlobal('fetch', fetch)
      await renderSaga({ signedIn: true })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Saga #5, Skipped. Mark owned',
        }),
      )
      const undo = await screen.findByRole('button', { name: 'Undo' })
      await waitFor(() => expect(undo).toBeEnabled())
      const before = publicReads
      await userEvent.click(undo)
      expect(await screen.findByRole('alert')).toHaveTextContent('Skip refused')
      expect(publicReads).toBeGreaterThan(before)
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull(),
      )
      expect(row.issues_skipped).toBe('5')
      expect(marks.posts).toHaveLength(3)
    })

    it('Read earlier re-posts the tap with no date (#1301)', async () => {
      const state = stubMarks({ answer: { dated: [5] } })
      await renderSaga({ signedIn: true })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Saga #5, Missing. Mark owned',
        }),
      )
      await userEvent.click(
        await screen.findByRole('button', { name: 'Read earlier' }),
      )
      await waitFor(() => expect(state.posts).toHaveLength(2))
      expect(state.posts[1][1]).toEqual({
        state: 'owned',
        read_on: null,
        restore: [{ number: 5, read_on: null }],
      })
    })

    it('shows the server’s refusal in the status line and keeps the cover', async () => {
      stubMarks({ fail: true })
      await renderSaga({ signedIn: true })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Saga #5, Missing. Mark owned',
        }),
      )
      expect(await screen.findByRole('status')).toHaveTextContent(
        'In Vol. 2. Edit editions on the comic’s page.',
      )
      expect(
        screen.getByRole('button', { name: 'Saga #5, Missing. Mark owned' }),
      ).toBeInTheDocument()
    })

    it('keeps the number a link beside the cover button', async () => {
      stubMarks()
      await renderSaga({ signedIn: true })
      const open = await screen.findByRole('link', { name: 'Open Saga #5' })
      expect(open).toHaveAttribute('href', `/shelf/${ID}/5/`)
      expect(open.closest('button')).toBeNull()
    })
  })

  it('signed out, never shows a skipped issue', async () => {
    stubWall(ROWS)
    await renderSaga()
    expect(
      await screen.findByRole('link', { name: 'Saga #5, Missing' }),
    ).toBeInTheDocument()
  })

  it('draws the wall with no issue rows when issues are out or held, so the owner can mark them', async () => {
    stubWall([])
    await renderSaga({ signedIn: true })
    expect(
      await screen.findByRole('heading', { name: 'Every book in the run' }),
    ).toBeInTheDocument()
    expect(document.querySelector('.run-box')).toBeNull()
    expect(
      await screen.findByRole('button', {
        name: 'Saga #5, Missing. Mark owned',
      }),
    ).toBeInTheDocument()
  })

  it('has no toggle cells on the series page once the wall is there', async () => {
    stubWall(ROWS)
    await renderSaga({ signedIn: true })
    await screen.findByRole('heading', { name: 'Every book in the run' })
    expect(screen.queryByRole('button', { name: 'Issue 5' })).toBeNull()
    expect(document.querySelector('.run-box')).toBeNull()
  })
})

describe('Item playthroughs', () => {
  const RUNS = [
    {
      number: 2,
      started_on: '2026-05-01',
      finished_on: '2026-06-12',
      paused_on: null,
      outcome: 'finished',
      journal_days: 6,
      journal_minutes: 660,
    },
    {
      number: 1,
      started_on: '2026-01-02',
      finished_on: '2026-02-01',
      paused_on: null,
      outcome: 'finished',
      journal_days: 0,
      journal_minutes: 0,
    },
  ]

  function stubBoth() {
    const fetch = vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).includes('/api/public/')
          ? DETAIL
          : { ...DETAIL, playthroughs: RUNS },
    }))
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it('shows the owner a read-only table, pointing at the edit page', async () => {
    stubBoth()
    await renderReady({ signedIn: true })

    const section = await screen.findByRole('region', { name: 'Playthroughs' })
    const rows = within(section).getAllByRole('row').slice(1)
    expect(rows.map((row) => row.cells[0].textContent)).toEqual(['1', '2'])
    expect(within(rows[1]).getByText('6 days · 11 h')).toBeInTheDocument()
    expect(within(section).queryByRole('textbox')).toBeNull()
    expect(within(section).queryByRole('button')).toBeNull()
    expect(
      within(section).getByRole('link', { name: 'edit page' }),
    ).toHaveAttribute('href', `/admin/collection/${ID}`)
  })

  it('never asks the admin API, or shows the table, for a visitor', async () => {
    const fetch = stubBoth()
    await renderReady()

    // The public item, and the shelf read for previous / next; never /api/items.
    expect(
      fetch.mock.calls.filter(([url]) => !String(url).includes('/api/public/')),
    ).toHaveLength(0)
    expect(screen.queryByRole('region', { name: 'Playthroughs' })).toBeNull()
  })
})

describe('Item for a comic in comic words', () => {
  const RUN = {
    number: 1,
    started_on: '2026-05-01',
    finished_on: null,
    paused_on: null,
    outcome: null,
    journal_days: 0,
    journal_minutes: 0,
  }

  it('says Reads, Reading and Read, never the game words', async () => {
    const owned = { ...SAGA, times_completed: 1, playthroughs: [RUN] }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => ({
        ok: true,
        status: 200,
        json: async () => (String(url).includes('/api/public/') ? SAGA : owned),
      })),
    )
    renderPage({ signedIn: true })
    await screen.findByRole('heading', { level: 1, name: 'Saga' })

    const section = await screen.findByRole('region', { name: 'Reads' })
    expect(
      within(section).getByRole('heading', { name: 'Reads' }),
    ).toBeVisible()
    expect(within(section).getByText('Reading')).toBeInTheDocument()
    expect(screen.queryByText('Playthroughs')).toBeNull()
    expect(screen.queryByText('Played')).toBeNull()
    expect(screen.queryByText(/Playing/)).toBeNull()
  })
})

// Title kinds (#330). The bodies are the backend's own PublicItemDetailOut,
// one per kind (backend/scripts/export_public_comic_fixtures.py).
describe('Item title kinds', () => {
  function stubTitle(body, wall = null) {
    const fetch = vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).endsWith('/issues')
          ? (wall ?? {
              series_title: body.title,
              publisher: null,
              issues: [],
              editions: [],
            })
          : body,
    }))
    vi.stubGlobal('fetch', fetch)
  }
  const heads = () =>
    screen
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent)

  async function open(body, wall) {
    stubTitle(body, wall)
    renderPage()
    await screen.findByRole('heading', { level: 1, name: body.title })
  }

  it('draws a run as today: the run card and the wall, no Books', async () => {
    await open(runTitle)
    expect(
      await screen.findByRole('heading', { name: 'Every book in the run' }),
    ).toBeInTheDocument()
    expect(heads()).toContain('The run')
    expect(heads()).not.toContain('Books')
    expect(heads()).not.toContain('Issues')
    expect(screen.getByRole('region', { name: 'What’s next' })).toBeTruthy()
  })

  it('offers no Save card on a comic', async () => {
    await open(runTitle)
    expect(screen.queryByRole('button', { name: 'Save card' })).toBeNull()
  })

  it('treats a body from before kind, volumes and slots as a run', async () => {
    stubSaga()
    renderPage()
    await screen.findByRole('heading', { level: 1, name: 'Saga' })
    expect(heads()).toContain('The run')
    expect(heads()).not.toContain('Books')
  })

  it('draws a book line as a Books wall in place of the run card', async () => {
    await open(bookLine)
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Books' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Lantern Tales, Book Four, Owned' }),
    ).toHaveAttribute('href', `/shelf/${bookLine.id}/vol-4/`)
    expect(
      screen.getByRole('group', { name: 'Vol. 3, not owned' }),
    ).toBeInTheDocument()
    expect(heads()).not.toContain('The run')
    expect(heads()).not.toContain('Every book in the run')
    expect(document.querySelector('.run-box')).toBeNull()
    expect(screen.queryByRole('region', { name: 'What’s next' })).toBeNull()
    expect(
      screen.queryByText(/On the shelf, but which issues/),
    ).not.toBeInTheDocument()
  })

  it('leads a single book with the book, and draws no wall and no run bar', async () => {
    await open(singleBook)
    const card = (
      await screen.findByRole('heading', { level: 2, name: 'The book' })
    ).closest('section')
    expect(within(card).getByText('Salt Road')).toBeInTheDocument()
    expect(card).toHaveTextContent('Original graphic novel')
    expect(card).toHaveTextContent('Read ✓')
    expect(
      within(card).getByRole('link', { name: 'Read about this book' }),
    ).toHaveAttribute('href', `/shelf/${singleBook.id}/vol-1/`)
    expect(document.querySelector('.cover-wall-grid')).toBeNull()
    expect(document.querySelector('.run-box')).toBeNull()
    expect(heads()).not.toContain('Books')
    expect(heads()).not.toContain('The run')
  })

  it('draws both as Books, then Issues', async () => {
    await open(bothTitle, bothWall)
    await screen.findByRole('heading', { level: 2, name: 'Books' })
    await screen.findByRole('heading', {
      level: 2,
      name: 'Every issue in the run',
    })
    const order = heads()
    expect(order.indexOf('Books')).toBeGreaterThan(-1)
    expect(order.indexOf('Issues')).toBeGreaterThan(order.indexOf('Books'))
    expect(order.indexOf('Every issue in the run')).toBeGreaterThan(
      order.indexOf('Issues'),
    )
    expect(
      screen.getByRole('link', { name: 'Harbor Lights, Book Three, Owned' }),
    ).toBeInTheDocument()
  })

  it('has no axe violations for any kind', async () => {
    for (const body of [bookLine, singleBook, bothTitle]) {
      stubTitle(body, body === bothTitle ? bothWall : null)
      const { container, unmount } = render(
        <MemoryRouter initialEntries={[`/shelf/${ID}`]}>
          <Routes>
            <Route element={<Outlet context={{ signedIn: false }} />}>
              <Route path="/shelf/:id" element={<Item />} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      await screen.findByRole('heading', { level: 1, name: body.title })
      expect(await axeViolations(container)).toEqual([])
      unmount()
    }
  })
})

describe('Item look (#533)', () => {
  it('draws the status as a StatusMark with its word, filled when finished', async () => {
    stubItem()
    await renderReady()
    const status = document.querySelector('.item-status')
    const square = status.querySelector('[data-slot="status-mark-square"]')
    expect(square).not.toBeNull()
    expect(square).toHaveAttribute('data-filled', 'true')
    expect(status).toHaveTextContent('Finished twice · last Jun 2026')
  })

  it('leaves the mark hollow for a game that is not finished', async () => {
    stubItem({ status: 'backlog', finished_at: null, times_completed: 0 })
    await renderReady()
    const square = document.querySelector(
      '.item-status [data-slot="status-mark-square"]',
    )
    expect(square).toHaveAttribute('data-filled', 'false')
  })

  it('puts the title in the page header, under the breadcrumb', async () => {
    stubItem()
    await renderReady()
    const header = document.querySelector('header.page-header')
    expect(header).not.toBeNull()
    expect(within(header).getByRole('heading', { level: 1 })).toHaveTextContent(
      'Hades',
    )
    // The way back is the breadcrumb alone.
    expect(screen.queryByRole('link', { name: /back/i })).toBeNull()
  })

  it('draws a chip as a mono outlined label', async () => {
    stubItem()
    await renderReady()
    const chip = document.querySelector('.item-chips li')
    expect(chip.className).toMatch(/\bfont-mono\b/)
    expect(chip.className).toMatch(/\bborder-line-card\b/)
  })
})

describe('Item as a game page: browse, chip links and activity', () => {
  const SHOOTER = { group: 'play_style', tag: 'shooter' }
  const FANTASY = { group: 'setting', tag: 'fantasy' }
  const row = (id, day, extra = {}) => ({
    id,
    slug: id,
    type: 'game',
    title: id.toUpperCase(),
    status: 'finished',
    created_at: `2026-01-0${day}T00:00:00Z`,
    platform: 'PC',
    tags: [],
    ...extra,
  })
  // Newest first the shelf reads g5, g4, hades, g2, g1.
  const SHELF = [
    row('g1', 1, { rating: 5, tags: [SHOOTER, FANTASY] }),
    row('g2', 2, { rating: 9, tags: [SHOOTER, FANTASY] }),
    row(ID, 3, {
      slug: 'hades',
      title: 'Hades',
      rating: 7,
      platform: 'Nintendo Switch',
      tags: [SHOOTER, FANTASY, { group: 'play_style', tag: 'roguelike' }],
    }),
    row('g4', 4, { rating: 8 }),
    row('g5', 5, { rating: 3, wanted: true, status: 'backlog' }),
  ]
  const QUERY = 'tag=play_style/shooter&sort=rating'
  const FROM = `?from=${encodeURIComponent(QUERY)}`

  async function open({ search = '', detail = {}, shelf = SHELF } = {}) {
    vi.mocked(readSnapshot).mockImplementation(async (name) =>
      name === 'items' ? shelf : null,
    )
    stubItem(detail)
    await renderReady({ search })
  }
  const neighbours = () =>
    screen.queryByRole('navigation', { name: 'Games in this list' })

  it('walks the list the page was opened from, keeping it on both links', async () => {
    await open({ search: FROM })
    const nav = await screen.findByRole('navigation', {
      name: 'Games in this list',
    })
    expect(nav).toHaveTextContent('2 of 3')
    const previous = within(nav).getByRole('link', { name: /Previous/ })
    const next = within(nav).getByRole('link', { name: /Next/ })
    expect(previous).toHaveAttribute('href', `/shelf/g2/${FROM}`)
    expect(next).toHaveAttribute('href', `/shelf/g1/${FROM}`)
  })

  it('names the list in an In: line, and the Games crumb returns to it', async () => {
    await open({ search: FROM })
    expect(
      await screen.findByText('In: Shooter, by rating'),
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole(
        'link',
        { name: 'Games' },
      ),
    ).toHaveAttribute('href', `/shelf/games?${QUERY}`)
  })

  it('walks the whole grid, newest first, when opened with no list', async () => {
    await open()
    const nav = await screen.findByRole('navigation', {
      name: 'Games in this list',
    })
    // The unowned, unplayed g5 is a want, not in the grid.
    expect(nav).toHaveTextContent('2 of 4')
    expect(within(nav).getByRole('link', { name: /Previous/ })).toHaveAttribute(
      'href',
      '/shelf/g4/',
    )
    expect(screen.queryByText(/^In:/)).toBeNull()
    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole(
        'link',
        { name: 'Games' },
      ),
    ).toHaveAttribute('href', '/shelf/games')
  })

  it('shows no previous or next when the game is not in the list', async () => {
    await open({ search: `?from=${encodeURIComponent('status=backlog')}` })
    await screen.findByText('In: Backlog')
    expect(neighbours()).toBeNull()
  })

  it('draws no previous or next while the shelf has not loaded', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        String(url).endsWith('/api/public/items')
          ? new Promise(() => {})
          : Promise.resolve({
              ok: true,
              status: 200,
              json: async () => DETAIL,
            }),
      ),
    )
    await renderReady({ search: FROM })
    expect(neighbours()).toBeNull()
  })

  it('links a tag and a platform on the shelf, and leaves the rest as text', async () => {
    await open({
      detail: {
        platform: 'PC',
        platforms: ['PC', 'Nintendo Switch', 'Xbox 360'],
      },
    })
    const rail = screen.getByRole('region', { name: 'Facts' })
    expect(
      await within(rail).findByRole('link', { name: 'Roguelike' }),
    ).toHaveAttribute('href', '/shelf/games?tag=play_style/roguelike')
    expect(within(rail).getByRole('link', { name: 'PC' })).toHaveAttribute(
      'href',
      '/shelf/games?platform=PC',
    )
    // Nintendo Switch is another platform the game is on: muted text, never a link.
    expect(within(rail).getByText('Nintendo Switch').closest('a')).toBeNull()
    // Fantasy matches 3 of 4 games: the list hides it, so it is text.
    expect(within(rail).getByText('Fantasy').closest('a')).toBeNull()
    // No game of mine is on an Xbox 360.
    expect(within(rail).getByText('Xbox 360').closest('a')).toBeNull()
  })

  it('drops from keys that are not the list: game, at, view, show, dim', async () => {
    await open({
      search: `?from=${encodeURIComponent(`${QUERY}&game=zelda&at=n64&view=spines&show=1&dim=1`)}`,
    })
    const nav = await screen.findByRole('navigation', {
      name: 'Games in this list',
    })
    expect(within(nav).getByRole('link', { name: /Previous/ })).toHaveAttribute(
      'href',
      `/shelf/g2/${FROM}`,
    )
    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole(
        'link',
        { name: 'Games' },
      ),
    ).toHaveAttribute('href', `/shelf/games?${QUERY}`)
  })

  it('keeps & and + inside a search through the crumb and the links', async () => {
    const shelf = [
      row('g1', 1, { title: 'Tom & Jerry c++' }),
      row(ID, 3, { slug: 'hades', title: 'Hades & c++' }),
    ]
    const from = new URLSearchParams({ q: '& c++' }).toString()
    await open({ search: `?${new URLSearchParams({ from })}`, shelf })
    const nav = await screen.findByRole('navigation', {
      name: 'Games in this list',
    })
    const href = within(nav)
      .getByRole('link', { name: /Next|Previous/ })
      .getAttribute('href')
    expect(new URLSearchParams(href.split('?')[1]).get('from')).toBe(from)
    const crumb = within(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).getByRole('link', { name: 'Games' })
    expect(
      new URLSearchParams(crumb.getAttribute('href').split('?')[1]).get('q'),
    ).toBe('& c++')
  })

  it('holds no neighbours space once the shelf has failed', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        String(url).endsWith('/api/public/items')
          ? Promise.resolve({ ok: false, status: 500 })
          : Promise.resolve({
              ok: true,
              status: 200,
              json: async () => DETAIL,
            }),
      ),
    )
    await renderReady({ search: FROM })
    await waitFor(() =>
      expect(document.querySelector('.min-h-9[aria-hidden="true"]')).toBeNull(),
    )
  })

  it('shows Activity after About, in days, with a strip', async () => {
    await open({
      detail: {
        play_days: ['2026-10-12', '2026-10-14', '2026-11-02'],
        last_played_on: '2026-11-02',
        started_at: '2026-10-12',
        finished_at: '2026-11-02',
        times_completed: 1,
      },
    })
    const about = screen.getByRole('region', { name: 'About' })
    const activity = screen.getByRole('region', { name: 'Activity' })
    expect(
      about.compareDocumentPosition(activity) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(activity).toHaveTextContent('Nov 2, 2026')
    expect(activity).toHaveTextContent('Days played3')
    expect(activity).toHaveTextContent('22 days')
    expect(activity.querySelectorAll('.activity-day-on')).toHaveLength(3)
    expect(activity.textContent).not.toMatch(/\b(hours?|minutes?)\b/i)
  })

  it('hides Activity when no play day is known', async () => {
    await open({ detail: { play_days: [], last_played_on: null } })
    expect(screen.queryByRole('region', { name: 'Activity' })).toBeNull()
  })

  it('draws no Activity on the snapshot preview, before the detail arrives', async () => {
    vi.mocked(readSnapshot).mockResolvedValue([
      { ...SHELF[2], last_played_on: '2026-11-02' },
    ])
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderPage()
    await screen.findByRole('heading', { level: 1, name: 'Hades' })
    expect(screen.queryByRole('region', { name: 'Activity' })).toBeNull()
  })
})
