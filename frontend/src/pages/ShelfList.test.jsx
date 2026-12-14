import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import { spine } from '../content/spine.js'
import ShelfList from './ShelfList.jsx'

vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: vi.fn(),
}))

const copy = spine.lists

const entry = (position, title, fields = {}, note = null) => ({
  position,
  entry_note: note,
  item: {
    id: `id-${position}`,
    slug: `game-${position}`,
    type: 'game',
    title,
    year: 1998,
    creator: 'DMA Design',
    cover_url: null,
    status: 'finished',
    rating: 8,
    take: null,
    ...fields,
  },
})

const LIST = {
  slug: 'best',
  title: 'Best of 2026',
  description: 'What I finished this year.',
  entries: [
    entry(1, 'Body Harvest', {}, 'The reason this list exists.'),
    entry(2, 'BattleTanx', { creator: null }),
    entry(3, 'Conker', { take: 'Still funny.' }),
    entry(4, 'Both', { take: 'Not shown.' }, 'Note wins.'),
  ],
}

const INDEX = [
  {
    slug: 'best',
    title: 'Best of 2026',
    description: null,
    count: 4,
    covers: [],
  },
  {
    slug: 'other',
    title: 'Comfort replays',
    description: 'Cosy.',
    count: 5,
    covers: [],
  },
]

function stubApi(status, body) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: status < 300,
      status,
      json: async () => body,
    })),
  )
}

function renderPage(path = '/shelf/lists/best') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="shelf/lists/:slug" element={<ShelfList />} />
        <Route path="*" element={<p>nowhere</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() =>
  vi.mocked(useSnapshotThenLive).mockReturnValue({
    data: INDEX,
    live: true,
    failed: false,
    retry: () => {},
  }),
)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(useSnapshotThenLive).mockReset()
})

describe('ShelfList', () => {
  it('shows the title, description and the breadcrumb', async () => {
    stubApi(200, LIST)
    renderPage()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Best of 2026' }),
    ).toBeInTheDocument()
    expect(screen.getByText('What I finished this year.')).toBeInTheDocument()
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(
      within(trail)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['My Shelf', 'Lists', 'Best of 2026'])
    expect(within(trail).getByRole('link', { name: 'Lists' })).toHaveAttribute(
      'href',
      '/shelf/lists',
    )
    // The title is set in an effect: it can land after the content does.
    await waitFor(() => expect(document.title).toBe('Best of 2026 · My Shelf'))
    expect(screen.getByText('4 games, in order')).toBeInTheDocument()
  })

  it('ranks the games 1..N with year, studio and the right words', async () => {
    stubApi(200, LIST)
    const { container } = renderPage()
    await screen.findByText('Body Harvest')
    const rows = container.querySelectorAll('.ranked-row')
    expect(rows).toHaveLength(4)
    expect(rows[0]).toHaveTextContent('1')
    expect(rows[0]).toHaveTextContent('1998 · DMA Design')
    expect(rows[0]).toHaveTextContent('Finished')
    expect(rows[0]).toHaveTextContent('8')
    expect(rows[1]).toHaveTextContent('1998')
    expect(rows[1]).not.toHaveTextContent('DMA Design')
  })

  it('links each title to its game with from=list:<slug>', async () => {
    stubApi(200, LIST)
    renderPage()
    const link = await screen.findByRole('link', { name: 'Body Harvest' })
    expect(link).toHaveAttribute('href', '/shelf/game-1/?from=list%3Abest')
  })

  it('shows the note, else the take as a quote, else nothing', async () => {
    stubApi(200, LIST)
    const { container } = renderPage()
    await screen.findByText('Body Harvest')
    const rows = container.querySelectorAll('.ranked-row')
    expect(rows[0]).toHaveTextContent('The reason this list exists.')
    expect(rows[0].querySelector('blockquote')).toBeNull()
    expect(rows[1].querySelector('p:nth-of-type(2)')).toBeNull()
    const quote = rows[2].querySelector('blockquote')
    expect(quote).toHaveTextContent(copy.take)
    expect(quote).toHaveTextContent('Still funny.')
    expect(rows[3]).toHaveTextContent('Note wins.')
    expect(rows[3]).not.toHaveTextContent('Not shown.')
  })

  it('lists the other lists, not this one', async () => {
    stubApi(200, LIST)
    renderPage()
    const others = await screen.findByRole('region', { name: copy.others })
    expect(
      within(others).getByRole('link', { name: 'Comfort replays' }),
    ).toBeInTheDocument()
    expect(
      within(others).queryByRole('link', { name: 'Best of 2026' }),
    ).not.toBeInTheDocument()
  })

  it('paints the title from the snapshot while the list is read', () => {
    stubApi(200, LIST)
    renderPage()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Best of 2026' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Body Harvest')).not.toBeInTheDocument()
  })

  it('is the 404 page for an unknown or private list', async () => {
    stubApi(404, { detail: 'List not found' })
    renderPage('/shelf/lists/nope')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Not found' }),
    ).toBeInTheDocument()
  })

  it('says so for a list with no games, and for a failed read', async () => {
    stubApi(200, { ...LIST, entries: [] })
    const { unmount } = renderPage()
    expect(await screen.findByText(copy.listEmpty)).toBeInTheDocument()
    unmount()
    stubApi(500, {})
    renderPage()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    stubApi(200, LIST)
    const { container } = renderPage()
    await screen.findByText('Body Harvest')
    expect(await axeViolations(container)).toEqual([])
  })
})
