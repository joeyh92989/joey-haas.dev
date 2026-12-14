import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { axeViolations } from '../lib/axe.test-util.js'
import AdminList from './AdminList.jsx'

const copy = adminCopy.lists
const json = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
})

const entry = (position, id, title, extra = {}) => ({
  position,
  item_id: id,
  title,
  cover_url: null,
  is_public: true,
  note: null,
  ...extra,
})

const LIST = {
  id: 'l1',
  slug: 'best',
  title: 'Best of 2026',
  description: 'Finished this year.',
  is_public: true,
  count: 3,
  entries: [
    entry(1, 'a', 'Alpha', { note: 'First' }),
    entry(2, 'b', 'Bravo', { is_public: false }),
    entry(3, 'c', 'Charlie'),
  ],
}

const GAMES = [
  {
    id: 'a',
    title: 'Alpha',
    type: 'game',
    status: 'finished',
    owned_format: 'physical',
  },
  {
    id: 'd',
    title: 'Delta Force',
    type: 'game',
    status: 'finished',
    owned_format: 'digital',
    year: 1998,
  },
  {
    id: 'w',
    title: 'Delta Want',
    type: 'game',
    status: 'backlog',
    owned_format: 'none',
  },
]

function stubApi(handlers = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url).replace(/^.*\/api/, '/api')
      const key = `${options.method ?? 'GET'} ${path}`
      calls.push({ key, body: options.body && JSON.parse(options.body) })
      if (handlers[key]) return handlers[key](options)
      if (key === 'GET /api/lists/l1') return json(LIST)
      if (key === 'GET /api/items?type=game') return json(GAMES)
      return json({}, 404)
    }),
  )
  return calls
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/admin/lists/l1']}>
      <Routes>
        <Route path="admin/lists/:id" element={<AdminList />} />
        <Route path="admin/lists" element={<p>The index</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

const titlesInOrder = () =>
  screen
    .getAllByRole('listitem')
    .filter((item) => item.hasAttribute('data-entry'))
    .map((item) =>
      within(item)
        .getByLabelText(/^Note for/)
        .getAttribute('aria-label'),
    )

afterEach(() => vi.unstubAllGlobals())

describe('AdminList', () => {
  it('draws an empty list with EmptyState and 500-weight headings (#793)', async () => {
    stubApi({
      'GET /api/lists/l1': () => json({ ...LIST, entries: [], count: 0 }),
    })
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    expect(
      screen.getByText(copy.entriesEmpty).closest('.empty-state'),
    ).not.toBeNull()
    for (const name of [copy.addHeading, copy.entriesHeading]) {
      const h = screen.getByRole('heading', { level: 2, name })
      expect(h).toHaveClass('font-medium')
      expect(h).not.toHaveClass('font-semibold')
    }
  })

  it('gives Back to lists and View the phone hit height (#791)', async () => {
    stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    for (const name of [copy.backToLists, copy.view]) {
      expect(screen.getByRole('link', { name })).toHaveClass('tap-phone')
    }
  })

  it('shows the details and the games in order, with notes', async () => {
    stubApi()
    renderPage()
    expect(await screen.findByLabelText(copy.titleLabel)).toHaveValue(
      'Best of 2026',
    )
    expect(screen.getByLabelText(copy.slugLabel)).toHaveValue('best')
    expect(screen.getByLabelText(copy.descriptionLabel)).toHaveValue(
      'Finished this year.',
    )
    expect(screen.getByLabelText(copy.publicLabel)).toBeChecked()
    expect(titlesInOrder()).toEqual([
      'Note for Alpha',
      'Note for Bravo',
      'Note for Charlie',
    ])
    expect(screen.getByLabelText('Note for Alpha')).toHaveValue('First')
    expect(screen.getByText(copy.notPublic)).toBeInTheDocument()
    // The title is set in an effect: it can land after the content does.
    await waitFor(() =>
      expect(document.title).toBe('Best of 2026 · Admin · Joey Haas'),
    )
  })

  it('moves a game up and down, announces it and keeps focus on the button', async () => {
    stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    const down = screen.getByRole('button', { name: copy.moveDown('Alpha') })
    await userEvent.click(down)
    expect(titlesInOrder()).toEqual([
      'Note for Bravo',
      'Note for Alpha',
      'Note for Charlie',
    ])
    expect(screen.getByText(copy.moved('Alpha', 2, 3))).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: copy.moveDown('Alpha') }),
    ).toHaveFocus()
    await userEvent.click(
      screen.getByRole('button', { name: copy.moveUp('Alpha') }),
    )
    expect(titlesInOrder()[0]).toBe('Note for Alpha')
  })

  it('disables Up on the first game and Down on the last', async () => {
    stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    expect(
      screen.getByRole('button', { name: copy.moveUp('Alpha') }),
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: copy.moveDown('Charlie') }),
    ).toBeDisabled()
  })

  it('moves focus to the neighbouring button when a move reaches an end', async () => {
    stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    await userEvent.click(
      screen.getByRole('button', { name: copy.moveUp('Bravo') }),
    )
    // Bravo is first now: its Up is disabled, so focus lands on Down.
    expect(
      screen.getByRole('button', { name: copy.moveDown('Bravo') }),
    ).toHaveFocus()
  })

  it('counts a note against 200 and caps it there', async () => {
    stubApi()
    renderPage()
    const note = await screen.findByLabelText('Note for Charlie')
    expect(note).toHaveAttribute('maxlength', '200')
    const count = document.getElementById('list-note-c-count')
    expect(count).toHaveTextContent('0 / 200')
    await userEvent.type(note, 'Great')
    expect(count).toHaveTextContent('5 / 200')
  })

  it('adds a game from the search at the end, offering only listable games', async () => {
    stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    await userEvent.type(screen.getByLabelText(copy.searchLabel), 'delta')
    // The wanted game and the game already on the list are not offered.
    expect(screen.queryByText('Delta Want')).not.toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: `${copy.add} Delta Force` }),
    )
    expect(titlesInOrder().at(-1)).toBe('Note for Delta Force')
    expect(screen.getByText(copy.added('Delta Force'))).toBeInTheDocument()
    expect(screen.getByLabelText(copy.searchLabel)).toHaveValue('')
    await userEvent.type(screen.getByLabelText(copy.searchLabel), 'alpha')
    expect(screen.getByText(copy.searchNone)).toBeInTheDocument()
  })

  it('removes a game', async () => {
    stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    await userEvent.click(
      screen.getByRole('button', { name: copy.removeName('Bravo') }),
    )
    expect(titlesInOrder()).toEqual(['Note for Alpha', 'Note for Charlie'])
  })

  it('focuses the next Remove after removing, else the previous, else the search', async () => {
    stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    await userEvent.click(
      screen.getByRole('button', { name: copy.removeName('Alpha') }),
    )
    expect(
      screen.getByRole('button', { name: copy.removeName('Bravo') }),
    ).toHaveFocus()
    await userEvent.click(
      screen.getByRole('button', { name: copy.removeName('Charlie') }),
    )
    expect(
      screen.getByRole('button', { name: copy.removeName('Bravo') }),
    ).toHaveFocus()
    await userEvent.click(
      screen.getByRole('button', { name: copy.removeName('Bravo') }),
    )
    expect(screen.getByLabelText(copy.searchLabel)).toHaveFocus()
  })

  it('saves the details and then the whole ordered set', async () => {
    const saved = {
      ...LIST,
      title: 'Renamed',
      entries: [LIST.entries[1], LIST.entries[0], LIST.entries[2]],
    }
    const calls = stubApi({
      'PATCH /api/lists/l1': () =>
        json({ ...saved, slug: 'renamed-list', is_public: false }),
      'PUT /api/lists/l1/entries': () =>
        json({ ...LIST, entries: saved.entries }),
    })
    renderPage()
    const title = await screen.findByLabelText(copy.titleLabel)
    await userEvent.clear(title)
    await userEvent.type(title, 'Renamed')
    await userEvent.click(
      screen.getByRole('button', { name: copy.moveUp('Bravo') }),
    )
    await userEvent.type(screen.getByLabelText('Note for Charlie'), ' Last ')
    expect(screen.getByText(copy.unsaved)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: copy.save }))
    expect(await screen.findByText(copy.saved)).toBeInTheDocument()
    const order = calls
      .map((call) => call.key)
      .filter((k) => /^(PUT|PATCH)/.test(k))
    expect(order).toEqual(['PUT /api/lists/l1/entries', 'PATCH /api/lists/l1'])
    const patch = calls.find((call) => call.key === 'PATCH /api/lists/l1')
    expect(patch.body).toMatchObject({
      title: 'Renamed',
      slug: 'best',
      description: 'Finished this year.',
      is_public: true,
    })
    const put = calls.find((call) => call.key === 'PUT /api/lists/l1/entries')
    expect(put.body).toEqual({
      entries: [
        { item_id: 'b' },
        { item_id: 'a', note: 'First' },
        { item_id: 'c', note: 'Last' },
      ],
    })
    // The page now shows what was saved, and nothing is unsaved.
    expect(screen.queryByText(copy.unsaved)).not.toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Renamed' }),
    ).toBeInTheDocument()
    // The header follows the PATCH response: now private, so no View link.
    expect(screen.getByLabelText(copy.slugLabel)).toHaveValue('renamed-list')
    expect(
      screen.queryByRole('link', { name: copy.view }),
    ).not.toBeInTheDocument()
  })

  it('leaves the details unsaved, and says so, when the entries are refused', async () => {
    const calls = stubApi({
      'PUT /api/lists/l1/entries': () => json({ detail: 'Unknown item' }, 422),
    })
    renderPage()
    const title = await screen.findByLabelText(copy.titleLabel)
    await userEvent.clear(title)
    await userEvent.type(title, 'Renamed')
    await userEvent.click(screen.getByRole('button', { name: copy.save }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Unknown item')
    expect(alert).toHaveClass('admin-error')
    expect(alert).toHaveTextContent(copy.detailsNotSaved)
    expect(calls.some((call) => call.key.startsWith('PATCH'))).toBe(false)
    expect(screen.getByText(copy.unsaved)).toBeInTheDocument()
  })

  it('keeps the saved entries and says the details failed when the PATCH is refused', async () => {
    stubApi({
      'PUT /api/lists/l1/entries': () => json(LIST),
      'PATCH /api/lists/l1': () => json({ detail: 'Slug already used' }, 409),
    })
    renderPage()
    await userEvent.type(await screen.findByLabelText(copy.titleLabel), '!')
    await userEvent.click(screen.getByRole('button', { name: copy.save }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(copy.entriesSavedDetailsNot)
    expect(alert).toHaveTextContent('Slug already used')
    expect(alert).not.toHaveTextContent('A refresh is already running')
    expect(screen.getByText(copy.unsaved)).toBeInTheDocument()
  })

  it('deletes after asking in the page, and returns to the index', async () => {
    const calls = stubApi({
      'DELETE /api/lists/l1': () => ({
        ok: true,
        status: 204,
        json: async () => null,
      }),
    })
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    await userEvent.click(
      screen.getByRole('button', { name: /^Delete this list/ }),
    )
    expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: /for good/ }))
    expect(await screen.findByText('The index')).toBeInTheDocument()
    expect(calls.some((call) => call.key === 'DELETE /api/lists/l1')).toBe(true)
  })

  it('keeps the list when Keep it is chosen', async () => {
    const calls = stubApi()
    renderPage()
    await screen.findByLabelText(copy.titleLabel)
    await userEvent.click(
      screen.getByRole('button', { name: /^Delete this list/ }),
    )
    await userEvent.click(screen.getByRole('button', { name: /^Keep/ }))
    expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)
    expect(screen.getByLabelText(copy.titleLabel)).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    stubApi()
    const { container } = renderPage()
    await screen.findByLabelText(copy.titleLabel)
    await waitFor(() =>
      expect(screen.getByLabelText(copy.searchLabel)).toBeEnabled(),
    )
    expect(await axeViolations(container)).toEqual([])
  })
})
