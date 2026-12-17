// @ts-check
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ADMIN_KEYS, onSessionEnded, readQuery } from './adminQueries.js'

/** How long a first read may take before the page says the API is waking. */
const SLOW_AFTER_MS = 3000

/** @type {any[]} */
const NO_ITEMS = []

/**
 * @param {unknown} error
 * @returns {boolean} true for a 401 or 403 answer
 */
function sessionGone(error) {
  const status = /** @type {{status?: unknown}|null} */ (error)?.status
  return status === 401 || status === 403
}

/**
 * The shelf pages' read of `/api/items` (#1082): the shared admin cache entry
 * as the four states the pages draw. `unauthorized` is a lost session (a 401
 * or 403, or the client reporting the session ended), `error` is a failed
 * read with nothing to show, and `slow` turns true after three seconds of
 * `loading` so a sleeping API reads as slow rather than broken. Both the API
 * and the database sleep when idle, so a first load can wake two services.
 *
 * @returns {{
 *   items: any[],
 *   status: 'loading'|'unauthorized'|'error'|'ready',
 *   slow: boolean,
 *   retry: () => void,
 * }}
 */
export function useItemsRead() {
  const queryClient = useQueryClient()
  // A lost session purges the cache; the page must not read again into it.
  const [ended, setEnded] = useState(false)
  useEffect(
    () => onSessionEnded(queryClient, () => setEnded(true)),
    [queryClient],
  )
  const read = useQuery({ ...readQuery(ADMIN_KEYS.items), enabled: !ended })
  const [slow, setSlow] = useState(false)
  // Defensive: a failed read counts only once it is no longer fetching, so
  // the error state can never show while a read is in flight.
  const failed = read.isError && !read.isFetching
  const waiting = read.data === undefined && !failed
  useEffect(() => {
    if (!waiting) return undefined
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [waiting])

  /** @type {'loading'|'unauthorized'|'error'|'ready'} */
  let status = 'loading'
  if (ended || sessionGone(read.error)) status = 'unauthorized'
  else if (read.data !== undefined) status = 'ready'
  else if (failed) status = 'error'
  return {
    items: read.data ?? NO_ITEMS,
    status,
    slow,
    retry: () => {
      void read.refetch()
    },
  }
}
