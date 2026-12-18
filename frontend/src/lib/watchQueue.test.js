import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildWatchedBody,
  builtWords,
  episodeWords,
  fetchQueue,
  markStopped,
  markWatched,
  minutesBlocker,
  recheckQueue,
  skipEntry,
  slotWords,
  swapEntry,
  wrapBlocker,
} from './watchQueue.js'

const json = (body, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

function stub(answer) {
  const fetchMock = vi.fn(() => answer)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('the calls', () => {
  it('reads the queue', async () => {
    const fetchMock = stub(json({ entries: [], slots_used: 0 }))
    expect(await fetchQueue()).toEqual({ entries: [], slots_used: 0 })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/watching/queue')
  })

  it('throws the API words when the read fails', async () => {
    stub(json({ detail: 'Nope.' }, 500))
    await expect(fetchQueue()).rejects.toThrow('Nope.')
  })

  it('posts the re-check and returns its answer', async () => {
    const fetchMock = stub(json({ ok: true, checked: 2 }))
    expect(await recheckQueue()).toEqual({ ok: true, checked: 2 })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/watching/queue/recheck')
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
  })

  it('posts watched with the body', async () => {
    const fetchMock = stub(json({ ok: true }))
    await markWatched(7, { watched_on: '2026-12-12', rating: 8 })
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/watching/queue/7/watched')
    expect(JSON.parse(options.body)).toEqual({
      watched_on: '2026-12-12',
      rating: 8,
    })
  })

  it('posts stopped with the minutes', async () => {
    const fetchMock = stub(json({ ok: true }))
    await markStopped(7, 40)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/watching/queue/7/stopped')
    expect(JSON.parse(options.body)).toEqual({ minutes_in: 40 })
  })

  it('posts skip', async () => {
    const fetchMock = stub(json({ ok: true }))
    await skipEntry(3)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/watching/queue/3/skip')
  })

  it('throws a swap 409 with its reason and status', async () => {
    stub(json({ detail: 'No other pick fits two slots.' }, 409))
    await expect(swapEntry(3)).rejects.toMatchObject({
      message: 'No other pick fits two slots.',
      status: 409,
    })
  })

  it('gives a 409 with no sentence plain words', async () => {
    stub(Promise.resolve(new Response('', { status: 409 })))
    await expect(swapEntry(3)).rejects.toThrow(/no longer|changed/i)
  })

  it('gives a list-form 422 a generic line', async () => {
    stub(json({ detail: [{ type: 'x' }] }, 422))
    await expect(markWatched(1, { watched_on: 'x' })).rejects.toThrow(
      'Couldn’t save that. Check the fields and try again.',
    )
  })

  it('shows a 422 sentence as is', async () => {
    stub(json({ detail: 'Already logged.' }, 422))
    await expect(markStopped(1, 5)).rejects.toThrow('Already logged.')
  })
})

describe('buildWatchedBody', () => {
  it('sends only the date when nothing else is given', () => {
    expect(
      buildWatchedBody({ date: '2026-12-12', rating: null, note: ' ' }),
    ).toEqual({
      watched_on: '2026-12-12',
    })
  })

  it('adds a rating and a trimmed note', () => {
    expect(
      buildWatchedBody({ date: '2026-12-12', rating: 9, note: ' Good. ' }),
    ).toEqual({ watched_on: '2026-12-12', rating: 9, note: 'Good.' })
  })
})

describe('blockers', () => {
  it('wrapBlocker wants a date', () => {
    expect(wrapBlocker({ date: '' })).toBe('Pick a date.')
    expect(wrapBlocker({ date: '2026-12-12' })).toBeNull()
  })

  it.each(['', ' ', '0', '-3', '4.5', 'abc'])('refuses %j minutes', (value) => {
    expect(minutesBlocker(value)).toMatch(/whole number/)
  })

  it('takes whole minutes and checks the runtime when known', () => {
    expect(minutesBlocker('40')).toBeNull()
    expect(minutesBlocker('119', 119)).toMatch(/fewer than 119/)
    expect(minutesBlocker('118', 119)).toBeNull()
  })
})

describe('words', () => {
  it('says episodes for a show and nothing for a film', () => {
    const show = { media_type: 'tv', season: 1, episode: 1, episodes: 1 }
    expect(episodeWords(show)).toBe('S1E1')
    expect(episodeWords({ ...show, episodes: 2 })).toBe('S1E1, 2 episodes')
    expect(
      episodeWords({ media_type: 'movie', season: null, episode: null }),
    ).toBe('')
  })

  it('counts slots', () => {
    expect(slotWords(1)).toBe('1 slot')
    expect(slotWords(0)).toBe('0 slots')
    expect(slotWords(2)).toBe('2 slots')
  })

  it('words the build time in Denver time', () => {
    expect(builtWords('2026-12-15T06:42:00Z')).toMatch(/^Built Dec 14, 11:42/)
    expect(builtWords(null)).toBe('Not built yet')
    expect(builtWords('nonsense')).toBe('Not built yet')
  })
})
