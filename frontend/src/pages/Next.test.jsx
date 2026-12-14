import '@testing-library/jest-dom'
import { act, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '../lib/api.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import Next from './Next.jsx'
import { ACTION_ERROR, STALE_COPY, TRY_AGAIN } from '../content/status.js'
import { spine } from '../content/spine.js'
import { axeViolations } from '../lib/axe.test-util.js'
import { itemPath } from '../lib/spinePaths.js'
import { localToday, pinPath } from '../lib/statusMoves.js'

vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))
vi.mock('../lib/api.js', () => ({ apiFetch: vi.fn() }))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: vi.fn(),
}))

const row = (title, fields = {}) => ({
  title,
  platform: 'Nintendo Switch 2',
  physical_format: 'game_card',
  release_date: null,
  release_precision: null,
  cover_url: null,
  igdb_url: null,
  reasons: [],
  top_pick: false,
  new: false,
  item_id: null,
  ...fields,
})

const NEXT = {
  generated_at: {
    picks: '2026-10-03',
    catalogue: '2026-10-04',
    radar: null,
    discover: '2026-10-04',
  },
  tonight: {
    up_next: null,
    picks: [
      {
        item_id: 'p1',
        type: 'game',
        title: 'Hades II',
        cover_url: null,
        platform: 'Nintendo Switch',
        reasons: ['A reason'],
      },
    ],
  },
  wanted: [],
  buy_now: [
    row('Old', { release_date: '2026-01-01' }),
    row('Fresh', { release_date: '2026-09-20', new: true, top_pick: true }),
    row('Cart', { platform: 'Nintendo Switch' }),
  ],
  preorders: [
    row('Soon', { release_date: '2026-10-15', release_precision: 'day' }),
  ],
  later: [],
  not_on_cartridge: [row('Digital', { physical_format: null })],
}

const NO_PICKS = { data: null, live: false, failed: false }

const PICKS = {
  generated_on: '2026-11-08',
  weights: { affinity: 30, similarity: 25, quality: 20, length_fit: 15 },
  games: {
    q1: {
      item_id: 'q1',
      title: 'Picked',
      cover_url: null,
      platform: 'Nintendo Switch',
      time_to_beat_hours: 5,
      igdb_url: null,
      reasons: ['Short'],
    },
  },
  combos: {
    'any|': [
      {
        item_id: 'q1',
        score: 80,
        terms: { affinity: 80, similarity: 70, quality: 90, length_fit: 100 },
      },
    ],
  },
}

/** What's next's state for 'next'; Pick for me's (none by default) for its own. */
function mockNext(state, picks = NO_PICKS) {
  // A stand-in for the real hook: `retry()` re-reads `/api/public/next`
  // through the mocked apiFetch and swaps the body in, as the hook does, so a
  // test that scripts the refetch sees the page redraw. A test that passes its
  // own `retry` keeps it.
  vi.mocked(useSnapshotThenLive).mockImplementation((name) => {
    // Called for both names on every render, in the same order.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const [mine, setMine] = useState(state)
    if (name !== 'next') return picks
    if (state.retry) return state
    async function retry() {
      try {
        const response = await apiFetch('/api/public/next')
        const body = response.ok ? await response.json() : null
        if (!body) throw new Error('no body')
        setMine({ data: body, live: true, failed: false })
        return { failed: false }
      } catch {
        setMine((s) => ({ ...s, failed: true }))
        return { failed: true }
      }
    }
    return { ...mine, retry }
  })
}

function renderPage({ signedIn } = {}) {
  return render(
    <MemoryRouter initialEntries={['/shelf/next']}>
      <Routes>
        <Route element={<Outlet context={{ signedIn }} />}>
          <Route path="/shelf/next" element={<Next />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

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
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Next', () => {
  it('shows Pick for me after Tonight once its table is valid', () => {
    mockNext(
      { data: NEXT, live: true, failed: false },
      { data: PICKS, live: true, failed: false },
    )
    renderPage()
    const band = screen.getByRole('heading', { name: 'Pick for me' })
    expect(band.closest('section')).toHaveAttribute('id', 'pick-for-me')
    // Nothing until a length or a mood is chosen.
    expect(screen.queryByRole('link', { name: 'Picked' })).toBeNull()
    expect(screen.getByText(spine.next.pickForMe.choose)).toBeInTheDocument()
  })

  it('shows Pick for me results once a length is chosen, leaving out Tonight’s lead', async () => {
    const lead = {
      item_id: 'p1',
      title: 'Hades II',
      cover_url: null,
      platform: 'Nintendo Switch',
      igdb_url: null,
      reasons: [],
      time_to_beat_hours: 5,
    }
    const picks = {
      ...PICKS,
      games: { ...PICKS.games, p1: lead },
      combos: {
        'any|': [
          { item_id: 'p1', score: 90, terms: PICKS.combos['any|'][0].terms },
          ...PICKS.combos['any|'],
        ],
      },
    }
    mockNext(
      { data: NEXT, live: true, failed: false },
      { data: picks, live: true, failed: false },
    )
    renderPage()
    await userEvent.click(screen.getByRole('radio', { name: /Any length/ }))
    const band = screen
      .getByRole('heading', { name: 'Pick for me' })
      .closest('section')
    expect(within(band).getByRole('link', { name: 'Picked' })).toBeVisible()
    expect(within(band).queryByRole('link', { name: 'Hades II' })).toBeNull()
    expect(band).toHaveTextContent(spine.next.pickForMe.leftOut('Hades II'))
  })

  it('links only to the sections that render, with their counts', () => {
    mockNext(
      { data: { ...NEXT, wanted: [] }, live: true, failed: false },
      { data: PICKS, live: true, failed: false },
    )
    renderPage()
    const nav = screen.getByRole('navigation', { name: 'On this page' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((a) => a.textContent.trim())).toEqual([
      'Tonight',
      'Pick for me',
      `${spine.next.sections.buy_now} 3`,
      `${spine.next.sections.preorders} 1`,
      'Not on cartridge 1',
    ])
    expect(links[2]).toHaveAttribute('href', '#next-buy_now')
    for (const a of links) {
      expect(
        document.getElementById(a.getAttribute('href').slice(1)),
      ).not.toBeNull()
    }
  })

  it('leaves out a section with nothing in it, heading and link', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    expect(
      screen.queryByRole('heading', { name: spine.next.sections.wanted }),
    ).toBeNull()
    expect(
      screen.queryByRole('heading', { name: spine.next.sections.later }),
    ).toBeNull()
    expect(screen.queryByRole('link', { name: /On my list/ })).toBeNull()
    expect(screen.queryByText(/is empty, for now/)).toBeNull()
  })

  it('draws Top pick on at most the first three rows of In stores now', () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      row(`Game ${i}`, { top_pick: true }),
    )
    mockNext({
      data: {
        ...NEXT,
        buy_now: rows,
        preorders: [row('Soon', { top_pick: true })],
      },
      live: true,
      failed: false,
    })
    renderPage()
    const buy = screen.getByRole('region', {
      name: spine.next.sections.buy_now,
    })
    expect(within(buy).getAllByText('Top pick')).toHaveLength(3)
    const soon = screen.getByRole('region', {
      name: spine.next.sections.preorders,
    })
    expect(within(soon).queryByText('Top pick')).toBeNull()
  })

  it('caps a long list and opens it with Show all N', async () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(`Game ${i}`))
    mockNext({ data: { ...NEXT, buy_now: rows }, live: true, failed: false })
    renderPage()
    const buy = screen.getByRole('region', {
      name: spine.next.sections.buy_now,
    })
    expect(within(buy).getAllByRole('listitem')).toHaveLength(6)
    await userEvent.click(
      within(buy).getByRole('button', { name: /Show all 9/ }),
    )
    expect(within(buy).getAllByRole('listitem')).toHaveLength(9)
    expect(
      within(buy).getByRole('button', { name: /Show fewer/ }),
    ).toHaveFocus()
  })

  it('leaves Pick for me out without a valid table', () => {
    mockNext(
      { data: NEXT, live: true, failed: false },
      { data: { games: {} }, live: true, failed: false },
    )
    renderPage()
    expect(
      screen.queryByRole('heading', { name: 'Pick for me' }),
    ).not.toBeInTheDocument()
  })

  it('has one h1, the freshness line and every section in order', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'What’s next',
    )
    // The API publishes UTC days only, read at noon so no timezone moves them.
    // The picks are live, so they carry a word, not a date.
    expect(screen.getByText(/^Picks /)).toHaveTextContent(
      'Picks live · Releases checked Sun, Oct 4 · Suggestions Sun, Oct 4',
    )
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent)
    expect(headings).toEqual([
      'Tonight',
      spine.next.sections.buy_now,
      spine.next.sections.preorders,
    ])
  })

  // Nothing pinned is the usual state; the day's picks are still tonight's
  // games, so the empty line would contradict the cards beneath it.
  it('says nothing is lined up only when there is no pin and no pick', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    const { unmount } = renderPage()
    const tonight = screen.getByRole('region', { name: 'Tonight' })
    expect(within(tonight).getByText('Hades II')).toBeInTheDocument()
    expect(within(tonight).queryByText(spine.next.empty.upNext)).toBeNull()
    unmount()

    mockNext({
      data: { ...NEXT, tonight: { up_next: null, picks: [] } },
      live: true,
      failed: false,
    })
    renderPage()
    // No game to pick: the dashed box says why and points at Pick for me.
    expect(screen.queryByText(spine.next.empty.upNext)).toBeNull()
    const box = document.querySelector('.empty-state')
    expect(box).toHaveTextContent(spine.next.empty.games.before)
    expect(
      within(box).getByRole('link', { name: spine.next.empty.games.link }),
    ).toHaveAttribute('href', '#pick-for-me')
  })

  it('sets the page title', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    expect(document.title).toBe('What’s next · My Shelf')
  })

  it('links tonight’s picks to their item pages, with Up next first', () => {
    mockNext({
      data: {
        ...NEXT,
        tonight: {
          ...NEXT.tonight,
          up_next: {
            item_id: 'u1',
            type: 'game',
            title: 'Pinned Game',
            cover_url: null,
            platform: 'Nintendo Switch 2',
            reasons: [],
          },
        },
      },
      live: true,
      failed: false,
    })
    renderPage()
    const tonight = screen.getByRole('region', { name: 'Tonight' })
    const links = within(tonight).getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/shelf/u1/',
      '/shelf/p1/',
    ])
    const lead = links[0].closest('article')
    expect(lead).toHaveClass('tonight-lead', 'pinned')
    expect(within(lead).getByText('Up next')).toBeInTheDocument()
    expect(within(tonight).getByText('The other picks')).toBeInTheDocument()
    expect(within(tonight).queryByText(spine.next.empty.upNext)).toBeNull()
  })

  it('lists Buy now in one run and sorts by newest on request', async () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    const buy = screen.getByRole('region', {
      name: spine.next.sections.buy_now,
    })
    expect(within(buy).queryAllByRole('heading', { level: 3 })).toHaveLength(0)
    await userEvent.click(within(buy).getByRole('button', { name: 'Newest' }))
    const titles = within(buy)
      .getAllByText(/^(Old|Fresh)$/)
      .map((n) => n.firstChild.textContent)
    expect(titles).toEqual(['Fresh', 'Old'])
    // Top pick rides the title's own line.
    expect(
      within(buy)
        .getByText(spine.next.badges.topPick)
        .closest('.next-row-title'),
    ).toHaveTextContent('Fresh Top pick')
    expect(localStorage.getItem('shelf.next.sort')).toBe('"newest"')
  })

  it('offers no direction for Buy now’s fixed-order sorts', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    const buy = screen.getByRole('region', {
      name: spine.next.sections.buy_now,
    })
    expect(within(buy).queryByRole('button', { name: /direction/i })).toBeNull()
  })

  it('restores a stored sort and ignores an unknown one', () => {
    localStorage.setItem('shelf.next.sort', '"newest"')
    mockNext({ data: NEXT, live: true, failed: false })
    const { unmount } = renderPage()
    expect(screen.getByRole('button', { name: 'Newest' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    unmount()
    localStorage.setItem('shelf.next.sort', '"price"')
    renderPage()
    expect(
      screen.getByRole('button', { name: spine.next.sorts[0].label }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  // A game can be on both Switches, so the title alone is not a row's key.
  it('shows a game listed on both Switches twice', () => {
    mockNext({
      data: {
        ...NEXT,
        buy_now: [row('Twice'), row('Twice', { platform: 'Nintendo Switch' })],
      },
      live: true,
      failed: false,
    })
    renderPage()
    const buy = screen.getByRole('region', {
      name: spine.next.sections.buy_now,
    })
    expect(within(buy).getAllByText('Twice')).toHaveLength(2)
  })

  it('keeps Not on cartridge in a details element', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    const { container } = renderPage()
    const details = container.querySelector('details')
    expect(within(details).getByText(/Not on cartridge/)).toBeInTheDocument()
    expect(
      within(details).getByText(spine.next.notOnCartridge),
    ).toBeInTheDocument()
    expect(within(details).getByText('Digital')).toBeInTheDocument()
  })

  it('shows Not on cartridge, counted, only when there is something in it', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    const first = renderPage()
    expect(screen.getByText('Not on cartridge (1)')).toBeInTheDocument()
    first.unmount()

    mockNext({
      data: { ...NEXT, not_on_cartridge: [] },
      live: true,
      failed: false,
    })
    renderPage()
    expect(screen.queryByText(/Not on cartridge/)).toBeNull()
  })

  // The jump row links to the <details>; a closed one would land on a lone
  // summary line.
  it('opens Not on cartridge when its hash is the page’s, at load and on a jump', async () => {
    window.location.hash = '#next-not_on_cartridge'
    mockNext({ data: NEXT, live: true, failed: false })
    const first = renderPage()
    expect(
      first.container.querySelector('#next-not_on_cartridge'),
    ).toHaveAttribute('open')
    first.unmount()

    window.location.hash = ''
    renderPage()
    const details = document.querySelector('#next-not_on_cartridge')
    expect(details).not.toHaveAttribute('open')
    act(() => {
      window.location.hash = '#next-not_on_cartridge'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(details).toHaveAttribute('open')
    window.location.hash = ''
  })

  // Closed again by hand, the same link leaves the hash as it was.
  it('reopens Not on cartridge on a repeat click of its jump link', async () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    const details = document.querySelector('#next-not_on_cartridge')
    const link = screen.getByRole('link', { name: /^Not on cartridge/ })
    await userEvent.click(link)
    expect(details).toHaveAttribute('open')
    await userEvent.click(details.querySelector('summary'))
    expect(details).not.toHaveAttribute('open')
    await userEvent.click(link)
    expect(details).toHaveAttribute('open')
  })

  it('shows stale data when the live call failed after a snapshot', () => {
    mockNext({ data: NEXT, live: false, failed: true })
    renderPage()
    expect(
      screen.getByRole('region', { name: spine.next.sections.buy_now }),
    ).toBeInTheDocument()
    expect(screen.queryByText(spine.next.error)).toBeNull()
  })

  it('says the painted page is stale, and offers Try again, when the live read failed (#956)', async () => {
    const retry = vi.fn()
    mockNext({ data: NEXT, live: false, failed: true, retry })
    renderPage()
    expect(
      screen.getByRole('region', { name: spine.next.sections.buy_now }),
    ).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(STALE_COPY)
    await userEvent.click(screen.getByRole('button', { name: TRY_AGAIN }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('says nothing of staleness while the live read is fine', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    expect(screen.queryByText(STALE_COPY)).toBeNull()
    expect(screen.queryByRole('button', { name: TRY_AGAIN })).toBeNull()
  })

  it('says it could not load with neither snapshot nor live data', () => {
    mockNext({ data: null, live: false, failed: true })
    renderPage()
    expect(screen.getByText(spine.next.error)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  })

  it('offers Try again when nothing could be loaded', async () => {
    const retry = vi.fn()
    mockNext({ data: null, live: false, failed: true, retry })
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('says it is waking the server only without a snapshot', () => {
    vi.useFakeTimers()
    mockNext({ data: null, live: false, failed: false })
    renderPage()
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    act(() => {
      vi.advanceTimersByTime(3500)
    })
    expect(screen.getByText(/Waking the server/)).toBeInTheDocument()
  })

  it('never says it is waking the server once a snapshot has painted', () => {
    vi.useFakeTimers()
    mockNext({ data: NEXT, live: false, failed: false })
    renderPage()
    act(() => {
      vi.advanceTimersByTime(3500)
    })
    expect(screen.queryByText(/Waking the server/)).toBeNull()
  })

  // The shape check guards the snapshot and the live body; the page still
  // renders a body that slipped past it rather than going blank.
  it('renders a body missing lists and reasons without throwing', () => {
    mockNext({
      data: {
        generated_at: {},
        tonight: {
          up_next: null,
          picks: [{ item_id: 'p1', type: 'game', title: 'Bare' }],
        },
        buy_now: [],
      },
      live: true,
      failed: false,
    })
    renderPage()
    expect(screen.getByText('Bare')).toBeInTheDocument()
  })

  it('renders a body whose tonight is missing', () => {
    mockNext({ data: { buy_now: [] }, live: true, failed: false })
    renderPage()
    expect(document.querySelector('.empty-state')).toHaveTextContent(
      spine.next.empty.games.before,
    )
  })

  it('keys rows apart by IGDB link and position', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockNext({
      data: {
        ...NEXT,
        later: [
          row('Same', { igdb_url: 'https://www.igdb.com/games/a' }),
          row('Same', { igdb_url: 'https://www.igdb.com/games/b' }),
          row('Same'),
          row('Same'),
        ],
      },
      live: true,
      failed: false,
    })
    renderPage()
    const later = screen.getByRole('region', {
      name: spine.next.sections.later,
    })
    expect(within(later).getAllByText('Same')).toHaveLength(4)
    expect(
      error.mock.calls.some((call) => String(call[0]).includes('same key')),
    ).toBe(false)
  })

  it('names Buy now’s sort control for its section', () => {
    mockNext({ data: NEXT, live: true, failed: false })
    renderPage()
    expect(
      screen.getByRole('group', { name: spine.next.sortLabel }),
    ).toBeInTheDocument()
  })
})

const ISSUE = {
  item_id: 'saga',
  title: 'Saga',
  publisher: 'Image',
  number: '73',
  store_date: '2026-11-04',
  cover_url: null,
  owned_text: '1–72',
  released: 72,
}

const COMIC_WANT = row('Paper Girls', {
  type: 'comic',
  shelf_format: 'trades',
  platform: null,
  physical_format: null,
  item_id: 'paper-girls',
})

describe('Next comics (AC6, AC11)', () => {
  it('shows Comics this week between Tonight and On my list', () => {
    mockNext({
      data: { ...NEXT, comics_this_week: [ISSUE] },
      live: true,
      failed: false,
    })
    renderPage()
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent)
    expect(headings.slice(0, 3)).toEqual([
      'Tonight',
      spine.next.sections.comics,
      spine.next.sections.buy_now,
    ])
    const section = screen.getByRole('region', {
      name: spine.next.sections.comics,
    })
    expect(
      within(section).getByRole('link', { name: 'Saga #73' }),
    ).toHaveAttribute('href', itemPath('saga'))
    expect(section).toHaveTextContent('Image · Nov 4')
    expect(section).toHaveTextContent('I own #1–72 of 72')
    // Never a price or a store on a public comic row.
    expect(section).not.toHaveTextContent(/\$|store/i)
  })

  it('leaves the section out when nothing is out this week', () => {
    mockNext({
      data: { ...NEXT, comics_this_week: [] },
      live: true,
      failed: false,
    })
    renderPage()
    expect(
      screen.queryByRole('heading', { name: spine.next.sections.comics }),
    ).not.toBeInTheDocument()
  })

  it('paints a snapshot from before comics', () => {
    mockNext({ data: NEXT, live: false, failed: false })
    renderPage()
    expect(
      screen.queryByRole('heading', { name: spine.next.sections.comics }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Comic Vine' }),
    ).not.toBeInTheDocument()
  })

  it('gives a comic want its format, not a cartridge one', () => {
    mockNext({
      data: { ...NEXT, wanted: [COMIC_WANT] },
      live: true,
      failed: false,
    })
    renderPage()
    const wanted = screen.getByRole('region', {
      name: spine.next.sections.wanted,
    })
    expect(wanted).toHaveTextContent('Comic · Trades')
    expect(wanted).not.toHaveTextContent(spine.next.formatUnknown)
    expect(
      within(wanted).getByRole('link', { name: 'Paper Girls' }),
    ).toHaveAttribute('href', itemPath('paper-girls'))
  })

  it('credits Comic Vine whenever a comic row shows', () => {
    for (const data of [
      { ...NEXT, comics_this_week: [ISSUE] },
      { ...NEXT, wanted: [COMIC_WANT] },
    ]) {
      mockNext({ data, live: true, failed: false })
      const { unmount } = renderPage()
      expect(screen.getByRole('link', { name: 'Comic Vine' })).toHaveAttribute(
        'href',
        'https://comicvine.gamespot.com/',
      )
      expect(screen.getByRole('link', { name: 'IGDB' })).toBeInTheDocument()
      unmount()
    }
  })

  it('has no axe violations with comics', async () => {
    mockNext({
      data: { ...NEXT, comics_this_week: [ISSUE], wanted: [COMIC_WANT] },
      live: true,
      failed: false,
    })
    const { container } = renderPage()
    expect(await axeViolations(container)).toEqual([])
  })
})

const pick = (id, title) => ({
  item_id: id,
  type: 'game',
  title,
  cover_url: null,
  platform: 'Nintendo Switch',
  reasons: [`Reason for ${title}`],
  slot_label: 'Best fit',
})

const THREE = {
  ...NEXT,
  tonight: {
    up_next: null,
    picks: [
      pick('p1', 'Hades II'),
      pick('p2', 'Celeste'),
      pick('p3', 'Tetris'),
    ],
  },
}

/** Answers each route, or a promise of an answer; a missing one is ok. */
function mockApi(routes = {}) {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    const key = `${options.method ?? 'GET'} ${path}`
    const answer = await (key in routes
      ? routes[key]
      : { ok: true, body: null })
    if (answer instanceof Error) throw answer
    return {
      ok: answer.ok,
      status: answer.ok ? 200 : 500,
      json: async () => answer.body,
    }
  })
}

function calls(method, path) {
  return vi
    .mocked(apiFetch)
    .mock.calls.filter(
      ([p, options = {}]) => p === path && (options.method ?? 'GET') === method,
    )
}

describe('Tonight', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
  })

  it('is read-only signed out', () => {
    mockApi()
    mockNext({ data: THREE, live: true, failed: false })
    renderPage()
    const tonight = screen.getByRole('region', { name: 'Tonight' })
    expect(within(tonight).queryByRole('button')).toBeNull()
    expect(within(tonight).queryByText(spine.next.tonight.ownerNote)).toBeNull()
    expect(within(tonight).getByText('Or instead')).toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalled()
  })

  it('leads with the first pick and lists the rest under it', () => {
    mockApi()
    mockNext({ data: THREE, live: true, failed: false })
    renderPage({ signedIn: true })
    const tonight = screen.getByRole('region', { name: 'Tonight' })
    const lead = tonight.querySelector('.tonight-lead')
    expect(within(lead).getByText('Hades II')).toBeInTheDocument()
    const alts = within(tonight)
      .getAllByRole('listitem')
      .filter((li) => li.classList.contains('tonight-alt'))
    expect(alts.map((li) => within(li).getByRole('link').textContent)).toEqual([
      'Celeste',
      'Tetris',
    ])
    expect(
      within(tonight).getByText(spine.next.tonight.ownerNote),
    ).toBeInTheDocument()
  })

  it('shows the Just finished chip from last_finish', () => {
    mockApi()
    mockNext({
      data: {
        ...THREE,
        tonight: {
          ...THREE.tonight,
          last_finish: {
            item_id: 'f1',
            title: 'Metroid Dread',
            cover_url: null,
            finished_at: '2026-10-26',
            time_to_beat_hours: 9,
          },
        },
      },
      live: true,
      failed: false,
    })
    renderPage()
    const chip = document.querySelector('.tonight-just')
    expect(chip).toHaveTextContent('Just finished Metroid Dread')
    expect(chip).toHaveTextContent('Mon, Oct 26 · 9 h')
  })

  it('pins a pick, refetches, and moves focus to its title', async () => {
    const pinned = {
      ...THREE,
      tonight: { ...THREE.tonight, up_next: pick('p2', 'Celeste') },
    }
    mockApi({ 'GET /api/public/next': { ok: true, body: pinned } })
    mockNext({ data: THREE, live: true, failed: false })
    renderPage({ signedIn: true })
    const celeste = screen.getByRole('link', { name: 'Celeste' }).closest('li')
    await userEvent.click(
      within(celeste).getByRole('button', {
        name: `${spine.next.tonight.playInstead}: Celeste`,
      }),
    )
    expect(calls('POST', pinPath('p2'))).toHaveLength(1)
    expect(pinPath('p2')).toBe(`/api/items/p2/pin?today=${localToday()}`)
    expect(calls('GET', '/api/public/next')).toHaveLength(1)
    const lead = document.querySelector('.tonight-lead')
    expect(lead).toHaveClass('pinned')
    expect(within(lead).getByText('Celeste')).toHaveFocus()
    expect(
      within(lead).getByRole('button', { name: spine.next.tonight.unpin }),
    ).toBeInTheDocument()
    expect(screen.getByText('The other picks')).toBeInTheDocument()
  })

  it('rolls a failed pin back and says so', async () => {
    mockApi({ [`POST ${pinPath('p1')}`]: { ok: false } })
    mockNext({ data: THREE, live: true, failed: false })
    renderPage({ signedIn: true })
    await userEvent.click(
      screen.getByRole('button', { name: spine.next.tonight.play }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
    expect(document.querySelector('.tonight-lead')).not.toHaveClass('pinned')
    expect(calls('GET', '/api/public/next')).toHaveLength(0)
  })

  it('unpins Up next back to the picks', async () => {
    mockApi({ 'GET /api/public/next': { ok: true, body: THREE } })
    mockNext({
      data: {
        ...THREE,
        tonight: { ...THREE.tonight, up_next: pick('p2', 'Celeste') },
      },
      live: true,
      failed: false,
    })
    renderPage({ signedIn: true })
    await userEvent.click(
      screen.getByRole('button', { name: spine.next.tonight.unpin }),
    )
    expect(calls('DELETE', '/api/items/p2/pin')).toHaveLength(1)
    const lead = document.querySelector('.tonight-lead')
    expect(lead).not.toHaveClass('pinned')
    expect(within(lead).getByText('Hades II')).toHaveFocus()
  })

  it('skips a pick once, offers Undo, and promotes the next pick', async () => {
    mockApi()
    mockNext({ data: THREE, live: true, failed: false })
    renderPage({ signedIn: true })
    const lead = document.querySelector('.tonight-lead')
    await userEvent.click(
      within(lead).getByRole('button', { name: spine.next.tonight.skip }),
    )
    const posts = calls('POST', '/api/picker/events')
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0][1].body)).toEqual({
      item_id: 'p1',
      action: 'skipped',
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Hades II is off tonight’s list.',
    )
    const toast = document.querySelector('.tonight-toast')
    expect(toast).toHaveTextContent('Hades II is off tonight’s list.')
    const undo = within(toast).getByRole('button', { name: 'Undo: Hades II' })
    expect(undo).toHaveFocus()
    expect(
      within(document.querySelector('.tonight-lead')).getByText('Celeste'),
    ).toBeInTheDocument()

    await userEvent.click(undo)
    expect(calls('DELETE', '/api/picker/events/p1/skipped')).toHaveLength(1)
    expect(document.querySelector('.tonight-toast')).toBeNull()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByRole('link', { name: 'Hades II' })).toHaveFocus()
  })

  it('runs an Undo pressed while its skip is still saving', async () => {
    let answer
    mockApi({
      'POST /api/picker/events': new Promise((resolve) => (answer = resolve)),
    })
    mockNext({ data: THREE, live: true, failed: false })
    renderPage({ signedIn: true })
    const lead = document.querySelector('.tonight-lead')
    await userEvent.click(
      within(lead).getByRole('button', { name: spine.next.tonight.skip }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Undo: Hades II' }),
    )
    expect(calls('DELETE', '/api/picker/events/p1/skipped')).toHaveLength(0)

    answer({ ok: true, body: null })
    await vi.waitFor(() =>
      expect(calls('DELETE', '/api/picker/events/p1/skipped')).toHaveLength(1),
    )
    expect(document.querySelector('.tonight-toast')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('drops the Or instead line when only skipped cards are left', async () => {
    mockApi()
    mockNext({ data: THREE, live: true, failed: false })
    renderPage({ signedIn: true })
    for (const title of ['Hades II', 'Celeste', 'Tetris']) {
      const lead = document.querySelector('.tonight-lead')
      expect(within(lead).getByText(title)).toBeInTheDocument()
      await userEvent.click(
        within(lead).getByRole('button', { name: spine.next.tonight.skip }),
      )
    }
    expect(document.querySelectorAll('.tonight-toast')).toHaveLength(3)
    expect(screen.queryByText(spine.next.tonight.orInstead)).toBeNull()
  })

  it('leaves out games skipped earlier today', async () => {
    mockApi({
      'GET /api/picker/skipped-today': { ok: true, body: { item_ids: ['p1'] } },
    })
    mockNext({ data: THREE, live: true, failed: false })
    renderPage({ signedIn: true })
    await vi.waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Hades II' })).toBeNull(),
    )
    expect(
      within(document.querySelector('.tonight-lead')).getByText('Celeste'),
    ).toBeInTheDocument()
  })
})

const card = (id, title, fields = {}) => ({
  item_id: id,
  type: 'game',
  title,
  cover_url: null,
  platform: 'Nintendo Switch 2',
  time_to_beat_hours: 30,
  playthrough: 1,
  playing_since: '2026-10-24',
  last_played_on: '2026-11-07',
  journal_hours: 31,
  sessions: 9,
  stale: false,
  ...fields,
})

const CONTINUING = {
  ...THREE,
  tonight: {
    ...THREE.tonight,
    continuing: [card('c1', 'Sea of Stars')],
    last_finish: {
      item_id: 'f1',
      title: 'Dredge',
      cover_url: null,
      finished_at: '2026-10-20',
      time_to_beat_hours: 12,
      rating: 8,
    },
  },
}

describe('Tonight with a game in hand', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
  })

  function region() {
    return screen.getByRole('region', { name: 'Tonight' })
  }

  it('leads with the Continue card, lists the picks compactly and hides the chip', () => {
    mockApi()
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage()
    const tonight = region()
    expect(
      within(tonight).getByRole('article', { name: 'Sea of Stars' }),
    ).toHaveClass('continue')
    expect(tonight.querySelector('.tonight-lead:not(.continue)')).toBeNull()
    expect(tonight.querySelector('.picklist')).not.toBeNull()
    expect(
      within(tonight.querySelector('.picklist'))
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Hades II', 'Celeste', 'Tetris'])
    expect(tonight.querySelector('.tonight-just')).toBeNull()
    expect(within(tonight).queryByRole('button')).toBeNull()
  })

  it('renders two cards in the body’s order', () => {
    mockApi()
    mockNext({
      data: {
        ...CONTINUING,
        tonight: {
          ...CONTINUING.tonight,
          continuing: [card('c1', 'Sea of Stars'), card('c2', 'Tunic')],
        },
      },
      live: true,
      failed: false,
    })
    renderPage()
    expect(
      within(region())
        .getAllByRole('article')
        .map((a) => a.getAttribute('aria-labelledby')),
    ).toEqual(['continue-c1', 'continue-c2'])
  })

  it('is unchanged without a game in hand, including an old snapshot without the key', () => {
    mockApi()
    mockNext({ data: THREE, live: false, failed: false })
    renderPage()
    const tonight = region()
    expect(tonight.querySelector('.tonight-lead:not(.continue)')).not.toBeNull()
    expect(tonight.querySelector('.picklist')).toBeNull()
  })

  it('treats a pinned game being played as the Continue card, not Up next', () => {
    mockApi()
    mockNext({
      data: {
        ...CONTINUING,
        tonight: { ...CONTINUING.tonight, up_next: pick('c1', 'Sea of Stars') },
      },
      live: true,
      failed: false,
    })
    renderPage({ signedIn: true })
    const tonight = region()
    expect(within(tonight).queryByText('Up next')).toBeNull()
    expect(within(tonight).getAllByRole('article')).toHaveLength(1)
  })

  it('puts a pinned backlog game first in the list as Up next', () => {
    mockApi()
    mockNext({
      data: {
        ...CONTINUING,
        tonight: {
          ...CONTINUING.tonight,
          up_next: pick('u1', 'Chained Echoes'),
        },
      },
      live: true,
      failed: false,
    })
    renderPage()
    const [first] = within(region().querySelector('.picklist')).getAllByRole(
      'listitem',
    )
    expect(within(first).getByText('Up next')).toBeInTheDocument()
    expect(
      within(first).getByRole('link', { name: 'Chained Echoes' }),
    ).toBeInTheDocument()
  })

  it('logs tonight once with the local date, then disables the button', async () => {
    mockApi({ 'GET /api/public/next': { ok: true, body: CONTINUING } })
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage({ signedIn: true })
    const button = screen.getByRole('button', {
      name: 'Log tonight: Sea of Stars',
    })
    await userEvent.click(button)
    expect(calls('POST', '/api/items/c1/sessions')).toHaveLength(1)
    expect(
      JSON.parse(calls('POST', '/api/items/c1/sessions')[0][1].body),
    ).toEqual({
      played_on: localToday(),
    })
    expect(
      await screen.findByRole('button', {
        name: 'Logged tonight: Sea of Stars',
      }),
    ).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Session logged for today.',
    )
    expect(
      screen.getByRole('article').querySelector('.tonight-sessions'),
    ).toHaveTextContent('10 sessions · last played today')
  })

  it('rolls a failed Log tonight back', async () => {
    mockApi({ 'POST /api/items/c1/sessions': { ok: false } })
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage({ signedIn: true })
    await userEvent.click(
      screen.getByRole('button', { name: 'Log tonight: Sea of Stars' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
    expect(
      screen.getByRole('button', { name: 'Log tonight: Sea of Stars' }),
    ).toBeEnabled()
  })

  it('answers Not tonight on the card with a toast and lets the picks lead', async () => {
    mockApi()
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage({ signedIn: true })
    await userEvent.click(
      screen.getByRole('button', { name: 'Not tonight: Sea of Stars' }),
    )
    const tonight = region()
    expect(calls('POST', '/api/picker/events')).toHaveLength(1)
    expect(
      within(tonight).getByText('is off tonight’s list.'),
    ).toBeInTheDocument()
    expect(tonight.querySelector('.tonight-lead:not(.continue)')).not.toBeNull()
    expect(tonight.querySelector('.picklist')).toBeNull()
    expect(tonight.querySelector('.tonight-just')).not.toBeNull()
    await userEvent.click(
      within(tonight).getByRole('button', { name: 'Undo: Sea of Stars' }),
    )
    expect(calls('DELETE', '/api/picker/events/c1/skipped')).toHaveLength(1)
    expect(
      within(tonight).getByRole('article', { name: 'Sea of Stars' }),
    ).toBeInTheDocument()
  })

  it('keeps a card skipped earlier today out, as the server says', async () => {
    mockApi({
      'GET /api/picker/skipped-today': { ok: true, body: { item_ids: ['c1'] } },
    })
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage({ signedIn: true })
    await vi.waitFor(() =>
      expect(region().querySelector('.tonight-just')).not.toBeNull(),
    )
    expect(region().querySelector('.continue')).toBeNull()
  })

  it('wraps up from the card: the card leaves, the chip returns with stars, the picks lead', async () => {
    const after = {
      ...THREE,
      tonight: {
        ...THREE.tonight,
        continuing: [],
        last_finish: {
          item_id: 'c1',
          title: 'Sea of Stars',
          cover_url: null,
          finished_at: localToday(),
          time_to_beat_hours: 30,
          rating: 9,
        },
      },
    }
    mockApi({
      'GET /api/public/next': { ok: true, body: after },
      'GET /api/items/c1': {
        ok: true,
        body: {
          id: 'c1',
          rating: null,
          playthroughs: [{ number: 1, outcome: null }],
        },
      },
    })
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage({ signedIn: true })
    await userEvent.click(
      screen.getByRole('button', { name: 'Wrap up: Sea of Stars' }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: 'Wrap up Sea of Stars',
    })
    await userEvent.click(
      within(dialog).getByRole('radio', { name: 'Rate 9 out of 10' }),
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Mark finished' }),
    )

    await vi.waitFor(() =>
      expect(region().querySelector('.continue')).toBeNull(),
    )
    expect(
      JSON.parse(calls('POST', '/api/items/c1/status')[0][1].body),
    ).toEqual({
      status: 'finished',
      today: localToday(),
    })
    expect(JSON.parse(calls('PATCH', '/api/items/c1')[0][1].body)).toEqual({
      rating: 9,
    })
    const tonight = region()
    await vi.waitFor(() =>
      expect(tonight.querySelector('.tonight-just')).not.toBeNull(),
    )
    expect(
      within(tonight).getByRole('img', { name: '9 out of 10' }),
    ).toBeInTheDocument()
    expect(tonight.querySelector('.tonight-lead:not(.continue)')).not.toBeNull()
    expect(tonight.querySelector('.picklist')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Sea of Stars marked finished',
    )
  })

  it('brings a wrapped-up game back when it is played again', async () => {
    const paused = {
      ...CONTINUING,
      tonight: {
        ...CONTINUING.tonight,
        continuing: [],
        picks: [...THREE.tonight.picks, pick('c1', 'Sea of Stars')],
      },
    }
    mockApi({
      'GET /api/public/next': { ok: true, body: paused },
      'GET /api/items/c1': {
        ok: true,
        body: {
          id: 'c1',
          rating: null,
          playthroughs: [{ number: 1, outcome: null }],
        },
      },
    })
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage({ signedIn: true })
    await userEvent.click(
      screen.getByRole('button', { name: 'Wrap up: Sea of Stars' }),
    )
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(
      within(dialog).getByRole('button', {
        name: 'Paused, keeps the date, I’ll be back',
      }),
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Skip extras' }),
    )
    await vi.waitFor(() =>
      expect(region().querySelector('.continue')).toBeNull(),
    )

    // The game is a pick again; playing it puts it back in hand.
    mockApi({ 'GET /api/public/next': { ok: true, body: CONTINUING } })
    mockNext({ data: paused, live: true, failed: false })
    await userEvent.click(
      screen.getByRole('button', { name: 'Play this instead: Sea of Stars' }),
    )
    await vi.waitFor(() =>
      expect(
        within(region()).queryByRole('article', { name: 'Sea of Stars' }),
      ).not.toBeNull(),
    )
  })

  it('says a failed rating in its own words, not as a failed write', async () => {
    mockApi({
      'GET /api/public/next': { ok: true, body: CONTINUING },
      'GET /api/items/c1': {
        ok: true,
        body: {
          id: 'c1',
          rating: null,
          playthroughs: [{ number: 1, outcome: null }],
        },
      },
      'PATCH /api/items/c1': { ok: false },
    })
    mockNext({ data: CONTINUING, live: true, failed: false })
    renderPage({ signedIn: true })
    await userEvent.click(
      screen.getByRole('button', { name: 'Wrap up: Sea of Stars' }),
    )
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(
      within(dialog).getByRole('radio', { name: 'Rate 9 out of 10' }),
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Mark finished' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      spine.next.tonight.sheet.ratingFailed,
    )
    expect(screen.getByRole('alert')).not.toHaveTextContent(ACTION_ERROR)
  })

  it('has no axe violations with a game in hand', async () => {
    mockApi()
    mockNext({ data: CONTINUING, live: true, failed: false })
    const { container } = renderPage({ signedIn: true })
    expect(await axeViolations(container)).toEqual([])
  })
})

describe('Read next and Watch next', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
  })

  const LANES = {
    ...THREE,
    tonight: {
      ...THREE.tonight,
      read_next: [
        {
          ...pick('c1', 'Saga'),
          type: 'comic',
          platform: 'Image',
          size: { unit: 'issues', value: 3 },
          progress: { read: 1, of: 4 },
        },
      ],
      watch_next: [],
    },
  }

  it('lists a lane under its heading and leaves an empty lane out', () => {
    mockApi()
    mockNext({ data: LANES, live: true, failed: false })
    renderPage()
    const lane = screen.getByRole('region', { name: 'Read next' })
    expect(within(lane).getByText('from my comics')).toBeInTheDocument()
    expect(within(lane).getByRole('link', { name: 'Saga' })).toHaveAttribute(
      'href',
      itemPath('c1'),
    )
    expect(within(lane).getByText('3 issues left')).toBeInTheDocument()
    expect(
      within(lane).getByRole('img', { name: '1 of 4 issues read' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Watch next' })).toBeNull()
    expect(within(lane).queryByRole('button')).toBeNull()
  })

  it('reads a body written before the lanes', () => {
    mockApi()
    mockNext({ data: THREE, live: true, failed: false })
    renderPage()
    expect(screen.queryByRole('region', { name: 'Read next' })).toBeNull()
  })

  it('starts a comic from its lane through the status route', async () => {
    const user = userEvent.setup()
    mockApi({ 'POST /api/items/c1/status': { ok: true, body: {} } })
    mockNext({ data: LANES, live: true, failed: false })
    renderPage({ signedIn: true })
    const lane = screen.getByRole('region', { name: 'Read next' })
    await user.click(
      within(lane).getByRole('button', { name: 'Read this tonight: Saga' }),
    )
    const [[, options]] = calls('POST', '/api/items/c1/status')
    expect(JSON.parse(options.body)).toEqual({
      status: 'active',
      today: localToday(),
    })
    expect(screen.queryByRole('region', { name: 'Read next' })).toBeNull()
  })

  it('puts the comic back when the move fails', async () => {
    const user = userEvent.setup()
    mockApi({ 'POST /api/items/c1/status': { ok: false, body: null } })
    mockNext({ data: LANES, live: true, failed: false })
    renderPage({ signedIn: true })
    await user.click(
      screen.getByRole('button', { name: 'Read this tonight: Saga' }),
    )
    expect(await screen.findByText(ACTION_ERROR)).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'Read next' }),
    ).toBeInTheDocument()
  })
})
