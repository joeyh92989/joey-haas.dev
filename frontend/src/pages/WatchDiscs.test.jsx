import '@testing-library/jest-dom'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import WatchDiscs from './WatchDiscs.jsx'

const disc = (id, title, over = {}) => ({
  item_id: `id-${id}`,
  slug: `slug-${id}`,
  title,
  year: 1999,
  poster_url: null,
  disc_format: 'dvd',
  services: null,
  ...over,
})

const base = {
  truncated: false,
  counts: { unwatched: 2, upgrade: 1, on_service: 1 },
  disc_count: 4,
  unlinked_count: 1,
  unlinked: [{ item_id: 'id-9', title: 'Family tapes', year: 2004 }],
  pool_empty: false,
  pool_built_at: '2026-12-14T03:00:00Z',
}

const ANSWERS = {
  unwatched: {
    ...base,
    view: 'unwatched',
    rows: [disc(1, 'Alien', { disc_format: 'bluray' }), disc(2, 'Heat')],
  },
  upgrade: { ...base, view: 'upgrade', rows: [disc(2, 'Heat')] },
  on_service: {
    ...base,
    view: 'on_service',
    rows: [disc(3, 'Mad Max', { services: ['hbo_max', 'prime'] })],
  },
}

function serve(over = {}) {
  const urls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url) => {
      urls.push(url)
      const view = new URL(url, 'http://x').searchParams.get('view')
      const body = over[view] ?? ANSWERS[view]
      if (body instanceof Response) return Promise.resolve(body)
      return Promise.resolve(new Response(JSON.stringify(body)))
    }),
  )
  return urls
}

const renderPage = () =>
  render(
    <MemoryRouter>
      <WatchDiscs />
    </MemoryRouter>,
  )

afterEach(() => vi.unstubAllGlobals())

describe('WatchDiscs', () => {
  it('shows the unwatched discs with counts on the tabs', async () => {
    serve()
    renderPage()
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Alien' })).toHaveAttribute(
      'href',
      '/admin/collection/id-1',
    )
    expect(screen.getByText('Blu-ray')).toBeInTheDocument()
    expect(
      screen.getByRole('tab', { name: /^Unwatched\s+2$/ }),
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.getByRole('tab', { name: /^Worth upgrading\s+1$/ }),
    ).toBeVisible()
    expect(screen.getByText(/4/, { selector: 'b' })).toBeInTheDocument()
    expect(
      screen.getByText('Streaming availability from JustWatch'),
    ).toBeInTheDocument()
    expect(screen.getByText(/uses the TMDB API/)).toBeInTheDocument()
  })

  it('reads a view once, when its tab first opens, by keyboard', async () => {
    const urls = serve()
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('link', { name: 'Alien' })
    await user.keyboard('{Tab}{ArrowRight}{Enter}')
    expect(await screen.findByText(/A Blu-ray or 4K copy/)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /Unwatched/ }))
    await screen.findByRole('link', { name: 'Alien' })
    expect(urls).toEqual([
      '/api/watching/discs?view=unwatched',
      '/api/watching/discs?view=upgrade',
    ])
  })

  it('shows services and the skipped discs on the service tab', async () => {
    serve()
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('link', { name: 'Alien' })
    await user.click(screen.getByRole('tab', { name: /Also on a service/ }))
    expect(await screen.findByText('HBO Max')).toBeInTheDocument()
    expect(screen.getByText('Prime')).toBeInTheDocument()
    expect(screen.getByText(/pool last built Dec 1[34]/i)).toBeInTheDocument()
    expect(screen.getByText('1 disc is skipped: no TMDB link')).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Family tapes', hidden: true }),
    ).toHaveAttribute('href', '/admin/collection/id-9')
  })

  it('says the pool is empty and hides the service count', async () => {
    serve({
      on_service: { ...ANSWERS.on_service, rows: [], pool_empty: true },
      unwatched: { ...ANSWERS.unwatched, pool_empty: true },
    })
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('link', { name: 'Alien' })
    expect(screen.getByRole('tab', { name: 'Also on a service' })).toBeVisible()
    await user.click(screen.getByRole('tab', { name: /Also on a service/ }))
    expect(
      await screen.findByText('The streaming pool is empty.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Jobs' })).toHaveAttribute(
      'href',
      '/admin/jobs',
    )
  })

  it('counts the skipped discs from unlinked_count, not the list', async () => {
    serve({ on_service: { ...ANSWERS.on_service, unlinked_count: 3 } })
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('link', { name: 'Alien' })
    await user.click(screen.getByRole('tab', { name: /Also on a service/ }))
    expect(
      await screen.findByText('3 discs are skipped: no TMDB link'),
    ).toBeVisible()
  })

  it('says how many discs the cut-off list shows of the total', async () => {
    serve({ unwatched: { ...ANSWERS.unwatched, truncated: true } })
    renderPage()
    expect(
      await screen.findByText('Showing the first 2 of 2 discs.'),
    ).toBeInTheDocument()
  })

  it('shows a year of 0 and passes the abort signal', async () => {
    serve({
      unwatched: {
        ...ANSWERS.unwatched,
        rows: [disc(1, 'Alien', { year: 0 })],
      },
    })
    renderPage()
    await screen.findByRole('link', { name: 'Alien' })
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(fetch.mock.calls[0][1]).toHaveProperty('signal')
  })

  it('says a view is empty', async () => {
    serve({ unwatched: { ...ANSWERS.unwatched, rows: [] } })
    renderPage()
    expect(await screen.findByText('No unwatched discs.')).toBeInTheDocument()
  })

  it('shows a failed load with Try again, then the discs', async () => {
    let calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          ++calls === 1
            ? new Response('{}', { status: 500 })
            : new Response(JSON.stringify(ANSWERS.unwatched)),
        ),
      ),
    )
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the discs.',
    )
    await user.click(screen.getByRole('button', { name: /try again/i }))
    expect(
      await screen.findByRole('link', { name: 'Alien' }),
    ).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    serve()
    const { container } = renderPage()
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Alien' })).toBeVisible(),
    )
    expect(await axeViolations(container)).toEqual([])
  })
})
