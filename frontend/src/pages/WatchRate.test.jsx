import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import WatchRate from './WatchRate.jsx'

const HEAT = {
  media_type: 'movie',
  tmdb_id: 949,
  title: 'Heat',
  year: 1995,
  poster_url: null,
  source: 'disc',
  services: [],
  disc_format: 'bluray',
  item_id: 'i1',
}
const ANDOR = {
  media_type: 'tv',
  tmdb_id: 83867,
  title: 'Andor',
  year: 2022,
  poster_url: null,
  source: 'pool',
  services: ['disney_plus'],
}
const THING = { ...HEAT, tmdb_id: 1091, title: 'The Thing', year: 1982 }

const json = (body, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

/** A fake API: `list` answers the GET, `post` the rating POST. */
function api({ list, post } = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url, options = {}) => {
      const method = options.method ?? 'GET'
      calls.push({
        method,
        url,
        body: options.body && JSON.parse(options.body),
      })
      if (method === 'GET')
        return json(
          list ?? { cards: [HEAT, ANDOR], has_more: false, pool_empty: false },
        )
      return post ? post(JSON.parse(options.body)) : json({ rating: 1 })
    }),
  )
  return calls
}

function renderPage() {
  return render(
    <MemoryRouter>
      <WatchRate />
    </MemoryRouter>,
  )
}

const scale = (name) =>
  screen.getByRole('group', { name: `Rate ${name}, 1 to 10` })

afterEach(() => vi.unstubAllGlobals())

describe('WatchRate', () => {
  it('lists each title with a 1 to 10 scale and a Not seen button', async () => {
    api()
    renderPage()
    expect(await screen.findByText('Heat')).toBeInTheDocument()
    expect(within(scale('Heat')).getAllByRole('button')).toHaveLength(10)
    expect(screen.getByText('My disc')).toBeInTheDocument()
    expect(screen.getByText('Blu-ray')).toBeInTheDocument()
    expect(screen.getByText('On Disney+')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Not seen: Andor' }),
    ).toBeInTheDocument()
    expect(screen.getByText('rated')).toHaveTextContent('0 rated')
  })

  it('rates with one press, announces it and counts it', async () => {
    const calls = api()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Heat')
    await user.click(within(scale('Heat')).getByRole('button', { name: '7' }))
    expect(await screen.findByText('Rated Heat 7.')).toBeInTheDocument()
    const post = calls.find((c) => c.method === 'POST')
    expect(post.body).toMatchObject({
      media_type: 'movie',
      tmdb_id: 949,
      rating: 7,
    })
    const row = screen.getByText('Heat').closest('li')
    expect(within(row).getByText('7')).toBeInTheDocument()
    expect(within(row).getByText('Seen before')).toBeInTheDocument()
    expect(screen.getByText('rated')).toHaveTextContent('1 rated')
  })

  it('rates a show with a number key, 0 for ten, and moves on to the next card', async () => {
    const calls = api()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Andor')
    within(scale('Andor')).getByRole('button', { name: '1' }).focus()
    await user.keyboard('0')
    await screen.findByText('Rated Andor 10.')
    expect(calls.find((c) => c.method === 'POST').body).toMatchObject({
      media_type: 'tv',
      rating: 10,
    })
    await waitFor(() =>
      expect(
        within(scale('Heat')).getByRole('button', { name: '1' }),
      ).toHaveFocus(),
    )
  })

  it('moves along the scale with the arrow keys', async () => {
    api()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Heat')
    const one = within(scale('Heat')).getByRole('button', { name: '1' })
    one.focus()
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(
      within(scale('Heat')).getByRole('button', { name: '3' }),
    ).toHaveFocus()
    await user.keyboard('{End}')
    expect(
      within(scale('Heat')).getByRole('button', { name: '10' }),
    ).toHaveFocus()
  })

  it('undoes the last rating from the status line', async () => {
    const calls = api()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Heat')
    await user.click(within(scale('Heat')).getByRole('button', { name: '8' }))
    await screen.findByText('Rated Heat 8.')
    await user.click(
      within(screen.getAllByRole('status')[0]).getByRole('button', {
        name: 'Undo',
      }),
    )
    expect(await screen.findByText('Rating removed from Heat.')).toBeVisible()
    expect(
      calls.filter((c) => c.method === 'POST').at(-1).body.rating,
    ).toBeNull()
    expect(scale('Heat')).toBeInTheDocument()
  })

  it('shows a save error on the row and retries', async () => {
    let fail = true
    api({
      post: () =>
        fail
          ? json({ detail: 'A rating is from 1 to 10.' }, 422)
          : json({ rating: 5 }),
    })
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Heat')
    await user.click(within(scale('Heat')).getByRole('button', { name: '5' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save 5 for Heat.',
    )
    fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Rated Heat 5.')).toBeInTheDocument()
  })

  it('hides a skipped title for the visit, and Undo brings it back', async () => {
    const calls = api()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Andor')
    await user.click(screen.getByRole('button', { name: 'Not seen: Andor' }))
    expect(screen.queryByText('Andor')).not.toBeInTheDocument()
    expect(screen.getByText('Andor skipped for this visit.')).toBeVisible()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await user.click(
      within(screen.getAllByRole('status')[0]).getByRole('button', {
        name: 'Undo',
      }),
    )
    expect(await screen.findByText('Andor')).toBeInTheDocument()
  })

  it('asks the API for the chosen kind', async () => {
    const calls = api()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Heat')
    await user.click(screen.getByRole('button', { name: 'Shows' }))
    await waitFor(() =>
      expect(calls.at(-1).url).toBe('/api/watching/rate?kind=tv&page=0'),
    )
  })

  it('loads more from the page the unrated titles reach, without repeats', async () => {
    const calls = []
    let page = 0
    vi.stubGlobal(
      'fetch',
      vi.fn((url, options = {}) => {
        calls.push({ method: options.method ?? 'GET', url })
        if (options.method === 'POST') return json({ rating: 3 })
        page += 1
        return json(
          page === 1
            ? { cards: [HEAT], has_more: true, pool_empty: false }
            : { cards: [HEAT, THING], has_more: false, pool_empty: false },
        )
      }),
    )
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Heat')
    await user.click(screen.getByRole('button', { name: 'More titles' }))
    expect(await screen.findByText('The Thing')).toBeInTheDocument()
    expect(screen.getAllByText('Heat')).toHaveLength(1)
    expect(calls.at(-1).url).toBe('/api/watching/rate?kind=all&page=0')
    expect(screen.getByText('No more titles in the list.')).toBeInTheDocument()
  })

  it('counts saved and changing cards as rated when it asks for more', async () => {
    const many = Array.from({ length: 25 }, (_, n) => ({
      ...ANDOR,
      tmdb_id: 1000 + n,
      title: `Show ${n}`,
    }))
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url, options = {}) => {
        calls.push({ method: options.method ?? 'GET', url })
        if (options.method === 'POST') return json({ rating: 3 })
        return json({ cards: many, has_more: true, pool_empty: false })
      }),
    )
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Show 0')
    for (const name of ['Show 0', 'Show 1']) {
      await user.click(within(scale(name)).getByRole('button', { name: '3' }))
      await screen.findByText(`Rated ${name} 3.`)
    }
    await user.click(
      screen.getByRole('button', { name: 'Change rating for Show 0' }),
    )
    // A row being changed hides Not seen.
    expect(
      screen.queryByRole('button', { name: 'Not seen: Show 0' }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More titles' }))
    await waitFor(() =>
      expect(calls.at(-1).url).toBe('/api/watching/rate?kind=all&page=0'),
    )
  })

  it('hides Undo when the answer says the rating cannot be undone', async () => {
    api({ post: () => json({ rating: 8, undoable: false }) })
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Heat')
    await user.click(within(scale('Heat')).getByRole('button', { name: '8' }))
    await screen.findByText('Rated Heat 8.')
    expect(
      screen.queryByRole('button', { name: 'Undo' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Undo rating for Heat' }),
    ).not.toBeInTheDocument()
  })

  it('notes an empty pool above the discs that are listed', async () => {
    api({ list: { cards: [HEAT], has_more: false, pool_empty: true } })
    renderPage()
    expect(await screen.findByText('Heat')).toBeInTheDocument()
    expect(
      screen.getByText(
        /The streaming pool is empty\. The weekly build has not run yet/,
      ),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Jobs' })).toHaveAttribute(
      'href',
      '/admin/jobs',
    )
  })

  it('says the nightly job has not run when the pool is empty', async () => {
    api({ list: { cards: [], has_more: false, pool_empty: true } })
    renderPage()
    expect(await screen.findByText('Nothing to rate yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Jobs' })).toHaveAttribute(
      'href',
      '/admin/jobs',
    )
  })

  it('offers Try again when the list fails to load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json({ detail: 'no' }, 500)),
    )
    renderPage()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  it('credits TMDB and has no axe violations', async () => {
    api()
    const { container } = renderPage()
    await screen.findByText('Heat')
    expect(
      screen.getByRole('link', { name: /This product uses the TMDB API/ }),
    ).toBeVisible()
    expect(await axeViolations(container)).toEqual([])
  })
})
