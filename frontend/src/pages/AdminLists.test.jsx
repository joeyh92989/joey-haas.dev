import '@testing-library/jest-dom'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import AdminLists from './AdminLists.jsx'

const copy = adminCopy.lists
const json = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
})

const LISTS = [
  { id: 'l1', slug: 'best', title: 'Best of 2026', count: 5, is_public: true },
  { id: 'l2', slug: 'draft', title: 'Draft', count: 1, is_public: false },
]

function stubApi(handlers = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url).replace(/^.*\/api/, '/api')
      const key = `${options.method ?? 'GET'} ${path}`
      calls.push({ key, body: options.body })
      if (handlers[key]) return handlers[key](options)
      if (key === 'GET /api/lists') return json(LISTS)
      return json({}, 404)
    }),
  )
  return calls
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/admin/lists']}>
      <Routes>
        <Route path="admin/lists" element={<AdminLists />} />
        <Route path="admin/lists/:id" element={<p>The editor</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('AdminLists', () => {
  it('lists every list with its count and whether it is public', async () => {
    stubApi()
    renderPage()
    const link = await screen.findByRole('link', { name: 'Best of 2026' })
    expect(link).toHaveAttribute('href', '/admin/lists/l1')
    expect(link.closest('li')).toHaveTextContent('5 games · Public')
    expect(
      screen.getByRole('link', { name: 'Draft' }).closest('li'),
    ).toHaveTextContent('1 game · Private')
    // The title is set in an effect: it can land after the content does.
    await waitFor(() =>
      expect(document.title).toBe('Lists · Admin · Joey Haas'),
    )
  })

  it('says there are none yet', async () => {
    stubApi({ 'GET /api/lists': () => json([]) })
    renderPage()
    expect(await screen.findByText(copy.empty)).toBeInTheDocument()
  })

  it('creates a list from a title and opens it in the editor', async () => {
    const calls = stubApi({
      'POST /api/lists': () => json({ id: 'new-id', title: 'Fresh' }, 201),
    })
    renderPage()
    await screen.findByRole('link', { name: 'Draft' })
    const create = screen.getByRole('button', { name: copy.create })
    expect(create).toBeDisabled()
    await userEvent.type(screen.getByLabelText(copy.titleLabel), '  Fresh ')
    await userEvent.click(create)
    expect(await screen.findByText('The editor')).toBeInTheDocument()
    const post = calls.find((call) => call.key === 'POST /api/lists')
    expect(JSON.parse(post.body)).toEqual({ title: 'Fresh' })
  })

  it('shows the API’s words when creating fails', async () => {
    stubApi({
      'POST /api/lists': () => json({ detail: 'Slug already used' }, 409),
    })
    renderPage()
    await screen.findByRole('link', { name: 'Draft' })
    await userEvent.type(screen.getByLabelText(copy.titleLabel), 'Dup')
    await userEvent.click(screen.getByRole('button', { name: copy.create }))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveClass('admin-error')
  })
})
