import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { LOAD_ERROR } from '../content/status.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import Watched from './Watched.jsx'

vi.mock('../lib/useLiveRead.js', () => ({ useLiveRead: vi.fn() }))

// Rows as the API sends them, plus fields it must never send: the page shows
// none of the extras even if a bad answer carried them.
const ENTRIES = [
  {
    title: 'Die Hard',
    year: 1988,
    poster_url: 'https://img.example/dh.jpg',
    rating: 9,
    watched_on: '2026-12-12',
    where_watched: 'Prime Video',
    note: 'Best at Christmas',
  },
  {
    title: 'Frankenstein',
    year: 2025,
    poster_url: null,
    rating: 7,
    watched_on: '2026-12-06',
  },
  {
    title: 'The Holdovers',
    year: 2023,
    poster_url: null,
    rating: null,
    watched_on: '2026-11-28',
  },
  {
    title: 'Knives Out',
    year: 2019,
    poster_url: null,
    rating: 8,
    watched_on: '2025-12-27',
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
    <MemoryRouter initialEntries={['/shelf/watched']}>
      <Watched />
    </MemoryRouter>,
  )

afterEach(() => vi.mocked(useLiveRead).mockReset())

describe('Watched', () => {
  it('reads /api/public/watched and sets the title', () => {
    read({ entries: ENTRIES })
    renderPage()
    expect(useLiveRead).toHaveBeenCalledWith('/api/public/watched')
    expect(document.title).toBe('Watched · My Shelf')
    expect(
      screen.getByRole('heading', { level: 1, name: 'Watched' }),
    ).toBeInTheDocument()
  })

  it('groups under year and month headings, newest first', () => {
    read({ entries: ENTRIES })
    renderPage()
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent)
        .filter((t) => /^\d{4}/.test(t ?? '')),
    ).toEqual(['20263 films', '20251 film'])
    const months = screen.getAllByRole('heading', { level: 3 })
    expect(months.map((h) => h.textContent)).toEqual([
      'December 20262 films',
      'November 20261 film',
      'December 20251 film',
    ])
  })

  it('writes a row as day, title with year, and the rating mark', () => {
    read({ entries: ENTRIES })
    renderPage()
    const row = screen.getByText('Die Hard').closest('li')
    const time = row.querySelector('time')
    expect(time).toHaveAttribute('datetime', '2026-12-12')
    expect(time).toHaveTextContent('Sat 12 December')
    expect(within(row).getByText('1988')).toBeInTheDocument()
    expect(within(row).getByRole('img', { name: '9 out of 10' })).toBeVisible()
    expect(within(row).queryByRole('link')).toBeNull()
  })

  it('shows no rating for an unrated film', () => {
    read({ entries: ENTRIES })
    renderPage()
    const row = screen.getByText('The Holdovers').closest('li')
    expect(within(row).queryByRole('img')).toBeNull()
  })

  it('renders only title, year, date and rating', () => {
    read({ entries: ENTRIES })
    const { container } = renderPage()
    const text = container.textContent
    expect(text).not.toContain('Prime Video')
    expect(text).not.toContain('Best at Christmas')
    expect(container.querySelector('img')).toBeNull()
    expect(container.innerHTML).not.toContain('img.example')
  })

  it('puts the Jump to index with counts before the list', () => {
    read({ entries: ENTRIES })
    renderPage()
    const nav = screen.getByRole('navigation', { name: 'Jump to' })
    const years = within(nav).getAllByRole('link', { name: /^20\d\d/ })
    expect(years.map((a) => a.getAttribute('href'))).toEqual(
      expect.arrayContaining(['#watched-2026', '#watched-2025']),
    )
    expect(
      within(nav).getByRole('link', { name: /^November, 1 film|^November/ }),
    ).toHaveAttribute('href', '#watched-2026-11')
    const list = screen.getByRole('heading', { level: 2, name: /^2026/ })
    // The index precedes the diary in the DOM.
    expect(
      nav.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('says how many films since when', () => {
    read({ entries: ENTRIES })
    renderPage()
    expect(screen.getByText('4 films since December 2025')).toBeInTheDocument()
  })

  it('credits TMDB once, at the end, when films are shown', () => {
    read({ entries: ENTRIES })
    const { container } = renderPage()
    const credits = screen.getAllByRole('link', { name: /TMDB/ })
    expect(credits).toHaveLength(1)
    expect(container.lastElementChild.contains(credits[0])).toBe(true)
    // After the last row.
    const last = screen.getByText('Knives Out')
    expect(
      last.compareDocumentPosition(credits[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('says Loading… while the read is in flight, with no credit', () => {
    read(null, { live: false })
    renderPage()
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(screen.queryByRole('link', { name: /TMDB/ })).toBeNull()
  })

  it('shows the shared failure words and Try again, with no credit', async () => {
    const retry = vi.fn()
    read(null, { live: false, failed: true, retry })
    renderPage()
    expect(screen.getByRole('alert')).toHaveTextContent(LOAD_ERROR)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalled()
    expect(screen.queryByRole('link', { name: /TMDB/ })).toBeNull()
  })

  it('keeps the films on screen with a quiet line when a refresh fails', () => {
    read({ entries: ENTRIES }, { failed: true })
    renderPage()
    expect(screen.getByText('Die Hard')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says No films logged yet. with no action and no credit', () => {
    read({ entries: [] })
    renderPage()
    expect(screen.getByText('No films logged yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Jump to' })).toBeNull()
    expect(screen.queryByRole('link', { name: /TMDB/ })).toBeNull()
  })

  it('treats an answer without entries as a failed read, not an empty diary', () => {
    read({ nope: true })
    renderPage()
    expect(screen.queryByText('No films logged yet.')).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent(LOAD_ERROR)
  })

  it('has no serious accessibility violations', async () => {
    read({ entries: ENTRIES })
    const { container } = renderPage()
    expect(await axeViolations(container)).toEqual([])
  })
})
