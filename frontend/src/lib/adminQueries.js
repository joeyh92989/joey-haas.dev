// @ts-check
/**
 * The admin pages' server-state layer (#1076): one react-query client, the
 * read helper it fetches with, and the key table. Admin only: nothing the
 * public pages or the entry chunk reach may import this file (the
 * `check-entry-chunk` guards fail the build if one does).
 */
import { QueryCache, QueryClient } from '@tanstack/react-query'
import { apiFetch } from './api.js'
import { READ_DEADLINE_MS, WaitTimeout, withDeadline } from './waits.js'

/** A non-OK API answer; `status` is the HTTP status. */
export class HttpError extends Error {
  /** @param {number} status */
  constructor(status) {
    super(`status ${status}`)
    this.name = 'HttpError'
    this.status = status
  }
}

/** The statuses that mean the session is gone, not that the server failed. */
const SESSION_GONE = [401, 403]

/**
 * @param {unknown} error
 * @returns {boolean} true for an `HttpError` (or anything carrying a
 *   `status`) of 401 or 403
 */
function isSessionGone(error) {
  const status = /** @type {{status?: unknown}|null} */ (error)?.status
  return typeof status === 'number' && SESSION_GONE.includes(status)
}

/** Failed reads retry this many times, except a lost session or a read that
 * already used its whole deadline (`WaitTimeout`), which never do. */
const MAX_RETRIES = 2

/**
 * @param {number} failureCount
 * @param {unknown} error
 */
function shouldRetry(failureCount, error) {
  if (isSessionGone(error)) return false
  if (error instanceof WaitTimeout) return false
  return failureCount < MAX_RETRIES
}

/**
 * Per-client session-end state: who listens, and whether they were told.
 * @type {WeakMap<QueryClient, {handlers: Set<() => void>, notified: boolean}>}
 */
const sessionEnds = new WeakMap()

/** @param {QueryClient} client */
function sessionEndOf(client) {
  let state = sessionEnds.get(client)
  if (!state) {
    state = { handlers: new Set(), notified: false }
    sessionEnds.set(client, state)
  }
  return state
}

/**
 * Subscribes to the end of the session: the first 401/403 from any query on
 * `client` calls `handler` once, however many queries fail together, until
 * `rearmSessionEnded` is called.
 *
 * @param {QueryClient} client
 * @param {() => void} handler
 * @returns {() => void} unsubscribe
 */
export function onSessionEnded(client, handler) {
  const { handlers } = sessionEndOf(client)
  handlers.add(handler)
  return () => {
    handlers.delete(handler)
  }
}

/**
 * Lets the next 401/403 notify again. Call it when the session is known to
 * be good (the layout is back to signed in).
 *
 * @param {QueryClient} client
 */
export function rearmSessionEnded(client) {
  sessionEndOf(client).notified = false
}

/**
 * Makes the admin query client. `staleTime` is 0 unless the key has a
 * `STALE_MS` entry (set once every writer of the key invalidates it). A 401 or 403 from any query purges the whole cache (the
 * session is gone, so nothing cached may outlive it) and tells the
 * `onSessionEnded` subscribers, once.
 *
 * @param {NonNullable<import('@tanstack/react-query').DefaultOptions['queries']>} [overrides]
 *   query defaults to replace (tests pass `retry: false`, `gcTime: Infinity`)
 * @returns {QueryClient}
 */
export function createAdminQueryClient(overrides = {}) {
  /** @type {QueryClient} */
  const client = new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        if (!isSessionGone(error)) return
        client.clear()
        const state = sessionEndOf(client)
        if (state.notified) return
        state.notified = true
        for (const handler of [...state.handlers]) handler()
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 0,
        // The admin pages never re-read on focus or reconnect (the old
        // per-page reads did not); reads happen on mount and on invalidation.
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        retry: shouldRetry,
        ...overrides,
      },
    },
  })
  return client
}

/**
 * Reads an API path as JSON, with the shared read deadline and the session
 * cookie. Throws `HttpError` on a non-OK answer.
 *
 * @param {string} path
 * @param {AbortSignal} [signal] aborts the read (react-query passes its own)
 * @returns {Promise<any>}
 */
export function readJson(path, signal) {
  return withDeadline(
    async (deadline) => {
      const response = await apiFetch(path, { signal: deadline })
      if (!response.ok) throw new HttpError(response.status)
      return response.json()
    },
    { ms: READ_DEADLINE_MS, signal },
  )
}

/**
 * The cache keys, one per API read. Each key's first element is the path
 * `readJson` fetches.
 */
export const ADMIN_KEYS = {
  items: /** @type {const} */ (['/api/items']),
  closetGarments: /** @type {const} */ (['/api/closet/garments']),
  closetReview: /** @type {const} */ (['/api/closet/review']),
  closetCounts: /** @type {const} */ (['/api/closet/counts']),
  intakeCounts: /** @type {const} */ (['/api/intake/counts']),
  submissionsCount: /** @type {const} */ (['/api/submissions/count']),
  recsDiscover: /** @type {const} */ (['/api/recommendations?kind=discover']),
  recsRadar: /** @type {const} */ (['/api/recommendations?kind=radar']),
  recsWatching: /** @type {const} */ (['/api/recommendations/watching']),
  finishedGames: /** @type {const} */ ([
    '/api/items?type=game&status=finished',
  ]),
}

/**
 * How long a key's data counts as fresh, by key path; the others stay at the
 * client's 0. The two recommendation list keys' rows are invalidated by every
 * writer of recommendations; derived fields (`personalised` from items, radar
 * `catalogue.stores_at` from catalogue source refreshes) may lag up to 30 s,
 * except RateAFew, which invalidates. Items
 * (#1082) joined once the shelf pages, the item and comic pages and the
 * other admin writers all invalidated it. The two recommendation lists
 * (#1207) joined once the store list's answers and the radar run
 * invalidated them (`refreshRecs`); `recsWatching` stays 0 (`want` answers
 * rewrite it in more places) and so does `finishedGames` (it shares the
 * items prefix but not its key).
 *
 * @type {Record<string, number>}
 */
const STALE_MS = {
  '/api/closet/garments': 30_000,
  '/api/items': 30_000,
  '/api/recommendations?kind=discover': 30_000,
  '/api/recommendations?kind=radar': 30_000,
}

/**
 * @param {readonly [string, ...unknown[]]} key
 * @returns {{staleTime?: number}}
 */
function freshness(key) {
  const staleTime = STALE_MS[key[0]]
  return staleTime === undefined ? {} : { staleTime }
}

/**
 * The `useQuery` options that read a key: its path, through `readJson`, and
 * its `STALE_MS` entry if it has one.
 *
 * @param {readonly [string, ...unknown[]]} key a key whose first element is the path
 */
export function readQuery(key) {
  return {
    ...freshness(key),
    queryKey: key,
    queryFn: ({ /** @type {AbortSignal} */ signal }) =>
      readJson(key[0], signal),
  }
}

/**
 * Reads a key through the cache for a caller outside React (a helper, an
 * event handler): fresh data comes from the cache, stale data is refetched.
 *
 * @param {QueryClient} client
 * @param {readonly [string, ...unknown[]]} key a key whose first element is the path
 * @returns {Promise<any>}
 */
export function readCached(client, key) {
  return client.fetchQuery({
    ...freshness(key),
    queryKey: key,
    queryFn: ({ signal }) => readJson(key[0], signal),
  })
}
