import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { LOAD_ERROR } from '../content/status.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import WatchedQueue from './WatchedQueue.jsx'

vi.mock('../lib/useLiveRead.js', () => ({ useLiveRead: vi.fn() }))

// Entries as the API sends them, with fields it must never send: the page
// shows none of the extras even if a bad answer carried them.
const ENTRIES = [
  {
    title: 'Slow Horses',
    year: 2022,
    poster_url: 'https://img.example/sh.jpg',
    media_type: 'show',
    state: 'up_next',
    services: ['Secret Stream'],
    reason: 'Secret reason',
    score: 0.93,
    tmdb_id: 424242,
    note: 'Secret note',
  },
  {
    title: 'Paper Moon',
    year: 1973,
    poster_url: null,
    media_type: 'film',
    state: 'paused',
  },
  {
    title: 'Detectorists',
    year: 2014,
    poster_url: null,
    media_type: 'show',
    state: 'watched',
  },
]

const read = (data, extra = {}) =>
  vi.mocked(useLiveRead).mockReturnValue({
    data,
    live: true,
    failed: false,
    retry: () => {},
    ...extra,
  })

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/shelf/queue']}>
      <WatchedQueue />
    </MemoryRouter>,
  )

afterEach(() => vi.mocked(useLiveRead).mockReset())

describe('WatchedQueue', () => {
  it('reads /api/public/queue, sets the title, has one h1 and the lede', () => {
    read({ entries: ENTRIES })
    renderPage()
    expect(useLiveRead).toHaveBeenCalledWith('/api/public/queue')
    expect(document.title).toBe('This week · My Shelf')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole('heading', { level: 1, name: 'This week' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/three at most/)).toBeInTheDocument()
  })

  it('shows title, year, Film or Show and the state, in queue order', () => {
    read({ entries: ENTRIES })
    renderPage()
    const items = screen.getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      'Slow Horses2022ShowUp next',
      'PPaper Moon1973FilmPaused',
      'DDetectorists2014ShowWatched this week',
    ])
    expect(within(items[2]).getByText('Watched this week')).toHaveAttribute(
      'data-state',
      'watched',
    )
  })

  it('draws a poster image, or the title’s first letter', () => {
    read({ entries: ENTRIES })
    const { container } = renderPage()
    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      'https://img.example/sh.jpg',
    )
    expect(container.querySelectorAll('img')).toHaveLength(1)
  })

  it('renders none of the fields the page does not show', () => {
    read({ entries: ENTRIES })
    const { container } = renderPage()
    for (const hidden of [
      'Secret Stream',
      'Secret reason',
      'Secret note',
      '0.93',
      '424242',
    ]) {
      expect(container).not.toHaveTextContent(hidden)
    }
  })

  it('does not make titles headings or links', () => {
    read({ entries: ENTRIES })
    renderPage()
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0)
    expect(screen.queryByRole('link', { name: /Slow Horses/ })).toBeNull()
  })

  it('credits TMDB and JustWatch once, with entries', () => {
    read({ entries: ENTRIES })
    renderPage()
    expect(screen.getAllByRole('link', { name: /TMDB/ })).toHaveLength(1)
    expect(
      screen.getAllByText('Streaming availability from JustWatch.'),
    ).toHaveLength(1)
  })

  it('says so when nothing is queued, with no credit', () => {
    read({ entries: [] })
    renderPage()
    expect(
      screen.getByText(
        'Nothing queued yet. The queue builds on Monday nights.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /TMDB/ })).toBeNull()
    expect(screen.queryByText(/JustWatch/)).toBeNull()
  })

  it('shows the waking line while loading, with no credit', () => {
    read(null, { live: false })
    renderPage()
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByRole('link', { name: /TMDB/ })).toBeNull()
    expect(screen.queryByText(/JustWatch/)).toBeNull()
  })

  it('shows the shared error and Try again on a failed read', async () => {
    const retry = vi.fn()
    read(null, { failed: true, live: false, retry })
    renderPage()
    expect(screen.getByRole('alert')).toHaveTextContent(LOAD_ERROR)
    expect(screen.queryByText(/JustWatch/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('treats an answer with no entries list as a failed read', () => {
    read({ nope: true })
    renderPage()
    expect(screen.getByRole('alert')).toHaveTextContent(LOAD_ERROR)
  })

  it('has no accessibility violations', async () => {
    read({ entries: ENTRIES })
    const { container } = renderPage()
    expect(await axeViolations(container)).toEqual([])
  })
})
