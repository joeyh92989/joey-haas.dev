import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_KEYS,
  HttpError,
  createAdminQueryClient,
  onSessionEnded,
  rearmSessionEnded,
  readCached,
  readJson,
  readQuery,
} from './adminQueries.js'

/** A fetch stub that answers each call from `answers`, the last one repeating. */
function stubFetch(...answers) {
  let n = 0
  const fetch = vi.fn(async () => answers[Math.min(n++, answers.length - 1)])
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const ok = (body) => ({ ok: true, status: 200, json: async () => body })
const fail = (status) => ({ ok: false, status, json: async () => ({}) })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('readJson', () => {
  it('returns the parsed body of an OK answer', async () => {
    const fetch = stubFetch(ok([{ id: 1 }]))
    await expect(readJson('/api/items')).resolves.toEqual([{ id: 1 }])
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/items'),
      expect.objectContaining({ credentials: 'include' }),
    )
  })

  it('throws an HttpError carrying the status on a non-OK answer', async () => {
    stubFetch(fail(403))
    const error = await readJson('/api/items').catch((e) => e)
    expect(error).toBeInstanceOf(HttpError)
    expect(error.status).toBe(403)
  })

  it('gives up at the read deadline and aborts the request', async () => {
    vi.useFakeTimers()
    let signal
    vi.stubGlobal(
      'fetch',
      vi.fn((_url, options) => {
        signal = options.signal
        return new Promise(() => {})
      }),
    )
    const result = readJson('/api/items').catch((e) => e)
    await vi.advanceTimersByTimeAsync(90_000)
    expect((await result).name).toBe('WaitTimeout')
    expect(signal.aborted).toBe(true)
  })
})

describe('readJson with a caller signal', () => {
  it('aborts the request when the caller aborts, as an AbortError', async () => {
    let signal
    vi.stubGlobal(
      'fetch',
      vi.fn((_url, options) => {
        signal = options.signal
        return new Promise(() => {})
      }),
    )
    const controller = new AbortController()
    const result = readJson('/api/items', controller.signal).catch((e) => e)
    controller.abort()
    expect((await result).name).toBe('AbortError')
    expect(signal.aborted).toBe(true)
  })
})

describe('readCached', () => {
  it('reads the key path and serves the second call from the cache', async () => {
    const fetch = stubFetch(ok({ counts: { untagged: 2 } }))
    const client = createAdminQueryClient()
    const first = await readCached(client, ADMIN_KEYS.closetGarments)
    const second = await readCached(client, ADMIN_KEYS.closetGarments)
    expect(first).toEqual({ counts: { untagged: 2 } })
    expect(second).toEqual(first)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('gives the garments and items keys a 30 s staleTime and leaves the others at 0', () => {
    expect(readQuery(ADMIN_KEYS.closetGarments).staleTime).toBe(30_000)
    expect(readQuery(ADMIN_KEYS.items).staleTime).toBe(30_000)
    expect(readQuery(ADMIN_KEYS.closetReview).staleTime).toBeUndefined()
  })

  it('gives the two recommendation lists a 30 s staleTime, not watching or finished games', () => {
    expect(readQuery(ADMIN_KEYS.recsDiscover).staleTime).toBe(30_000)
    expect(readQuery(ADMIN_KEYS.recsRadar).staleTime).toBe(30_000)
    expect(readQuery(ADMIN_KEYS.recsWatching).staleTime).toBeUndefined()
    expect(readQuery(ADMIN_KEYS.finishedGames).staleTime).toBeUndefined()
  })

  it.each([
    ['recsDiscover', '/api/recommendations?kind=discover'],
    ['recsRadar', '/api/recommendations?kind=radar'],
    ['recsWatching', '/api/recommendations/watching'],
    ['finishedGames', '/api/items?type=game&status=finished'],
  ])('reads the %s key at %s', async (name, path) => {
    const fetch = stubFetch(ok([]))
    const client = createAdminQueryClient()
    expect(ADMIN_KEYS[name][0]).toBe(path)
    await readCached(client, ADMIN_KEYS[name])
    expect(String(fetch.mock.calls[0][0])).toBe(path)
  })

  it('refetches a key with no STALE_MS entry at the default of 0', async () => {
    const fetch = stubFetch(ok([]))
    const client = createAdminQueryClient()
    await readCached(client, ADMIN_KEYS.closetReview)
    await readCached(client, ADMIN_KEYS.closetReview)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('the admin query client', () => {
  /** Runs a failing query on a client holding another cached key. */
  async function failWith(status, defaults) {
    const fetch = stubFetch(fail(status))
    const client = createAdminQueryClient(defaults)
    client.setQueryData(ADMIN_KEYS.closetReview, { tiles: { flagged: 1 } })
    await client
      .fetchQuery({
        queryKey: ADMIN_KEYS.items,
        queryFn: () => readJson('/api/items'),
        retry: client.getDefaultOptions().queries.retry,
        retryDelay: 0,
      })
      .catch(() => {})
    return { client, fetch }
  }

  it.each([401, 403])('purges the whole cache on a %i', async (status) => {
    const { client } = await failWith(status)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
  })

  it.each([404, 500])('keeps the cache on a %i', async (status) => {
    const { client } = await failWith(status)
    expect(client.getQueryData(ADMIN_KEYS.closetReview)).toEqual({
      tiles: { flagged: 1 },
    })
  })

  it.each([401, 403])('does not retry a %i', async (status) => {
    const { fetch } = await failWith(status)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not retry a read that hit its deadline', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', fetch)
    const client = createAdminQueryClient({ retryDelay: 0 })
    const result = client
      .fetchQuery({
        queryKey: ['/api/items'],
        queryFn: ({ signal }) => readJson('/api/items', signal),
        retry: client.getDefaultOptions().queries.retry,
        retryDelay: 0,
      })
      .catch((e) => e)
    await vi.advanceTimersByTimeAsync(200_000)
    expect((await result).name).toBe('WaitTimeout')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('retries a 500 twice, three requests in all', async () => {
    const { fetch } = await failWith(500)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('uses a staleTime of 0 and lets a caller override defaults', () => {
    expect(createAdminQueryClient().getDefaultOptions().queries.staleTime).toBe(
      0,
    )
    expect(
      createAdminQueryClient({ retry: false }).getDefaultOptions().queries
        .retry,
    ).toBe(false)
  })
})

describe('createAdminQueryClient defaults', () => {
  it('does not refetch on window focus or reconnect (admin reads never did)', () => {
    const queries = createAdminQueryClient().getDefaultOptions().queries
    expect(queries.refetchOnWindowFocus).toBe(false)
    expect(queries.refetchOnReconnect).toBe(false)
  })
})

describe('session-ended notice (#1191)', () => {
  /** Fails every key in `statuses` at once on a client with one cached key. */
  async function failTogether(statuses) {
    const client = createAdminQueryClient({ retry: false })
    const handler = vi.fn()
    onSessionEnded(client, handler)
    client.setQueryData(['/api/kept'], { a: 1 })
    stubFetch(...statuses.map(fail))
    await Promise.all(
      statuses.map((_, i) =>
        client
          .fetchQuery({
            queryKey: [`/api/q${i}`],
            queryFn: () => readJson(`/api/q${i}`),
          })
          .catch(() => {}),
      ),
    )
    return { client, handler }
  }

  it('calls the handler once when several queries get a 401', async () => {
    const { client, handler } = await failTogether([401, 401, 401])
    expect(handler).toHaveBeenCalledTimes(1)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
  })

  it('calls the handler once for a mix of 401 and 403', async () => {
    const { client, handler } = await failTogether([401, 403, 401])
    expect(handler).toHaveBeenCalledTimes(1)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
  })

  it.each([404, 500])('does not call the handler on a %i', async (status) => {
    const { client, handler } = await failTogether([status, status])
    expect(handler).not.toHaveBeenCalled()
    expect(client.getQueryData(['/api/kept'])).toEqual({ a: 1 })
  })

  it('stops calling a handler once it unsubscribes', async () => {
    const client = createAdminQueryClient({ retry: false })
    const handler = vi.fn()
    onSessionEnded(client, handler)()
    stubFetch(fail(401))
    await client
      .fetchQuery({ queryKey: ['/api/x'], queryFn: () => readJson('/api/x') })
      .catch(() => {})
    expect(handler).not.toHaveBeenCalled()
  })

  it('catches a later session end once the notice is rearmed', async () => {
    const client = createAdminQueryClient({ retry: false })
    const handler = vi.fn()
    onSessionEnded(client, handler)
    stubFetch(fail(401))
    const run = (key) =>
      client
        .fetchQuery({ queryKey: [key], queryFn: () => readJson(key) })
        .catch(() => {})
    await run('/api/a')
    await run('/api/b')
    expect(handler).toHaveBeenCalledTimes(1)
    rearmSessionEnded(client)
    await run('/api/c')
    expect(handler).toHaveBeenCalledTimes(2)
  })
})
