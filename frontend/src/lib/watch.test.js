import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildLogBody,
  cardKey,
  deleteWatch,
  entryWhen,
  fetchLog,
  fetchRateList,
  logWatch,
  rateTitle,
  saveBlocker,
  searchFilms,
  whereLabel,
} from './watch.js'

const FILM = {
  tmdb_id: 693134,
  title: 'Dune: Part Two',
  year: 2024,
  poster_url: null,
}

function reply(body, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }))
}

afterEach(() => vi.unstubAllGlobals())

describe('saveBlocker', () => {
  it('lets a watched film with a date save', () => {
    expect(saveBlocker({ mode: 'watched', date: '2026-12-12' })).toBeNull()
  })
  it('asks for the date of a watched film', () => {
    expect(saveBlocker({ mode: 'watched', date: '' })).toBe('Pick a date.')
  })
  it('asks for the minutes of a stopped film', () => {
    expect(saveBlocker({ mode: 'stopped', minutes: '' })).toBe(
      'Enter the minutes in.',
    )
    expect(saveBlocker({ mode: 'stopped', minutes: '0' })).toBe(
      'Enter the minutes in.',
    )
    expect(saveBlocker({ mode: 'stopped', minutes: '47' })).toBeNull()
  })
  it('asks for a rating of a film seen before', () => {
    expect(saveBlocker({ mode: 'seen_before', rating: null })).toBe(
      'Pick a rating.',
    )
    expect(saveBlocker({ mode: 'seen_before', rating: 8 })).toBeNull()
  })
})

describe('buildLogBody', () => {
  const base = { where: 'prime', rating: null, note: '  ' }
  it('sends a watched film with its date, place and trimmed note', () => {
    expect(
      buildLogBody(FILM, {
        ...base,
        mode: 'watched',
        date: '2026-12-12',
        rating: 7,
        note: ' Tighter. ',
      }),
    ).toEqual({
      ...FILM,
      mode: 'watched',
      watched_on: '2026-12-12',
      where: 'prime',
      rating: 7,
      note: 'Tighter.',
    })
  })
  it('sends a stopped film with minutes and no date', () => {
    const body = buildLogBody(FILM, {
      ...base,
      mode: 'stopped',
      date: '2026-12-12',
      minutes: '47',
    })
    expect(body).toMatchObject({ mode: 'stopped', minutes_in: 47 })
    expect(body).not.toHaveProperty('watched_on')
    expect(body).not.toHaveProperty('note')
  })
  it('sends a film seen before with its rating and nothing else', () => {
    expect(
      buildLogBody(FILM, {
        ...base,
        mode: 'seen_before',
        rating: 9,
        note: 'x',
        date: '2026-12-12',
      }),
    ).toEqual({ ...FILM, mode: 'seen_before', rating: 9 })
  })
  it('sends is_public when the film state it opened with is unknown', () => {
    const form = { ...base, mode: 'seen_before', rating: 9 }
    expect(buildLogBody(FILM, { ...form, isPublic: false })).toMatchObject({
      is_public: false,
    })
    expect(buildLogBody(FILM, { ...form, isPublic: true })).toMatchObject({
      is_public: true,
    })
  })
  it('sends is_public only when a known state changed', () => {
    const form = { ...base, mode: 'seen_before', rating: 9 }
    expect(
      buildLogBody(FILM, { ...form, isPublic: true, initialPublic: true }),
    ).not.toHaveProperty('is_public')
    expect(
      buildLogBody(FILM, { ...form, isPublic: false, initialPublic: true }),
    ).toMatchObject({ is_public: false })
  })
})

describe('words', () => {
  it('names the places', () => {
    expect(whereLabel('hbo_max')).toBe('HBO Max')
    expect(whereLabel('disney_plus')).toBe('Disney+')
    expect(whereLabel(null)).toBe('')
  })
  it('words when an entry happened', () => {
    expect(entryWhen({ watched_on: '2026-12-12', minutes_in: null })).toBe(
      'Dec 12',
    )
    expect(entryWhen({ watched_on: '2026-12-14', minutes_in: 47 })).toBe(
      'stopped at 47 min',
    )
  })
})

describe('the client', () => {
  it('searches with the query encoded', async () => {
    const fetchMock = vi.fn(() =>
      reply({ state: 'ok', reason: null, results: [] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const answer = await searchFilms('dune & more')
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/watch/search?query=dune%20%26%20more',
    )
    expect(answer.state).toBe('ok')
  })

  it('throws on a failed search request', async () => {
    vi.stubGlobal('fetch', () => reply({ detail: 'no' }, 500))
    await expect(searchFilms('x')).rejects.toThrow()
  })

  it('reads the log newest first', async () => {
    vi.stubGlobal('fetch', () => reply({ entries: [{ id: 1 }] }))
    expect(await fetchLog()).toEqual([{ id: 1 }])
  })

  it('posts a log and returns the answer', async () => {
    const fetchMock = vi.fn(() => reply({ entry: { id: 5 }, title: {} }))
    vi.stubGlobal('fetch', fetchMock)
    const answer = await logWatch({ mode: 'watched' })
    expect(answer.entry.id).toBe(5)
    const [path, options] = fetchMock.mock.calls[0]
    expect(path).toBe('/api/watch/log')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ mode: 'watched' })
  })

  it('says the sentence a 422 carries', async () => {
    vi.stubGlobal('fetch', () => reply({ detail: 'Already stopped.' }, 422))
    await expect(logWatch({})).rejects.toThrow('Already stopped.')
  })

  it('falls back to a generic line for a list-form 422', async () => {
    vi.stubGlobal('fetch', () =>
      reply({ detail: [{ loc: ['body'], type: 'x' }] }, 422),
    )
    await expect(logWatch({})).rejects.toThrow(/couldn.t save/i)
  })

  it('deletes by id and says why a refusal', async () => {
    const fetchMock = vi.fn(() => reply({ id: 3 }))
    vi.stubGlobal('fetch', fetchMock)
    await deleteWatch(3)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/watch/log/3')
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
    vi.stubGlobal('fetch', () => reply({ detail: 'Delete the run.' }, 422))
    await expect(deleteWatch(3)).rejects.toThrow('Delete the run.')
  })
})

describe('the rate page calls', () => {
  it('keys a card by media type and id, so a film and a show differ', () => {
    expect(cardKey({ media_type: 'tv', tmdb_id: 5 })).toBe('tv-5')
    expect(cardKey({ media_type: 'movie', tmdb_id: 5 })).toBe('movie-5')
  })

  it('reads one page of one kind', async () => {
    const fetchMock = vi.fn(() =>
      reply({ cards: [], has_more: false, pool_empty: true }),
    )
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchRateList('disc', 2)).toEqual({
      cards: [],
      has_more: false,
      pool_empty: true,
    })
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/watching/rate?kind=disc&page=2',
    )
  })

  it('sends the title and its rating, and null to clear', async () => {
    const fetchMock = vi.fn(() => reply({ rating: null }))
    vi.stubGlobal('fetch', fetchMock)
    const card = {
      media_type: 'tv',
      tmdb_id: 7,
      title: 'Andor',
      year: 2022,
      poster_url: null,
      source: 'pool',
    }
    await rateTitle(card, null)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      media_type: 'tv',
      tmdb_id: 7,
      title: 'Andor',
      year: 2022,
      poster_url: null,
      rating: null,
    })
  })

  it('throws the sentence of a refusal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply({ detail: 'A rating is from 1 to 10.' }, 422)),
    )
    await expect(
      rateTitle(
        {
          media_type: 'movie',
          tmdb_id: 1,
          title: 'x',
          year: null,
          poster_url: null,
        },
        11,
      ),
    ).rejects.toThrow('A rating is from 1 to 10.')
  })
})
