import '@testing-library/jest-dom'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminLayout from '../layouts/AdminLayout.jsx'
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
  return render(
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
    stubApi({ decide: () => respond({ detail: 'Not found' }, 404) })
    const user = userEvent.setup()
    renderPage()
    const celeste = (
      await screen.findByRole('heading', { name: 'Celeste' })
    ).closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not found')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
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

  it('keeps the Submissions badge in step with a decision', async () => {
    stubApi()
    const user = userEvent.setup()
    renderPage()
    const link = await screen.findByRole('link', { name: /^Submissions/ })
    await waitFor(() =>
      expect(link).toHaveAccessibleName('Submissions, 2 to review'),
    )
    const celeste = screen
      .getByRole('heading', { name: 'Celeste' })
      .closest('li')
    await user.click(within(celeste).getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(link).toHaveAccessibleName('Submissions, 1 to review'),
    )
  })
})
