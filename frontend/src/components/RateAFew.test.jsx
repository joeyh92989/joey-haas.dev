import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RateAFew from './RateAFew.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'
import { watchRecsInvalidation } from '../testing/watchRecsInvalidation.js'

function game(id, fields = {}) {
  return {
    id,
    type: 'game',
    title: `Game ${id}`,
    status: 'finished',
    rating: null,
    platform: 'Nintendo Switch',
    ...fields,
  }
}

function stars(title) {
  return screen.getByRole('group', { name: `Rating for ${title}` })
}

function row(title) {
  return screen
    .getByRole('rowheader', { name: new RegExp(title) })
    .closest('tr')
}

function stubSaves() {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('RateAFew', () => {
  it('lays out unrated finished games as table rows, six at most', () => {
    const items = [
      ...Array.from({ length: 8 }, (_, index) => game(`g${index}`)),
      game('rated', { rating: 7 }),
      game('backlog', { status: 'backlog' }),
      game('film', { type: 'film' }),
    ]
    renderWithAdminClient(<RateAFew items={items} />)
    expect(
      screen.getAllByRole('columnheader').map((cell) => cell.textContent),
    ).toEqual(['Game', 'Rating', 'Saved'])
    expect(screen.getAllByRole('rowheader')).toHaveLength(6)
    expect(row('Game g0')).toHaveTextContent('Game g0 · Nintendo Switch')
    expect(within(row('Game g0')).getByText('—')).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: /Game rated/ })).toBeNull()
    expect(screen.queryByRole('rowheader', { name: /Game backlog/ })).toBeNull()
    expect(screen.queryByRole('rowheader', { name: /Game film/ })).toBeNull()
  })

  it('keeps a rated game in its row with the score it saved', async () => {
    const fetchMock = stubSaves()
    const onRated = vi.fn()
    renderWithAdminClient(
      <RateAFew items={[game('a'), game('b')]} onRated={onRated} />,
    )
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/api\/items\/a$/)
    expect(options.method).toBe('PATCH')
    expect(JSON.parse(options.body)).toEqual({ rating: 8 })
    expect(
      await within(row('Game a')).findByText('8/10 saved'),
    ).toBeInTheDocument()
    expect(
      within(stars('Game a')).getByRole('radio', { name: 'Clear rating' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(within(row('Game b')).getByText('—')).toBeInTheDocument()
    expect(onRated).toHaveBeenCalledTimes(1)
  })

  it('shows the API’s 409 detail after the title, not the refresh wording', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({ detail: 'Already on your shelf' }),
      }),
    )
    renderWithAdminClient(<RateAFew items={[game('a')]} />)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    expect(
      await screen.findByText('Game a: Already on your shelf'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/refresh is already running/)).toBeNull()
  })

  it('shows the fallback when a 409 body has no string detail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({ detail: [{ msg: 'x' }] }),
      }),
    )
    renderWithAdminClient(<RateAFew items={[game('a')]} />)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    expect(
      await screen.findByText('Game a: Couldn’t save that rating.'),
    ).toBeInTheDocument()
  })

  it('keeps a rated row when the page reads the items again', async () => {
    stubSaves()
    const { rerender } = renderWithAdminClient(
      <RateAFew items={[game('a'), game('b')]} />,
    )
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    await within(row('Game a')).findByText('8/10 saved')
    // A generate re-reads the items: game a now arrives rated.
    rerender(<RateAFew items={[game('a', { rating: 8 }), game('b')]} />)
    expect(within(row('Game a')).getByText('8/10 saved')).toBeInTheDocument()
  })

  it('re-rates and clears a mis-tap', async () => {
    const fetchMock = stubSaves()
    renderWithAdminClient(<RateAFew items={[game('a')]} />)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 3 out of 10' }),
    )
    await within(row('Game a')).findByText('3/10 saved')
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 9 out of 10' }),
    )
    await within(row('Game a')).findByText('9/10 saved')
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Clear rating' }),
    )
    await within(row('Game a')).findByText('—')
    expect(
      fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body)),
    ).toEqual([{ rating: 3 }, { rating: 9 }, { rating: null }])
  })

  it('offers the next few once every game shown is rated', async () => {
    stubSaves()
    const items = Array.from({ length: 7 }, (_, index) => game(`g${index}`))
    renderWithAdminClient(<RateAFew items={items} />)
    expect(screen.queryByRole('button', { name: 'Next few' })).toBeNull()
    for (let index = 0; index < 6; index += 1) {
      await userEvent.click(
        within(stars(`Game g${index}`)).getByRole('radio', {
          name: 'Rate 7 out of 10',
        }),
      )
      await within(row(`Game g${index}`)).findByText('7/10 saved')
    }
    await userEvent.click(screen.getByRole('button', { name: 'Next few' }))
    expect(
      screen.getAllByRole('rowheader').map((cell) => cell.textContent),
    ).toEqual(['Game g6 · Nintendo Switch'])
    // The button that had focus is gone: focus moves to the new row's stars.
    await waitFor(() =>
      expect(
        within(stars('Game g6')).getByRole('radio', {
          name: 'Rate 1 out of 10',
        }),
      ).toHaveFocus(),
    )
  })

  it('offers no next few once every game is rated', async () => {
    stubSaves()
    renderWithAdminClient(<RateAFew items={[game('a'), game('b')]} />)
    for (const id of ['a', 'b']) {
      await userEvent.click(
        within(stars(`Game ${id}`)).getByRole('radio', {
          name: 'Rate 6 out of 10',
        }),
      )
      await within(row(`Game ${id}`)).findByText('6/10 saved')
    }
    expect(screen.queryByRole('button', { name: 'Next few' })).toBeNull()
  })

  it('saves a second game while the first is still saving', async () => {
    let finish
    const fetchMock = vi.fn((url) =>
      String(url).endsWith('/a')
        ? new Promise((resolve) => {
            finish = () => resolve({ ok: true, status: 200 })
          })
        : Promise.resolve({ ok: true, status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderWithAdminClient(<RateAFew items={[game('a'), game('b')]} />)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 7 out of 10' }),
    )
    await userEvent.click(
      within(stars('Game b')).getByRole('radio', { name: 'Rate 5 out of 10' }),
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await within(row('Game b')).findByText('5/10 saved')
    finish()
    await waitFor(() =>
      expect(within(row('Game a')).getByText('7/10 saved')).toBeInTheDocument(),
    )
  })

  it('shows no score and says why when the save fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Database unavailable' }),
      }),
    )
    renderWithAdminClient(<RateAFew items={[game('a')]} />)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 6 out of 10' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Game a: Database unavailable',
    )
    expect(within(row('Game a')).getByText('—')).toBeInTheDocument()
  })

  it('hides on Not now and stays hidden', async () => {
    const { unmount } = renderWithAdminClient(<RateAFew items={[game('a')]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('heading', { name: 'Rate a few' })).toBeNull()
    unmount()
    renderWithAdminClient(<RateAFew items={[game('a')]} />)
    expect(screen.queryByRole('heading', { name: 'Rate a few' })).toBeNull()
  })

  it('renders nothing when every finished game is rated', () => {
    const { container } = renderWithAdminClient(
      <RateAFew items={[game('a', { rating: 9 })]} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('RateAFew keeps the shared items read fresh (#1082)', () => {
  it('a saved rating invalidates', async () => {
    stubSaves()
    const { client } = renderWithAdminClient(<RateAFew items={[game('a')]} />)
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a saved rating invalidates the recommendation reads too', async () => {
    stubSaves()
    const { client } = renderWithAdminClient(<RateAFew items={[game('a')]} />)
    const watch = watchRecsInvalidation(client)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a lost rating reply still invalidates', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const { client } = renderWithAdminClient(<RateAFew items={[game('a')]} />)
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    await screen.findByRole('alert')
    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a refused rating does not invalidate', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }),
    )
    const { client } = renderWithAdminClient(<RateAFew items={[game('a')]} />)
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    await screen.findByRole('alert')
    expect(watch.times()).toBe(0)
  })

  it('a rating that lands after the table is gone still invalidates', async () => {
    let answer
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await new Promise((resolve) => {
          answer = resolve
        })
        return { ok: true, status: 200 }
      }),
    )
    const { client, unmount } = renderWithAdminClient(
      <RateAFew items={[game('a')]} />,
    )
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      within(stars('Game a')).getByRole('radio', { name: 'Rate 8 out of 10' }),
    )
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    unmount()
    answer()
    await waitFor(() => expect(watch.times()).toBe(1))
  })
})
