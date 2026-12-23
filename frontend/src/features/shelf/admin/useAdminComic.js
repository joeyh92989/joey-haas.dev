import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { spine } from '../../../content/spine.js'
import { ACTION_ERROR } from '../../../content/status.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import { refreshItems } from '../../../lib/refreshItems.js'
import { restoreSeries, setMark, toggleSkip } from '../../../lib/comicEdits.js'
import { setStatus as postStatus } from '../../../lib/statusMoves.js'
import { adminListPath } from '../../../lib/shelf.js'
import { useMediaQuery } from '../../../lib/useMediaQuery.js'
import {
  changedFields,
  detailOf,
  syncUntouched,
  toForm,
} from './adminComicLib.js'
import { relinkRecord } from './relink.js'

const COPY = spine.comics.admin

/**
 * Everything the comic edit page keeps: the item and its cover wall, the
 * form, the writes (save, status, issue marks, refresh, relink, delete) and
 * the flags the render shows. Returns what the render needs.
 */
export function useAdminComic() {
  const { id } = useParams()
  const navigate = useNavigate()
  // Captured while mounted: a write that ends after the page is gone still
  // marks the shared items read stale.
  const queryClient = useQueryClient()

  const [item, setItem] = useState(null)
  const [form, setForm] = useState(null)
  const [wall, setWall] = useState(null)
  const [state, setState] = useState('loading')
  const [tries, setTries] = useState(0)
  const [slow, setSlow] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const [runBusy, setRunBusy] = useState(false)
  const [relinking, setRelinking] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [addNumber, setAddNumber] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState(null)
  // One column: Delete follows Issues, in the DOM too, so tab order matches.
  const single = useMediaQuery('(max-width: 900px)')

  const fetchItem = useCallback(async () => {
    try {
      const response = await apiFetch(`/api/items/${id}`)
      if (response.status === 401) return { state: 'unauthorized', item: null }
      if (response.status === 404) return { state: 'missing', item: null }
      if (!response.ok) return { state: 'error', item: null }
      return { state: 'ready', item: await response.json() }
    } catch {
      return { state: 'error', item: null }
    }
  }, [id])

  const fetchWall = useCallback(async () => {
    try {
      const response = await apiFetch(`/api/comics/${id}/wall`)
      return response.ok ? await response.json() : null
    } catch {
      return null
    }
  }, [id])

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => setSlow(true), 3000)
    Promise.all([fetchItem(), fetchWall()])
      .then(([result, built]) => {
        if (cancelled) return
        setItem(result.item)
        setForm(result.item ? toForm(result.item) : null)
        setWall(built)
        setState(result.state)
      })
      .finally(() => clearTimeout(timer))
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [fetchItem, fetchWall, tries])

  function retry() {
    setState('loading')
    setTries((count) => count + 1)
  }

  /** The stored row and the wall again, after a write that changes both. */
  const reread = useCallback(
    async (before = null) => {
      const [result, built] = await Promise.all([fetchItem(), fetchWall()])
      if (result.item) {
        setItem(result.item)
        // A write that changes the series itself (a relink) also moves the
        // fields the form mirrors; untouched ones follow the server.
        if (before) {
          setForm((current) =>
            current
              ? syncUntouched(before, current, toForm(result.item))
              : current,
          )
        }
      }
      if (built) setWall(built)
    },
    [fetchItem, fetchWall],
  )

  /** One tap on a cover: the mark route, then everything it changes. */
  const markIssue = useCallback(
    async (n, next, undo = {}) => {
      try {
        const result = await setMark(id, n, next, undefined, undo.dates)
        if (undo.skip) await toggleSkip(id, n)
        if (undo.restore) await restoreSeries(id, undo.restore)
        await reread()
        return result
      } finally {
        // Whichever step failed, an earlier one may have written.
        await refreshItems(queryClient)
      }
    },
    [id, reread, queryClient],
  )

  /** Owns an issue by number: one Comic Vine does not list, or a series with no match. */
  async function addIssue(event) {
    event.preventDefault()
    setAddError(null)
    const n = Number(addNumber)
    if (!Number.isInteger(n) || n < 1 || n > 9999) {
      setAddError(COPY.addRange)
      return
    }
    setAdding(true)
    try {
      await markIssue(n, 'owned')
      setAddNumber('')
    } catch (failure) {
      setAddError(failure?.message || ACTION_ERROR)
    } finally {
      setAdding(false)
    }
  }

  async function save(event) {
    event.preventDefault()
    setError(null)
    setSavedAt(null)
    const changes = changedFields(item, form)
    if (Object.keys(changes).length === 0) {
      setError('Nothing has changed.')
      return
    }
    setSaving(true)
    try {
      const response = await apiFetch(`/api/items/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      })
      if (!response.ok) {
        const fallback = 'Couldn’t save those changes.'
        if (response.status === 409) {
          setError(await errorMessage(response, { conflictFallback: fallback }))
          return
        }
        const detail = response.status === 422 ? await detailOf(response) : null
        setError(detail ?? fallback)
        return
      }
      const updated = await response.json()
      setItem(updated)
      setForm(toForm(updated))
      setSavedAt(Date.now())
      await refreshItems(queryClient)
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    } finally {
      setSaving(false)
    }
  }

  async function changeStatus(status) {
    setError(null)
    setRunBusy(true)
    try {
      const response = await postStatus(item.id, status)
      if (!response.ok) {
        const detail = response.status === 422 ? await detailOf(response) : null
        setError(detail ?? 'Couldn’t change the status.')
        return
      }
      setItem(await response.json())
      await refreshItems(queryClient)
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    } finally {
      setRunBusy(false)
    }
  }

  /** Re-reads the series and its issues from Comic Vine. */
  async function refreshComic() {
    setError(null)
    setRefreshing(true)
    try {
      const response = await apiFetch(`/api/comics/${id}/refresh`, {
        method: 'POST',
      })
      if (!response.ok) {
        // The route's own words: 409/422 and the source errors (429, 502, 503).
        const own = [409, 422, 429, 502, 503].includes(response.status)
        const detail = own ? await detailOf(response) : null
        setError(detail ?? 'Couldn’t refresh from Comic Vine.')
        return
      }
      await reread()
      await refreshItems(queryClient)
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    } finally {
      setRefreshing(false)
    }
  }

  /**
   * Points the series at a different Comic Vine volume and re-fetches it
   * (the two requests and why: `relinkRecord`). A failed refresh keeps the
   * link.
   */
  async function relink(candidate) {
    if (relinking) return
    setError(null)
    setRelinking(true)
    try {
      const result = await relinkRecord(id, {
        type: 'comic',
        candidate,
        // The comics route, not /refresh-metadata: only it replaces the issue
        // snapshot, so the cover wall follows the new volume.
        refreshPath: `/api/comics/${id}/refresh`,
      })
      if (result.step === 'link') {
        setError('Couldn’t link that record.')
        return
      }
      // Linked, whether or not the refresh then worked: the row changed.
      await refreshItems(queryClient)
      if (result.step === 'refresh') {
        setItem(result.linked)
        setError(
          'Linked, but the metadata couldn’t be fetched. Try refreshing.',
        )
        return
      }
      await reread(toForm(item))
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    } finally {
      setRelinking(false)
    }
  }

  async function remove() {
    setError(null)
    try {
      const response = await apiFetch(`/api/items/${id}`, { method: 'DELETE' })
      if (!response.ok) {
        setError('Couldn’t delete that item.')
        return
      }
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
      return
    }
    // Before leaving: the list the page returns to must not show the series.
    await refreshItems(queryClient)
    navigate(adminListPath('comic'))
  }

  const set = (field) => (event) =>
    setForm((current) => ({
      ...current,
      [field]:
        event.target.type === 'checkbox'
          ? event.target.checked
          : event.target.value,
    }))

  return {
    id,
    item,
    form,
    setForm,
    wall,
    state,
    slow,
    error,
    saving,
    savedAt,
    runBusy,
    relinking,
    refreshing,
    addNumber,
    setAddNumber,
    adding,
    addError,
    single,
    retry,
    markIssue,
    addIssue,
    save,
    changeStatus,
    refreshComic,
    relink,
    remove,
    set,
  }
}
