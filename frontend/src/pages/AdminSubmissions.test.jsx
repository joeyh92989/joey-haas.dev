import '@testing-library/jest-dom'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import AdminLayout from '../layouts/AdminLayout.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import AdminSubmissions from './AdminSubmissions.jsx'

vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))

// Rows copy the contract's shape (docs/planning/2026-12-11-recommend-a-game-design.md):
// {id, kind, title, by_name, message, status, created_at, decided_at}.
const row = (over) => ({
  id: 1,
  kind: 'game',
  title: 'Hades',
  by_name: null,
  message: null,
  status: 'pending',
  created_at: '2026-12-10T09:00:00Z',
  decided_at: null,
  ...over,
})
const PENDING = row({
  id: 2,
  title: 'Celeste',
  by_name: 'Sam',
  message: 'Climb!',
})
const PLAIN = row({ id: 3, title: 'Dredge' })
const DONE = row({
  id: 4,
  title: 'Tunic',
  status: 'approved',
  decided_at: '2026-12-10T10:00:00Z',
})

function respond(body, status = 200) {
  return { ok: status < 400, status, json: async () => body }
}

function stubApi({ items = [PENDING, PLAIN, DONE], decide } = {}) {
  const fetch = vi.fn(async (url, init) => {
    const path = String(url)
    if (path.endsWith('/api/auth/me')) return respond({ email: 'a@b.c' })
    if (path.endsWith('/api/submissions/count'))
      return respond({
        pending: items.filter((i) => i.status === 'pending').length,
      })
    if (path.endsWith('/api/submissions') && !init?.method)
      return respond({ items })
    const match = path.match(/\/api\/submissions\/(\d+)\/decide$/)
    if (match && init?.method === 'POST') {
      const { status } = JSON.parse(init.body)
      if (decide) return decide(Number(match[1]), status)
      const found = items.find((i) => i.id === Number(match[1]))
      return respond({
        ...found,
        status,
        decided_at: status === 'pending' ? null : '2026-12-11T08:00:00Z',
      })
    }
    return respond({}, 404)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function renderPage() {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={['/admin/site/submissions']}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="site/submissions" element={<AdminSubmissions />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const decideCalls = (fetch) =>
  fetch.mock.calls.filter(([url]) => String(url).includes('/decide'))

afterEach(() => vi.unstubAllGlobals())

describe('AdminSubmissions', () => {
  it('sets the badge from the count route after a decision and an undo', async () => {
    let pending = 50 // more than the page lists: the list is capped
    const fetch = stubApi({
      decide: (id, status) => {
        pending = status === 'pending' ? 50 : 49
        return respond({
          ...PENDING,
          id,
          status,
          decided_at: status === 'pending' ? null : '2026-12-11T08:00:00Z',
        })
      },
    })
    const base = fetch.getMockImplementation()
    fetch.mockImplementation(async (url, init) =>
      String(url).endsWith('/api/submissions/count')
        ? respond({ pending })
        : base(url, init),
    )
    const user = userEvent.setup()
    renderPage()
    const link = await screen.findByRole('link', { name: /^Submissions/ })
    await waitFor(() =>
      expect(link).toHaveAccessibleName('Submissions, 50 to review'),
    )
    const celeste = screen
      .getByRole('heading', { name: 'Celeste' })
      .closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(link).toHaveAccessibleName('Submissions, 49 to review'),
    )
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(link).toHaveAccessibleName('Submissions, 50 to review'),
    )
  })

  it('keeps the badge when the count read fails after a decision', async () => {
    let fail = false
    const fetch = stubApi()
    const base = fetch.getMockImplementation()
    fetch.mockImplementation(async (url, init) =>
      String(url).endsWith('/api/submissions/count') && fail
        ? respond({}, 500)
        : base(url, init),
    )
    const user = userEvent.setup()
    renderPage()
    const link = await screen.findByRole('link', { name: /^Submissions/ })
    await waitFor(() =>
      expect(link).toHaveAccessibleName('Submissions, 2 to review'),
    )
    fail = true
    const celeste = screen
      .getByRole('heading', { name: 'Celeste' })
      .closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    await screen.findByRole('status')
    expect(link).toHaveAccessibleName('Submissions, 2 to review')
  })

  it('lists pending rows first, each with Approve and Reject', async () => {
    stubApi()
    renderPage()
    const list = await screen.findByRole('list', { name: 'Submissions' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((r) => within(r).getByRole('heading').textContent)).toEqual(
      ['Celeste', 'Dredge', 'Tunic'],
    )
    expect(
      within(rows[0]).getByRole('button', { name: 'Approve' }),
    ).toBeInTheDocument()
    expect(
      within(rows[0]).getByRole('button', { name: 'Reject' }),
    ).toBeInTheDocument()
  })

  it('shows by_name and message only when present', async () => {
    stubApi()
    renderPage()
    await screen.findByText('Climb!')
    expect(screen.getByText(/Sam/)).toBeInTheDocument()
    const plain = screen.getByRole('heading', { name: 'Dredge' }).closest('li')
    expect(within(plain).queryByText(/from/i)).toBeNull()
    expect(plain.querySelector('blockquote')).toBeNull()
  })

  it('renders submitted text as text, never as HTML', async () => {
    stubApi({
      items: [
        row({
          id: 9,
          title: '<img src=x onerror=alert(1)>',
          message: '<b>hi</b>',
        }),
      ],
    })
    const { container } = renderPage()
    await screen.findByText('<b>hi</b>')
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
    expect(container.querySelector('img, b')).toBeNull()
  })

  it('approves with one POST, then offers Undo, which posts pending', async () => {
    const fetch = stubApi()
    const user = userEvent.setup()
    renderPage()
    const celeste = (
      await screen.findByRole('heading', { name: 'Celeste' })
    ).closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Approved Celeste',
    )
    expect(decideCalls(fetch)).toHaveLength(1)
    const [url, init] = decideCalls(fetch)[0]
    expect(String(url)).toMatch(/\/api\/submissions\/2\/decide$/)
    expect(JSON.parse(init.body)).toEqual({ status: 'approved' })

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(decideCalls(fetch)).toHaveLength(2))
    expect(JSON.parse(decideCalls(fetch)[1][1].body)).toEqual({
      status: 'pending',
    })
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull(),
    )
  })

  it('rejects the same way', async () => {
    const fetch = stubApi()
    const user = userEvent.setup()
    renderPage()
    const dredge = (
      await screen.findByRole('heading', { name: 'Dredge' })
    ).closest('li')
    await user.click(within(dredge).getByRole('button', { name: 'Reject' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Rejected Dredge',
    )
    expect(JSON.parse(decideCalls(fetch)[0][1].body)).toEqual({
      status: 'rejected',
    })
  })

  it('says so when a decision fails and keeps the row', async () => {
    stubApi({ decide: () => respond({ detail: 'boom' }, 500) })
    const user = userEvent.setup()
    renderPage()
    const celeste = (
      await screen.findByRole('heading', { name: 'Celeste' })
    ).closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      adminCopy.submissions.decideFailed,
    )
    expect(screen.getByRole('heading', { name: 'Celeste' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it.each([401, 403])(
    'says the session ended when a decision is refused (%i)',
    async (status) => {
      stubApi({
        decide: () => respond({ detail: 'Not authenticated' }, status),
      })
      const user = userEvent.setup()
      renderPage()
      const celeste = (
        await screen.findByRole('heading', { name: 'Celeste' })
      ).closest('li')
      await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Your session ended. Sign in again.',
      )
      expect(screen.queryByText(adminCopy.submissions.decideFailed)).toBeNull()
    },
  )

  it('says the same when the network fails', async () => {
    stubApi({
      decide: () => {
        throw new TypeError('offline')
      },
    })
    const user = userEvent.setup()
    renderPage()
    const celeste = (
      await screen.findByRole('heading', { name: 'Celeste' })
    ).closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      adminCopy.submissions.decideFailed,
    )
  })

  it('drops the row when the decision finds it gone (404)', async () => {
    stubApi({ decide: () => respond({ detail: 'Not found' }, 404) })
    const user = userEvent.setup()
    renderPage()
    const celeste = (
      await screen.findByRole('heading', { name: 'Celeste' })
    ).closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Celeste' })).toBeNull(),
    )
    expect(screen.getByRole('heading', { name: 'Dredge' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows an empty state when nothing was suggested', async () => {
    stubApi({ items: [] })
    renderPage()
    expect(await screen.findByText(/No suggestions/)).toBeInTheDocument()
  })

  it('shows a retry when the list fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        String(url).endsWith('/api/auth/me')
          ? respond({ email: 'a@b.c' })
          : respond({}, 500),
      ),
    )
    renderPage()
    expect(
      await screen.findByRole('button', { name: /try again/i }),
    ).toBeInTheDocument()
  })

  it("moves focus to Undo after a decision, then to the row's Approve after Undo", async () => {
    stubApi()
    const user = userEvent.setup()
    renderPage()
    const celeste = (
      await screen.findByRole('heading', { name: 'Celeste' })
    ).closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus(),
    )
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(
        within(celeste).getByRole('button', { name: 'Approve' }),
      ).toHaveFocus(),
    )
  })

  it('announces the undo as a toast without an Undo button', async () => {
    stubApi()
    const user = userEvent.setup()
    renderPage()
    const celeste = (
      await screen.findByRole('heading', { name: 'Celeste' })
    ).closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      adminCopy.submissions.undone('Celeste'),
    )
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('refreshes the badge once the list has loaded', async () => {
    let calls = 0
    const fetch = stubApi()
    const base = fetch.getMockImplementation()
    fetch.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/api/submissions/count')) {
        calls += 1
        return respond({ pending: calls === 1 ? 1 : 9 })
      }
      return base(url, init)
    })
    renderPage()
    const link = await screen.findByRole('link', { name: /^Submissions/ })
    await waitFor(() =>
      expect(link).toHaveAccessibleName('Submissions, 9 to review'),
    )
  })
})
