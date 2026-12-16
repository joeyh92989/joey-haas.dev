import '@testing-library/jest-dom'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useOutletContext,
} from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminLayout from './AdminLayout.jsx'
import { useQuery } from '@tanstack/react-query'
import { ADMIN_KEYS, readJson, readQuery } from '../lib/adminQueries.js'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'

vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))

/** Opens the account menu once the shell is up. */
async function openMenu() {
  fireEvent.click(await screen.findByRole('button', { name: /^Account/ }))
}

/** A routed page. */
function Page() {
  return <p data-testid="page">page</p>
}

function renderAt(path = '/admin') {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Page />} />
          <Route path="collection" element={<Page />} />
          <Route path="shelf/games" element={<Page />} />
          <Route path="analytics" element={<Page />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

/** Routes each call by URL, so the order the layout asks in never matters. */
function stubApi({
  me = { email: 'admin@example.com' },
  items = [],
  logout,
  session,
} = {}) {
  const fetch = vi.fn(async (url) => {
    const path = String(url)
    if (path.endsWith('/api/auth/me'))
      return session
        ? session()
        : me
          ? { ok: true, status: 200, json: async () => me }
          : { ok: false, status: 401, json: async () => ({}) }
    if (path.endsWith('/api/items'))
      return { ok: true, status: 200, json: async () => items }
    if (path.endsWith('/api/auth/logout'))
      return logout ?? { ok: true, status: 204 }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AdminLayout session states', () => {
  it('offers sign-in, without the shell, when the session check returns 401', async () => {
    stubApi({ me: null })
    renderAt()
    expect(await screen.findByText(/sign in with google/i)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Areas' })).toBeNull()
    expect(screen.queryByTestId('page')).toBeNull()
    expect(document.title).toBe('Admin · Joey Haas')
  })

  it('says it is signed out and links home to the public site (#503)', async () => {
    stubApi({ me: null })
    renderAt()
    expect(await screen.findByText('You are signed out.')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Back to the public site' }),
    ).toHaveAttribute('href', '/')
    expect(screen.getByText(/sign in with google/i)).toBeInTheDocument()
  })

  it('says it after signing out here too', async () => {
    stubApi()
    renderAt()
    await openMenu()
    screen.getByRole('button', { name: 'Sign out' }).click()
    expect(await screen.findByText('You are signed out.')).toBeInTheDocument()
  })

  it('re-reads the rows a page shows when a page asks (#489)', async () => {
    const fetch = stubApi({
      items: [{ id: 'a', type: 'game', owned_format: 'physical' }],
    })
    function Asker() {
      const { refreshItems } = useOutletContext()
      useQuery(readQuery(ADMIN_KEYS.items))
      return <button onClick={refreshItems}>again</button>
    }
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/shelf/games']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="shelf/games" element={<Asker />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const itemCalls = () =>
      fetch.mock.calls.filter(([url]) => String(url).endsWith('/api/items'))
    await screen.findByRole('button', { name: 'again' })
    await waitFor(() => expect(itemCalls()).toHaveLength(1))
    screen.getByRole('button', { name: 'again' }).click()
    await waitFor(() => expect(itemCalls()).toHaveLength(2))
  })

  it('renders the page inside the shell once signed in', async () => {
    stubApi()
    renderAt()
    expect(await screen.findByTestId('page')).toBeInTheDocument()
    expect(screen.getByRole('main')).toContainElement(
      screen.getByTestId('page'),
    )
    expect(screen.getByText('admin@example.com')).toBeInTheDocument()
    expect(
      within(screen.getByRole('navigation', { name: 'Areas' })).getByRole(
        'link',
        { name: 'Shelf' },
      ),
    ).toHaveAttribute('href', '/admin/shelf/games')
  })

  it('gates every admin URL, not just the landing', async () => {
    stubApi({ me: null })
    renderAt('/admin/collection')
    expect(await screen.findByText(/sign in with google/i)).toBeInTheDocument()
    expect(screen.queryByTestId('page')).toBeNull()
  })

  it('explains a rejected account without naming the authorized address', async () => {
    stubApi({ me: null })
    renderAt('/admin?error=access_denied')

    expect(await screen.findByText(/not authorized/i)).toBeInTheDocument()
    // The error must never leak which account would be accepted.
    expect(document.body.textContent).not.toMatch(/josephthaas/i)
  })

  it('stays signed in when sign-out fails, rather than claiming success', async () => {
    // A failed logout leaves a valid 30-day cookie behind. Showing the
    // signed-out view anyway would tell the user they are logged out on a
    // machine where the next visitor still is not.
    const fetch = stubApi({ logout: { ok: false, status: 500 } })
    renderAt()
    await openMenu()
    screen.getByRole('button', { name: 'Sign out' }).click()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Couldn’t sign out. Try again in a minute.')
    // The line lives in the account menu, not in the page.
    expect(alert.closest('.acct-panel')).not.toBeNull()
    expect(screen.getByRole('main')).not.toContainElement(alert)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/logout'),
      expect.objectContaining({ method: 'POST' }),
    )
    expect(screen.queryByText(/sign in with google/i)).not.toBeInTheDocument()
    // The shell and the page stay, so nothing unsaved on it is lost.
    expect(screen.getByTestId('page')).toBeInTheDocument()
    expect(
      screen.getByRole('navigation', { name: 'Areas' }),
    ).toBeInTheDocument()
  })

  it('clears the query cache when sign-out succeeds (#1076)', async () => {
    const fetch = stubApi()
    const real = fetch.getMockImplementation()
    const bodies = {
      '/api/closet/counts': { flagged: 2, untagged: 1 },
      '/api/intake/counts': { shelf: 3, closet: 0 },
      '/api/submissions/count': { pending: 4 },
    }
    fetch.mockImplementation(async (url, options) => {
      const body = Object.entries(bodies).find(([path]) =>
        String(url).endsWith(path),
      )?.[1]
      return body
        ? { ok: true, status: 200, json: async () => body }
        : real(url, options)
    })
    const { client } = renderAt()
    await waitFor(() =>
      expect(
        screen.getByRole('link', { name: /^Closet/ }),
      ).toHaveAccessibleName('Closet, 2 to review'),
    )
    expect(client.getQueryData(['/api/submissions/count'])).toEqual({
      pending: 4,
    })
    await openMenu()
    screen.getByRole('button', { name: 'Sign out' }).click()
    expect(await screen.findByText(/sign in with google/i)).toBeInTheDocument()
    // The layout's own (now disabled) observers keep empty entries; no data
    // survives in any of them.
    for (const query of client.getQueryCache().getAll())
      expect(query.state.data).toBeUndefined()
    const reads = () =>
      fetch.mock.calls.filter(([url]) => String(url).includes('/count')).length
    const settled = reads()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(reads()).toBe(settled)
  })

  it('keeps the query cache when sign-out fails (#1076)', async () => {
    stubApi({ logout: { ok: false, status: 500 } })
    const { client } = renderAt()
    client.setQueryData(['/api/items'], [{ id: 'a' }])
    await openMenu()
    screen.getByRole('button', { name: 'Sign out' }).click()
    await screen.findByRole('alert')
    expect(client.getQueryData(['/api/items'])).toEqual([{ id: 'a' }])
  })

  it('offers sign-in again after a sign-out the server confirmed', async () => {
    stubApi()
    renderAt()
    await openMenu()
    screen.getByRole('button', { name: 'Sign out' }).click()
    expect(await screen.findByText(/sign in with google/i)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Areas' })).toBeNull()
    // Focus moves in an effect after the commit that drew the gate.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('main')),
    )
  })

  it('reads a server error on the session check as an error, with a retry', async () => {
    let answer = { ok: false, status: 503, json: async () => ({}) }
    stubApi({ session: () => answer })
    renderAt()
    expect(await screen.findByRole('alert')).toHaveTextContent(/didn’t load/i)
    expect(screen.queryByText(/sign in with google/i)).not.toBeInTheDocument()

    answer = { ok: true, status: 200, json: async () => ({ email: 'a@b.c' }) }
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(await screen.findByTestId('page')).toBeInTheDocument()
  })

  it('reports an unreachable API rather than hanging silently', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    renderAt()
    await waitFor(() =>
      expect(screen.getByText(/didn’t load/i)).toBeInTheDocument(),
    )
  })
})

describe('AdminLayout reads', () => {
  it('reads no rows, garments or review: Games shows no count', async () => {
    const fetch = stubApi({ items: [{ id: 1, type: 'game' }] })
    renderAt('/admin/shelf/games')
    await screen.findByTestId('page')
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([url]) => String(url).endsWith('/api/auth/me')),
      ).toBe(true),
    )
    expect(screen.getByRole('link', { name: 'Games' })).toBeInTheDocument()
    const paths = fetch.mock.calls.map(([url]) => String(url))
    for (const gone of [
      '/api/items',
      '/api/closet/garments',
      '/api/closet/review',
    ])
      expect(paths.some((path) => path.endsWith(gone))).toBe(false)
  })

  it('keeps the page and shell up when every badge read fails', async () => {
    const fetch = vi.fn(async (url) =>
      String(url).endsWith('/api/auth/me')
        ? { ok: true, status: 200, json: async () => ({ email: 'a@b.c' }) }
        : { ok: false, status: 500, json: async () => ({}) },
    )
    vi.stubGlobal('fetch', fetch)
    renderAt()
    expect(await screen.findByTestId('page')).toHaveTextContent('page')
    expect(screen.getByRole('link', { name: 'Shelf' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Closet/ })).toHaveAccessibleName(
      'Closet',
    )
  })
})

describe('AdminLayout closet badge', () => {
  /** The session, and `/api/closet/counts` answering each `flagged` in turn. */
  function stubReview(...flagged) {
    let index = 0
    const fetch = vi.fn(async (url) => {
      const path = String(url)
      if (path.endsWith('/api/auth/me'))
        return { ok: true, status: 200, json: async () => ({ email: 'a@b.c' }) }
      if (path.endsWith('/api/closet/counts')) {
        const value = flagged[Math.min(index++, flagged.length - 1)]
        return {
          ok: true,
          status: 200,
          json: async () => ({ flagged: value, untagged: 0 }),
        }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  const closetLink = () =>
    within(screen.getByRole('navigation', { name: 'Areas' })).getByRole(
      'link',
      { name: /^Closet/ },
    )

  it('shows the flagged count as "to review" on the Closet area', async () => {
    stubReview(3)
    renderAt()
    await screen.findByTestId('page')
    await waitFor(() =>
      expect(closetLink()).toHaveAccessibleName('Closet, 3 to review'),
    )
  })

  it.each([0, null])('shows no badge when the count is %s', async (value) => {
    const fetch = stubReview(value)
    renderAt()
    await screen.findByTestId('page')
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([url]) =>
          String(url).endsWith('/api/closet/counts'),
        ),
      ).toBe(true),
    )
    expect(closetLink()).toHaveAccessibleName('Closet')
  })

  it('reads the count again on the way into the Closet area', async () => {
    const fetch = stubReview(3, 5)
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/collection']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route
              path="collection"
              element={<Link to="/admin/closet/review">to review</Link>}
            />
            <Route path="closet/review" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(closetLink()).toHaveAccessibleName('Closet, 3 to review'),
    )
    fireEvent.click(screen.getByRole('link', { name: 'to review' }))
    await waitFor(() =>
      expect(closetLink()).toHaveAccessibleName('Closet, 5 to review'),
    )
    expect(
      fetch.mock.calls.filter(([url]) =>
        String(url).endsWith('/api/closet/counts'),
      ),
    ).toHaveLength(2)
  })
})

describe('AdminLayout intake badge', () => {
  it("shows each area's entries left to check on its Add page", async () => {
    const fetch = vi.fn(async (url) => {
      const path = String(url)
      if (path.endsWith('/api/auth/me'))
        return { ok: true, status: 200, json: async () => ({ email: 'a@b.c' }) }
      if (path.endsWith('/api/intake/counts'))
        return {
          ok: true,
          status: 200,
          json: async () => ({ shelf: 7, closet: 0 }),
        }
      return { ok: false, status: 404, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetch)
    renderAt('/admin/collection')
    await screen.findByTestId('page')
    const pages = await screen.findByRole('navigation', { name: 'Shelf pages' })
    await waitFor(() =>
      expect(
        within(pages).getByRole('link', { name: 'Add, 7 to check' }),
      ).toBeInTheDocument(),
    )
  })

  it('reads the counts on sign-in and on entering Add, not on leaving it (#952)', async () => {
    const fetch = vi.fn(async (url) => {
      const path = String(url)
      if (path.endsWith('/api/auth/me'))
        return { ok: true, status: 200, json: async () => ({ email: 'a@b.c' }) }
      if (path.endsWith('/api/intake/counts'))
        return {
          ok: true,
          status: 200,
          json: async () => ({ shelf: 7, closet: 0 }),
        }
      return { ok: false, status: 404, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetch)
    const reads = () =>
      fetch.mock.calls.filter(([url]) =>
        String(url).endsWith('/api/intake/counts'),
      ).length
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/collection/add']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route
              path="collection/add"
              element={<Link to="/admin/shelf/games">to games</Link>}
            />
            <Route
              path="shelf/games"
              element={<Link to="/admin/collection/add">to add</Link>}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const pages = await screen.findByRole('navigation', { name: 'Shelf pages' })
    await waitFor(() =>
      expect(
        within(pages).getByRole('link', { name: 'Add, 7 to check' }),
      ).toBeInTheDocument(),
    )
    expect(reads()).toBe(1)
    fireEvent.click(screen.getByRole('link', { name: 'to games' }))
    await screen.findByRole('link', { name: 'to add' })
    expect(reads()).toBe(1)
    fireEvent.click(screen.getByRole('link', { name: 'to add' }))
    await waitFor(() => expect(reads()).toBe(2))
  })
})

describe('AdminLayout submissions badge', () => {
  const stub = (count) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const path = String(url)
        if (path.endsWith('/api/auth/me'))
          return {
            ok: true,
            status: 200,
            json: async () => ({ email: 'a@b.c' }),
          }
        if (path.endsWith('/api/submissions/count')) return count()
        return { ok: false, status: 404, json: async () => ({}) }
      }),
    )

  it('shows the pending count on the Submissions page', async () => {
    stub(() => ({ ok: true, status: 200, json: async () => ({ pending: 4 }) }))
    renderAt('/admin/analytics')
    await screen.findByTestId('page')
    const pages = await screen.findByRole('navigation', {
      name: 'Site & jobs pages',
    })
    await waitFor(() =>
      expect(
        within(pages).getByRole('link', { name: 'Submissions, 4 to review' }),
      ).toBeInTheDocument(),
    )
  })

  it('shows no badge when the count fails', async () => {
    stub(() => ({ ok: false, status: 500, json: async () => ({}) }))
    renderAt('/admin/analytics')
    await screen.findByTestId('page')
    const pages = await screen.findByRole('navigation', {
      name: 'Site & jobs pages',
    })
    expect(
      within(pages).getByRole('link', { name: 'Submissions' }),
    ).toBeInTheDocument()
  })
})

describe('AdminLayout session ended by a query (#1191)', () => {
  /** An adopted page: reads one path through the query client. */
  function Adopted() {
    const { isError } = useQuery({
      queryKey: ['/api/adopted'],
      queryFn: ({ signal }) => readJson('/api/adopted', signal),
    })
    return <p data-testid="page">{isError ? 'failed' : 'loading'}</p>
  }

  function renderAdopted() {
    return renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<Adopted />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  /** The base stub, with `/api/adopted` answered by `status`. */
  function stubAdopted(status) {
    const base = stubApi()
    const fetch = vi.fn(async (url, options) =>
      String(url).endsWith('/api/adopted')
        ? { ok: false, status, json: async () => ({}) }
        : base(url, options),
    )
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it('shows the signed-out gate when a query gets a 401, and stops asking', async () => {
    const fetch = stubAdopted(401)
    renderAdopted()
    expect(await screen.findByText(/sign in with google/i)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Areas' })).toBeNull()
    await waitFor(() => expect(document.activeElement?.id).toBe('main'))
    const settled = fetch.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(fetch.mock.calls).toHaveLength(settled)
  })

  it('keeps the shell up when a query gets a 500', async () => {
    stubAdopted(500)
    renderAdopted()
    expect(await screen.findByText('failed')).toBeInTheDocument()
    expect(
      screen.getByRole('navigation', { name: 'Areas' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/sign in with google/i)).toBeNull()
  })
})
