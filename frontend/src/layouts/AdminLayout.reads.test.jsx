import '@testing-library/jest-dom'
import { useQuery } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import {
  MemoryRouter,
  Route,
  Routes,
  useNavigate,
  useOutletContext,
} from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Admin from '../pages/Admin.jsx'
import AdminCloset from '../pages/AdminCloset.jsx'
import AdminJobs from '../pages/AdminJobs.jsx'
import { ADMIN_KEYS, readQuery } from '../lib/adminQueries.js'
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

  it('re-reads only its own key when a page calls a callback', async () => {
    const counts = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const key = String(url).replace(/^https?:\/\/[^/]+/, '')
        counts[key] = (counts[key] ?? 0) + 1
        return answer(key)
      }),
    )
    function Page() {
      const context = useOutletContext()
      useQuery(readQuery(ADMIN_KEYS.items))
      return (
        <>
          <button onClick={context.refreshItems}>items</button>
          <button onClick={context.refreshIntakeCounts}>intake</button>
          <button onClick={context.setClosetReview}>closet</button>
          <button onClick={context.setSubmissionsPending}>submissions</button>
        </>
      )
    }
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/shelf/games']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="shelf/games" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const button = async (name) =>
      fireEvent.click(await screen.findByRole('button', { name }))
    const settled = async (path, count) =>
      waitFor(() => expect(counts[path]).toBe(count))
    await settled('/api/items', 1)
    for (const path of COUNTS) await settled(path, 1)

    await button('items')
    await settled('/api/items', 2)
    await button('intake')
    await settled('/api/intake/counts', 2)
    await button('closet')
    await settled('/api/closet/counts', 2)
    await button('submissions')
    await settled('/api/submissions/count', 2)
    // Each callback read its own key only.
    expect(counts['/api/items']).toBe(2)
    expect(counts['/api/intake/counts']).toBe(2)
    expect(counts['/api/closet/counts']).toBe(2)
    expect(counts['/api/submissions/count']).toBe(2)
  })
  /** Renders the layout with stub pages that call the layout's callbacks. */
  function renderCallbackPages(path, counts) {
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
    function Page() {
      const context = useOutletContext()
      return (
        <>
          <button onClick={() => context.setSubmissionsPending(5)}>
            decide
          </button>
          <button onClick={() => context.setClosetReview(7)}>review</button>
          <button onClick={() => context.setClosetUntagged(4)}>untag</button>
        </>
      )
    }
    return renderWithAdminClient(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="analytics" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  it('takes the submissions figure a page passes, with no second read', async () => {
    const counts = {}
    renderCallbackPages('/admin/analytics', counts)
    const pages = await screen.findByRole('navigation', {
      name: 'Site & jobs pages',
    })
    await waitFor(() =>
      within(pages).getByRole('link', { name: 'Submissions, 1 to review' }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'decide' }))
    await waitFor(() =>
      within(pages).getByRole('link', { name: 'Submissions, 5 to review' }),
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(counts['/api/submissions/count']).toBe(1)
  })

  it('has the Closet badge follow a Review decision with no extra read', async () => {
    const counts = {}
    renderCallbackPages('/admin/analytics', counts)
    const areas = await screen.findByRole('navigation', { name: 'Areas' })
    await waitFor(() =>
      within(areas).getByRole('link', { name: 'Closet, 2 to review' }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'review' }))
    await waitFor(() =>
      within(areas).getByRole('link', { name: 'Closet, 7 to review' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'untag' }))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(counts['/api/closet/counts']).toBe(1)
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
      renderWithAdminClient(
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
    }
    const go = (name) => fireEvent.click(screen.getByRole('button', { name }))

    it('reads items and closet counts again on returning to Home', async () => {
      const counts = {}
      await visit(counts)
      await waitFor(() => expect(counts['/api/items']).toBe(1))
      await waitFor(() => expect(counts['/api/closet/counts']).toBe(1))
      go('go away')
      await screen.findByText('stub page')
      go('go home')
      await waitFor(() => expect(counts['/api/items']).toBe(2))
      await waitFor(() => expect(counts['/api/closet/counts']).toBe(2))
    })

    it('reads items again on returning to Jobs', async () => {
      const counts = {}
      await visit(counts)
      go('go jobs')
      await waitFor(() => expect(counts['/api/items']).toBe(2))
      go('go away')
      await screen.findByText('stub page')
      go('go jobs')
      await waitFor(() => expect(counts['/api/items']).toBe(3))
    })
  })
})
