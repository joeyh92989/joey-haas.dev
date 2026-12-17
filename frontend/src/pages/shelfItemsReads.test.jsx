import '@testing-library/jest-dom'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { serveCounts } from '../testing/countsProbe.jsx'
import AdminCollection from './AdminCollection.jsx'
import AdminComics from './AdminComics.jsx'
import PlayNext from './PlayNext.jsx'

/**
 * Probe (#1082): how many `GET /api/items` requests each shelf page makes
 * alone, and across one walk Collection -> Comics -> PlayNext -> Collection
 * in one router and one query client. The numbers are the behaviour once the
 * pages share one read (30 s staleTime, every writer invalidating); before
 * the story each page read on its own: 1 alone each, and 4 across the walk.
 */
const EXPECTED = {
  alone: { AdminCollection: 1, AdminComics: 1, PlayNext: 1 },
  walk: 1,
}

const ITEMS_PATH = '/api/items'

const ITEMS = [
  {
    id: 'g1',
    type: 'game',
    title: 'Star Fox',
    status: 'backlog',
    rating: null,
    is_public: false,
    cover_url: null,
    favorite: false,
    finished_at: null,
    times_completed: 0,
    owned_format: 'physical',
    pinned_at: null,
    platform_id: 130,
    platform: 'Nintendo Switch',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'c1',
    type: 'comic',
    title: 'Saga',
    status: 'active',
    rating: null,
    is_public: true,
    year: 2012,
    creator: 'Image',
    cover_url: null,
    external_source: 'comicvine',
    external_id: '4050',
    owned_format: 'physical',
    following: false,
    read_to: 3,
    comic_run: {
      owned: 3,
      released: 3,
      missing: 0,
      state: 'complete',
      ongoing: false,
      segments: [{ kind: 'owned', length: 3 }],
      read: 3,
      unread: 0,
      read_next: null,
      owned_text: '1-3',
    },
    created_at: '2026-10-01T00:00:00Z',
  },
]

const json = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
})

/** Everything the three pages read on mount; the items read is counted. */
function serve() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url)
        .replace(/^https?:\/\/[^/]+/, '')
        .split('?')[0]
      if (path === '/api/picker/continuing') return json({ cards: [] })
      if (path === '/api/picker/skipped-today') return json({ item_ids: [] })
      if (path === '/api/picker/next' && options.method === 'POST')
        return json({ picks: [], candidate_count: 0, profile_size: 9 })
      return json({}, 404)
    }),
  )
  return serveCounts({ [ITEMS_PATH]: () => ITEMS })
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  })

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

function Nav() {
  return (
    <nav>
      <Link to="/admin/collection">to collection</Link>
      <Link to="/admin/shelf/comics">to comics</Link>
      <Link to="/admin/play-next">to play next</Link>
    </nav>
  )
}

const ALONE = {
  AdminCollection: () => <AdminCollection />,
  AdminComics: () => <AdminComics />,
  PlayNext: () => <PlayNext />,
}

describe('shelf items reads (probe)', () => {
  it.each(Object.keys(ALONE))('%s mounted alone', async (name) => {
    const requests = serve()
    renderWithAdminClient(<MemoryRouter>{ALONE[name]()}</MemoryRouter>)
    await settle()
    console.info(`PROBE items reads alone ${name}: ${requests[ITEMS_PATH]}`)
    expect(requests[ITEMS_PATH]).toBe(EXPECTED.alone[name])
  })

  it('across Collection, Comics, PlayNext, Collection in one client', async () => {
    const requests = serve()
    const user = userEvent.setup()
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/collection']}>
        <Nav />
        <Routes>
          <Route path="/admin/collection" element={<AdminCollection />} />
          <Route path="/admin/shelf/comics" element={<AdminComics />} />
          <Route path="/admin/play-next" element={<PlayNext />} />
        </Routes>
      </MemoryRouter>,
    )
    await settle()
    for (const link of ['to comics', 'to play next', 'to collection']) {
      await user.click(screen.getByRole('link', { name: link }))
      await settle()
    }
    console.info(`PROBE items reads across the walk: ${requests[ITEMS_PATH]}`)
    expect(requests[ITEMS_PATH]).toBe(EXPECTED.walk)
  })
})
