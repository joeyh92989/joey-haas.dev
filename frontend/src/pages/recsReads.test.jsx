import '@testing-library/jest-dom'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import AdminDiscover from './AdminDiscover.jsx'
import AdminRadar from './AdminRadar.jsx'

/**
 * Probe (#1083): how many `GET /api/recommendations` requests (query string
 * dropped, so both kinds) each recommendation page makes alone, and across one
 * walk Discover -> Radar -> Discover in one router and one query client.
 *
 * BEFORE (unmodified pages, each reading in its own effect): alone Discover 1,
 * Radar 1; walk total 3 (discover 2, radar 1).
 * BETWEEN (#1083, pages on useAdminRecommendations, staleTime 0 so every
 * mount re-read): the same numbers, 3.
 * AFTER (#1207, every writer invalidates, the two list reads at a 30 s
 * staleTime): walk total 2 (discover 1, radar 1), the third mount is inside
 * the window. EXPECTED holds the after values.
 */
const EXPECTED = {
  alone: { AdminDiscover: 1, AdminRadar: 1 },
  walk: { total: 2, discover: 1, radar: 1 },
}

const RECS_PATH = '/api/recommendations'

const DISCOVER = {
  generated_at: '2026-09-27T10:00:00Z',
  personalised: true,
  ranked_by: 'model',
  model_note: null,
  picks: [],
}

const RADAR = {
  generated_at: '2026-09-27T10:00:00Z',
  personalised: true,
  catalogue: { stores_at: null, registry_at: null },
  sections: { suggested: [], dated_later: [], digital: [] },
}

const json = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
})

/** Serves every read both pages make on mount; counts the recommendations reads. */
function serve() {
  const requests = { total: 0, discover: 0, radar: 0 }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const [path, query = ''] = String(url)
        .replace(/^https?:\/\/[^/]+/, '')
        .split('?')
      if (path === RECS_PATH) {
        requests.total += 1
        const kind = new URLSearchParams(query).get('kind')
        if (kind === 'radar') {
          requests.radar += 1
          return json(RADAR)
        }
        requests.discover += 1
        return json(DISCOVER)
      }
      if (path === '/api/recommendations/watching') return json([])
      if (path === '/api/items') return json([])
      return json({}, 404)
    }),
  )
  return requests
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  })

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

const ALONE = {
  AdminDiscover: () => <AdminDiscover />,
  AdminRadar: () => <AdminRadar />,
}

function Shell() {
  return <Outlet context={{ signedIn: true }} />
}

describe('recommendations reads (probe)', () => {
  it.each(Object.keys(ALONE))('%s mounted alone', async (name) => {
    const requests = serve()
    renderWithAdminClient(
      <MemoryRouter>
        <Routes>
          <Route element={<Shell />}>
            <Route path="*" element={ALONE[name]()} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    await settle()
    console.info(`PROBE recommendations reads alone ${name}: ${requests.total}`)
    expect(requests.total).toBe(EXPECTED.alone[name])
  })

  it('across Discover, Radar, Discover in one client', async () => {
    const requests = serve()
    const user = userEvent.setup()
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/discover']}>
        <nav>
          <Link to="/admin/discover">to discover</Link>
          <Link to="/admin/radar">to radar</Link>
        </nav>
        <Routes>
          <Route element={<Shell />}>
            <Route path="/admin/discover" element={<AdminDiscover />} />
            <Route path="/admin/radar" element={<AdminRadar />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    await settle()
    for (const link of ['to radar', 'to discover']) {
      await user.click(screen.getByRole('link', { name: link }))
      await settle()
    }
    console.info(
      `PROBE recommendations reads across the walk: ${JSON.stringify(requests)}`,
    )
    expect(requests).toEqual(EXPECTED.walk)
  })
})
