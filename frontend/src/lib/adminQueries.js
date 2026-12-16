// @ts-check
/**
 * The admin pages' server-state layer (#1076): one react-query client, the
 * read helper it fetches with, and the key table. Admin only: nothing the
 * public pages or the entry chunk reach may import this file (the
 * `check-entry-chunk` guards fail the build if one does).
 */
import { QueryCache, QueryClient } from '@tanstack/react-query'
import { apiFetch } from './api.js'
import { READ_DEADLINE_MS, withDeadline } from './waits.js'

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

/** Failed reads retry this many times, except a lost session, which never does. */
const MAX_RETRIES = 2

/**
 * @param {number} failureCount
 * @param {unknown} error
 */
function shouldRetry(failureCount, error) {
  if (isSessionGone(error)) return false
  return failureCount < MAX_RETRIES
}

/**
 * Makes the admin query client. `staleTime` is 0 until every writer of a key
 * invalidates it. A 401 or 403 from any query purges the whole cache: the
 * session is gone, so nothing cached may outlive it.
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
        if (isSessionGone(error)) client.clear()
      },
    }),
    defaultOptions: {
      queries: { staleTime: 0, retry: shouldRetry, ...overrides },
    },
  })
  return client
}

/**
 * Reads an API path as JSON, with the shared read deadline and the session
 * cookie. Throws `HttpError` on a non-OK answer.
 *
 * @param {string} path
 * @returns {Promise<any>}
 */
export function readJson(path) {
  return withDeadline(
    async (signal) => {
      const response = await apiFetch(path, { signal })
      if (!response.ok) throw new HttpError(response.status)
      return response.json()
    },
    { ms: READ_DEADLINE_MS },
  )
}

/**
 * The cache keys, one per API read. Each key's first element is the path
 * `readJson` fetches.
 */
export const ADMIN_KEYS = {
  items: ['/api/items'],
  closetGarments: ['/api/closet/garments'],
  closetReview: ['/api/closet/review'],
  intakeCounts: ['/api/intake/counts'],
  submissionsCount: ['/api/submissions/count'],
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
  return client.fetchQuery({ queryKey: key, queryFn: () => readJson(key[0]) })
}
