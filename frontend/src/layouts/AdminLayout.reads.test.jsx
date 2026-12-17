import '@testing-library/jest-dom'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Admin from '../pages/Admin.jsx'
import AdminCloset from '../pages/AdminCloset.jsx'
import AdminJobs from '../pages/AdminJobs.jsx'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import AdminLayout from './AdminLayout.jsx'

vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))

const ok = (body) => ({ ok: true, status: 200, json: async () => body })

/** Answers what the pages read; everything unknown is a 404. */
function answer(path) {
  switch (path) {
    case '/api/auth/me':
      return ok({ email: 'a@b.c' })
    case '/api/items':
      return ok([{ id: 1, type: 'game', owned_format: 'cartridge' }])
    case '/api/closet/counts':
      return ok({ flagged: 2, untagged: 3 })
    case '/api/closet/review':
      return ok({ tiles: { flagged: 2 } })
    case '/api/closet/garments':
      return ok({ counts: { untagged: 3 }, garments: [] })
    case '/api/intake/counts':
      return ok({ shelf: 1, closet: 0 })
    case '/api/submissions/count':
      return ok({ pending: 1 })
    default:
      return { ok: false, status: 404, json: async () => ({}) }
  }
}

/** Renders the real layout at `path` and returns request counts by path (query string dropped). */
async function reads(path) {
  const counts = {}
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const key = String(url)
        .replace(/^https?:\/\/[^/]+/, '')
        .split('?')[0]
      counts[key] = (counts[key] ?? 0) + 1
      return answer(key)
    }),
  )
  const view = renderWithAdminClient(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Admin />} />
          <Route path="jobs" element={<AdminJobs />} />
          <Route path="closet" element={<AdminCloset />} />
          <Route path="shelf/games" element={<p>stub page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
  await screen.findByRole('navigation', { name: 'Areas' })
  await new Promise((resolve) => setTimeout(resolve, 400))
  view.unmount()
  return counts
}

afterEach(() => vi.unstubAllGlobals())

const GONE = ['/api/items', '/api/closet/review', '/api/closet/garments']
const COUNTS = [
  '/api/closet/counts',
  '/api/intake/counts',
  '/api/submissions/count',
]

describe('AdminLayout reads per route (#1079)', () => {
  it('reads only the three counts on a page that shows no rows', async () => {
    const counts = await reads('/admin/shelf/games')
    for (const path of GONE) expect(counts[path]).toBeUndefined()
    for (const path of COUNTS) expect(counts[path]).toBe(1)
  })

  it('reads the counts once and no rows or garments in the Closet', async () => {
    const counts = await reads('/admin/closet')
    for (const path of ['/api/items', '/api/closet/review'])
      expect(counts[path]).toBeUndefined()
    for (const path of COUNTS) expect(counts[path]).toBe(1)
    // Garments is the page's own read; the layout no longer makes one.
    expect(counts['/api/closet/garments']).toBe(1)
  })

  it('has Home read the rows and closet counts once each', async () => {
    const counts = await reads('/admin')
    expect(counts['/api/items']).toBe(1)
    expect(counts['/api/closet/counts']).toBe(1)
    expect(counts['/api/closet/review']).toBeUndefined()
    expect(counts['/api/closet/garments']).toBeUndefined()
    for (const path of COUNTS) expect(counts[path]).toBe(1)
  })

  it('has Jobs read the rows once', async () => {
    const counts = await reads('/admin/jobs')
    expect(counts['/api/items']).toBe(1)
    expect(counts['/api/closet/review']).toBeUndefined()
    expect(counts['/api/closet/garments']).toBeUndefined()
  })

  describe('returning to a page', () => {
    /** Renders Home/Jobs/stub with a navigator outside the routes. */
    async function visit(counts) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url) => {
          const key = String(url)
            .replace(/^https?:\/\/[^/]+/, '')
            .split('?')[0]
          counts[key] = (counts[key] ?? 0) + 1
          return answer(key)
        }),
      )
      function Go() {
        const navigate = useNavigate()
        return (
          <>
            <button onClick={() => navigate('/admin')}>go home</button>
            <button onClick={() => navigate('/admin/jobs')}>go jobs</button>
            <button onClick={() => navigate('/admin/shelf/games')}>
              go away
            </button>
          </>
        )
      }
      const { client } = renderWithAdminClient(
        <MemoryRouter initialEntries={['/admin']}>
          <Go />
          <Routes>
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<Admin />} />
              <Route path="jobs" element={<AdminJobs />} />
              <Route path="shelf/games" element={<p>stub page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      await screen.findByRole('navigation', { name: 'Areas' })
      // Navigating while the first reads are in flight cancels and repeats
      // them, which inflates the counts (#1217). Let them settle first. The
      // reads start in a passive effect, so isFetching() can still be 0 before
      // they begin: also require the items query to have succeeded.
      await waitFor(() => {
        expect(client.getQueryState(ADMIN_KEYS.items)?.status).toBe('success')
        expect(client.isFetching()).toBe(0)
      })
      return client
    }
    const go = (name) => fireEvent.click(screen.getByRole('button', { name }))

    it('reads closet counts again but not items on returning to Home within 30 s', async () => {
      const counts = {}
      await visit(counts)
      await waitFor(() => expect(counts['/api/items']).toBe(1))
      await waitFor(() => expect(counts['/api/closet/counts']).toBe(1))
      go('go away')
      await screen.findByText('stub page')
      go('go home')
      await waitFor(() => expect(counts['/api/closet/counts']).toBe(2))
      expect(counts['/api/items']).toBe(1)
    })

    it('reads items again on returning to Home after a write invalidated them', async () => {
      const counts = {}
      const client = await visit(counts)
      await waitFor(() => expect(counts['/api/items']).toBe(1))
      go('go away')
      await screen.findByText('stub page')
      await client.invalidateQueries({ queryKey: ADMIN_KEYS.items })
      go('go home')
      await waitFor(() => expect(counts['/api/items']).toBe(2))
    })

    it('does not read items again on returning to Jobs within 30 s', async () => {
      const counts = {}
      await visit(counts)
      go('go jobs')
      await waitFor(() => expect(counts['/api/items']).toBe(1))
      go('go away')
      await screen.findByText('stub page')
      go('go jobs')
      await screen.findByRole('navigation', { name: 'Areas' })
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(counts['/api/items']).toBe(1)
    })

    it('reads items again on returning to Jobs after a write invalidated them', async () => {
      const counts = {}
      const client = await visit(counts)
      go('go jobs')
      await waitFor(() => expect(counts['/api/items']).toBe(1))
      go('go away')
      await screen.findByText('stub page')
      await client.invalidateQueries({ queryKey: ADMIN_KEYS.items })
      go('go jobs')
      await waitFor(() => expect(counts['/api/items']).toBe(2))
    })
  })
})
