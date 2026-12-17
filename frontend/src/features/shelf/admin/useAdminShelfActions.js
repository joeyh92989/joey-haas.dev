// @ts-check
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  DELETE_FAILED,
  DELETE_MANY_FAILED,
  REDO_FAILED,
} from '../../../content/shelfDelete.js'
import { ACTION_ERROR } from '../../../content/status.js'
import { ADMIN_KEYS } from '../../../lib/adminQueries.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/**
 * The shelf actions AdminCollection and AdminComics share (#1084): bulk
 * visibility, bulk metadata refresh, redo and delete (one, or many).
 *
 * The hook owns the requests, the busy and result state of these actions and
 * the re-read of the shared items read (`ADMIN_KEYS.items`). It takes the
 * page's `setError`, `setNotice` and `navigate`; the page keeps what it does
 * after a write (selection, focus, its notice line) and passes that in as a
 * callback. Every write ends in the re-read, awaited before a busy flag
 * clears, also after a thrown (lost) reply. The query client is captured
 * while mounted, so a write that settles after unmount still re-reads.
 *
 * @param {{
 *   setError: (message: string|null) => void,
 *   setNotice: (message: string|null) => void,
 *   navigate: (to: string) => void,
 * }} page
 */
export function useAdminShelfActions({ setError, setNotice, navigate }) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  /** The type being refreshed ('game', 'comic', 'movie'), or null. */
  const [refreshing, setRefreshing] = useState(
    /** @type {string|null} */ (null),
  )
  const [refreshResult, setRefreshResult] = useState(null)

  /** Reads the shelf again through the cache. */
  function reread() {
    return queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.items })
  }

  /**
   * A write that reports its own failure in words and reads again on success,
   * with `busy` held until the read lands. Resolves true when it succeeded.
   *
   * @param {() => Promise<Response>} request
   * @param {string} failure
   */
  async function write(request, failure) {
    setError(null)
    setBusy(true)
    try {
      const response = await request()
      if (!response.ok) {
        setError(failure)
        return false
      }
      // Busy until the read lands, or a second click races it.
      await reread()
      return true
    } catch {
      // The reply may have been lost after the write: read the truth.
      setError(ACTION_ERROR)
      await reread()
      return false
    } finally {
      setBusy(false)
    }
  }

  /**
   * Publishes or hides the given rows in one request (`busy` while it runs).
   *
   * @param {string[]} ids
   * @param {boolean} isPublic
   */
  async function setAllVisibility(ids, isPublic) {
    await write(
      () =>
        apiFetch('/api/items/visibility', {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify({ is_public: isPublic, ids }),
        }),
      'Couldn’t change visibility.',
    )
  }

  /**
   * Re-fetches every linked item of one type; the counts come back in the
   * same response (`refreshResult`).
   *
   * @param {string} type
   */
  async function refreshMetadata(type) {
    setError(null)
    setRefreshResult(null)
    setRefreshing(type)
    try {
      const response = await apiFetch(
        `/api/items/refresh-metadata/bulk?type=${type}`,
        { method: 'POST' },
      )
      if (!response.ok) {
        setError(`Couldn’t refresh ${type} metadata.`)
        return
      }
      setRefreshResult(await response.json())
      await reread()
    } catch {
      setError(ACTION_ERROR)
      await reread()
    } finally {
      setRefreshing(null)
    }
  }

  /**
   * Deletes one row with no busy flag. A refusal says so and does not read
   * again; a lost reply does. `onDeleted` runs on success, before the read
   * (selection, notice, focus). Resolves true when the row went.
   *
   * @param {string} id
   * @param {{onDeleted?: () => void}} [after]
   */
  async function removeItem(id, { onDeleted } = {}) {
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/items/${id}`, { method: 'DELETE' })
      if (!response.ok) {
        setError(DELETE_FAILED)
        return false
      }
    } catch {
      setError(ACTION_ERROR)
      await reread()
      return false
    }
    onDeleted?.()
    await reread()
    return true
  }

  /**
   * Deletes one row through `write`: `busy` until the read lands, and the
   * read happens before this resolves. Resolves true when the row went.
   *
   * @param {string} id
   */
  function removeItemBusy(id) {
    return write(
      () => apiFetch(`/api/items/${id}`, { method: 'DELETE' }),
      DELETE_FAILED,
    )
  }

  /**
   * Deletes the named rows in one request, all or nothing. `onDeleted` gets
   * the count on success, before the read.
   *
   * @param {string[]} ids
   * @param {{onDeleted?: (deleted: number) => void}} [after]
   */
  async function removeMany(ids, { onDeleted } = {}) {
    setError(null)
    setNotice(null)
    let deleted
    try {
      const response = await apiFetch('/api/items/bulk-delete', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ ids }),
      })
      if (!response.ok) {
        setError(`${DELETE_MANY_FAILED} ${await errorMessage(response)}`)
        return false
      }
      ;({ deleted } = await response.json())
    } catch {
      setError(ACTION_ERROR)
      await reread()
      return false
    }
    onDeleted?.(deleted)
    await reread()
    return true
  }

  /**
   * Sends a row back through Add and goes to the sitting it landed in. The
   * navigation happens before the read settles; the read still runs.
   *
   * @param {string} id
   */
  async function redoItem(id) {
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/items/${id}/redo`, {
        method: 'POST',
      })
      if (!response.ok) {
        setError(REDO_FAILED)
        return
      }
      const { sitting_id: sittingId } = await response.json()
      const settled = reread()
      navigate(`/admin/collection/add/${sittingId}`)
      await settled
    } catch {
      setError(ACTION_ERROR)
      await reread()
    }
  }

  return {
    busy,
    setBusy,
    reread,
    write,
    setAllVisibility,
    refreshing,
    refreshResult,
    refreshMetadata,
    removeItem,
    removeItemBusy,
    removeMany,
    redoItem,
  }
}
