// @ts-check
import { useEffect, useState } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { ACTION_ERROR, LOAD_ERROR } from '../../../content/status.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import {
  ADMIN_KEYS,
  onSessionEnded,
  readJson,
  readQuery,
} from '../../../lib/adminQueries.js'
import { refreshItems } from '../../../lib/refreshItems.js'

/**
 * What differs between the two pages: the keys, whether the second read is
 * required, how a card is dropped from the cached list, and which answer
 * reads the lists again (the radar's `want` changes what is watched).
 */
const KINDS = {
  discover: {
    list: ADMIN_KEYS.recsDiscover,
    extra: ADMIN_KEYS.finishedGames,
    extraRequired: false,
    rereadAfter: /** @type {string[]} */ ([]),
    /** @param {any} list @param {string} id */
    drop: (list, id) => ({
      ...list,
      picks: list.picks.filter((/** @type {any} */ row) => row.id !== id),
    }),
  },
  radar: {
    list: ADMIN_KEYS.recsRadar,
    extra: ADMIN_KEYS.recsWatching,
    extraRequired: true,
    rereadAfter: ['want'],
    /** @param {any} list @param {string} id */
    drop: (list, id) => ({
      ...list,
      sections: Object.fromEntries(
        Object.entries(list.sections).map(([name, rows]) => [
          name,
          /** @type {any[]} */ (rows).filter((row) => row.id !== id),
        ]),
      ),
    }),
  },
}

/** @type {any[]} */
const NO_ROWS = []

/**
 * @param {unknown} error
 * @returns {boolean} true for a 401 or 403 answer
 */
function sessionGone(error) {
  const status = /** @type {{status?: unknown}|null} */ (error)?.status
  return status === 401 || status === 403
}

/**
 * The Discover and Radar pages' shared state machine (#1083), on the admin
 * query client: the list and its second read, `generate`, `answer`, and the
 * busy flag. Admin only. Writers hand-write their POSTs and then invalidate
 * the list through the `QueryClient` captured while mounted, so they still
 * invalidate after the page has gone; busy holds until the awaited re-read
 * lands.
 *
 * Returned:
 * - `status`: `loading`, `unauthorized` (a 401/403, or the client reporting
 *   the session ended), `error` (a failed read), or `ready`.
 * - `data`: the cached list (discover `{picks}`, radar `{sections}`), or
 *   `null` before the first read.
 * - `extra`: discover's finished games (`[]` when that read fails) or
 *   radar's watching list (a failed read makes `status` `error`).
 * - `busy`, `error` (an action's words, else `LOAD_ERROR` while the read
 *   has failed), `message`, `setError`, `setMessage`.
 * - `retry()`: reads again after a failure.
 * - `generate(body, onResult)`: POSTs `/api/recommendations/generate`; on
 *   success calls `onResult(parsedBody)`; then, however it ended, reads the
 *   list again before busy clears. A failed reload never replaces a failed
 *   generate's error (#955).
 * - `answer(row, action, onAnswered?)`: POSTs the answer; 409 is the
 *   suggestion's own answer (error `"<title>: <why>"`, card dropped); other
 *   non-OK keeps the card; success drops it and calls
 *   `onAnswered(row, action)`; radar reads again after `want`; a lost reply
 *   reads the list to learn the truth.
 * - `refreshPersonalised()`: discover: re-reads only the `personalised`
 *   flag into the cached list.
 *
 * @param {'discover'|'radar'} kind
 */
export function useAdminRecommendations(kind) {
  const config = KINDS[kind]
  const queryClient = useQueryClient()
  // A lost session purges the cache; the page must not read again into it.
  const [ended, setEnded] = useState(false)
  useEffect(
    () => onSessionEnded(queryClient, () => setEnded(true)),
    [queryClient],
  )
  const [list, extra] = useQueries({
    queries: [
      { ...readQuery(config.list), enabled: !ended },
      { ...readQuery(config.extra), enabled: !ended },
    ],
  })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(/** @type {string|null} */ (null))
  const [actionError, setError] = useState(/** @type {string|null} */ (null))

  // A read counts as failed only once it is no longer fetching, so the error
  // state never shows while a retry is in flight.
  const listFailed = list.isError && !list.isFetching
  const extraFailed = config.extraRequired && extra.isError && !extra.isFetching
  const extraPending = extra.data === undefined && !extra.isError
  // A list we already hold survives a failed reload, and an action's own
  // error is not buried by it.
  const loadFailed =
    (listFailed || extraFailed) &&
    !(list.data !== undefined && actionError !== null)

  /** @type {'loading'|'unauthorized'|'error'|'ready'} */
  let status = 'loading'
  if (ended || sessionGone(list.error) || sessionGone(extra.error))
    status = 'unauthorized'
  else if (loadFailed) status = 'error'
  else if (
    list.data !== undefined &&
    (!config.extraRequired ? !extraPending : extra.data !== undefined)
  )
    status = 'ready'

  /**
   * Marks the lists stale and awaits the re-read of the mounted ones. A
   * page that has gone has no observers, so this only invalidates and the
   * next mount reads.
   */
  function reread() {
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: config.list }),
      config.extraRequired
        ? queryClient.invalidateQueries({ queryKey: config.extra })
        : undefined,
    ])
  }

  /** @param {any} row */
  function drop(row) {
    queryClient.setQueryData(config.list, (/** @type {any} */ current) =>
      current ? config.drop(current, row.id) : current,
    )
  }

  /**
   * @param {object} body the POST body (the page's `kind` and options)
   * @param {(result: any) => void} onResult
   */
  async function generate(body, onResult) {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const response = await apiFetch('/api/recommendations/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        setError(await errorMessage(response))
      } else {
        onResult(await response.json())
      }
    } catch {
      setError(ACTION_ERROR)
    } finally {
      // Read the list before the buttons come back, so an answer pressed
      // now is not undone by an older list arriving after it.
      await reread()
      setBusy(false)
    }
  }

  /**
   * @param {{id: string, title: string}} row
   * @param {string} action
   * @param {(row: any, action: string) => void} [onAnswered]
   */
  async function answer(row, action, onAnswered) {
    setBusy(true)
    setError(null)
    setMessage(null)
    let readAgain = false
    let itemsMoved = false
    try {
      // A list read still in flight was asked before this answer: its reply
      // would bring the dropped card back.
      await queryClient.cancelQueries({ queryKey: config.list })
      const response = await apiFetch(
        `/api/recommendations/${row.id}/${action}`,
        { method: 'POST' },
      )
      if (response.status === 409) {
        // The suggestion's own answer ("Already on your shelf"), not the lock.
        const why = await errorMessage(response, {
          conflictFallback: 'already answered',
        })
        setError(`${row.title}: ${why}`)
        drop(row)
      } else if (!response.ok) {
        setError(await errorMessage(response))
      } else {
        drop(row)
        onAnswered?.(row, action)
        readAgain = config.rereadAfter.includes(action)
        // Own adds an item to the shelf and want files one as wanted; a
        // dismissal touches no item.
        itemsMoved = action !== 'dismiss'
      }
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the server acted.
      readAgain = true
      itemsMoved = action !== 'dismiss'
    } finally {
      // In `finally`, so no early path skips it; the client was captured
      // while mounted, so it still runs after the page has gone.
      await Promise.all([
        readAgain ? reread() : undefined,
        itemsMoved ? refreshItems(queryClient) : undefined,
      ])
      setBusy(false)
    }
  }

  // After a rating, only the personalisation note is re-read: a list that
  // arrives after an answer pressed meanwhile must not bring its card back.
  async function refreshPersonalised() {
    try {
      const fresh = await readJson(config.list[0])
      queryClient.setQueryData(config.list, (/** @type {any} */ current) =>
        current ? { ...current, personalised: fresh.personalised } : current,
      )
    } catch {
      // The note stays as it was.
    }
  }

  function retry() {
    setError(null)
    void list.refetch()
    void extra.refetch()
  }

  return {
    status,
    data: /** @type {any} */ (list.data ?? null),
    extra: /** @type {any[]} */ (extra.data ?? NO_ROWS),
    busy,
    error: actionError ?? (status === 'error' ? LOAD_ERROR : null),
    message,
    setError,
    setMessage,
    retry,
    generate,
    answer,
    refreshPersonalised,
  }
}
