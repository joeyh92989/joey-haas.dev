import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { ACTION_ERROR } from '../../../content/status.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import { adminListPath, runWords } from '../../../lib/shelf.js'
import { refreshItems } from '../../../lib/refreshItems.js'
import { pinPath } from '../../../lib/statusMoves.js'
import { changedFields, toForm } from './adminItemLib.js'
import { relinkRecord } from './relink.js'

/**
 * Everything the item edit page keeps: the item read, the form, the writes
 * (save, status and playthrough runs, relink, pin, restore, delete) and the
 * flags the render shows. Returns what the render needs.
 */
export function useAdminItem() {
  const { id } = useParams()
  const navigate = useNavigate()
  // Captured while mounted: a write that ends after the page is gone still
  // marks the shared items read stale.
  const queryClient = useQueryClient()

  const [item, setItem] = useState(null)
  const [form, setForm] = useState(null)
  const [state, setState] = useState('loading')
  const [tries, setTries] = useState(0)
  const [slow, setSlow] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [runBusy, setRunBusy] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const [relinking, setRelinking] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const pinGuard = useRef(false)

  /**
   * Returns rather than setting state, so the effect applies the result in a
   * promise continuation — react-hooks/set-state-in-effect forbids the direct
   * form.
   */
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

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => setSlow(true), 3000)

    fetchItem()
      .then((result) => {
        if (cancelled) return
        setItem(result.item)
        setForm(result.item ? toForm(result.item) : null)
        setState(result.state)
      })
      .finally(() => clearTimeout(timer))

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [fetchItem, tries])

  function retry() {
    setState('loading')
    setTries((count) => count + 1)
  }

  /**
   * Runs one status or playthrough write and shows the item it returns.
   *
   * The form is left alone: it holds none of these fields, so unsaved edits
   * to the rest survive a status change.
   *
   * @returns {Promise<boolean>} Whether the write was saved, so a form that
   *   made it closes only then and keeps what was typed otherwise.
   */
  async function writeRuns(request) {
    setError(null)
    setSavedAt(null)
    setRunBusy(true)
    try {
      const response = await request()
      if (!response.ok) {
        const fallback = `Couldn’t change that ${runWords(item?.type).run}.`
        if (response.status === 409) {
          setError(await errorMessage(response, { conflictFallback: fallback }))
          return false
        }
        const detail =
          response.status === 404 || response.status === 422
            ? await response
                .json()
                .then((payload) => payload?.detail)
                .catch(() => null)
            : null
        setError(typeof detail === 'string' ? detail : fallback)
        return false
      }
      setItem(await response.json())
      await refreshItems(queryClient)
      return true
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
      return false
    } finally {
      setRunBusy(false)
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
        // The form keeps the unsaved values on any refusal.
        const fallback = 'Couldn’t save those changes.'
        if (response.status === 409) {
          // The server explaining a rule, such as the favourites cap, in
          // words worth showing.
          setError(await errorMessage(response, { conflictFallback: fallback }))
          return
        }
        const detail =
          response.status === 422
            ? await response
                .json()
                .then((payload) => payload?.detail)
                .catch(() => null)
            : null
        setError(typeof detail === 'string' ? detail : fallback)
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

  /**
   * Points the item at a different source record and re-fetches its metadata
   * (the two requests and why: `relinkRecord`). refresh-metadata leaves the
   * title alone, so a hand-corrected title survives a re-link. A failed
   * refresh is reported but not rolled back, and can be retried.
   */
  async function relink(candidate) {
    if (relinking) return

    setError(null)
    setSavedAt(null)
    setRelinking(true)

    try {
      const result = await relinkRecord(id, {
        // The type goes with the link, and must. refresh-metadata picks its
        // adapter from the item's *stored* type, while the picker searched
        // using the form's. Sending only the link would let those disagree:
        // pick a film from TMDB on a row still stored as a game, and the
        // server would hand a TMDB id to the IGDB adapter and write whatever
        // game happens to have that number onto the row.
        type: form.type,
        candidate,
        refreshPath: `/api/items/${id}/refresh-metadata`,
      })
      if (result.step === 'link') {
        setError('Couldn’t link that record.')
        return
      }
      // Linked, whether or not the refresh then worked: the row changed.
      await refreshItems(queryClient)
      if (result.step === 'refresh') {
        applyServerItem(result.linked)
        setError(
          'Linked, but the metadata couldn’t be fetched. Try saving again.',
        )
        return
      }

      // Refreshed values, with the operator's unsaved edits laid back on top.
      // Losing a hand-typed title because the cover was also wrong would be
      // the same data loss the refresh route already refuses to cause.
      applyServerItem(await result.refreshed.json())
      setSavedAt(Date.now())
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    } finally {
      setRelinking(false)
    }
  }

  /**
   * Applies a server response to the page, keeping unsaved edits on top: a
   * re-link or a pin changes some fields, and must not throw away a
   * half-typed correction elsewhere in the form.
   */
  function applyServerItem(updated) {
    // Against the form as it is now, not as it was when the request began: a
    // cold start can hold the request long enough to type into the form.
    setForm((current) => {
      const unsaved = Object.keys(changedFields(item, current))
      return {
        ...toForm(updated),
        ...Object.fromEntries(unsaved.map((field) => [field, current[field]])),
      }
    })
    setItem(updated)
  }

  /**
   * Pin and restore each re-read the item and apply it over the form, which
   * closes over the item as of this render. Two overlapping would apply the
   * older answer last, so one runs at a time.
   */
  async function guarded(task) {
    if (pinGuard.current) return
    pinGuard.current = true
    setPinBusy(true)
    try {
      await task()
    } finally {
      pinGuard.current = false
      setPinBusy(false)
    }
  }

  /** Pins (POST) or unpins (DELETE) this game as Up next. */
  function setPinned(method) {
    return guarded(() => pinRequest(method))
  }

  async function pinRequest(method) {
    setError(null)
    try {
      const response = await apiFetch(pinPath(id, method), { method })
      if (!response.ok) {
        const detail = await response
          .json()
          .then((payload) => payload?.detail)
          .catch(() => null)
        setError(
          typeof detail === 'string' ? detail : 'Couldn’t change Up next.',
        )
        return
      }
      applyServerItem(await response.json())
      await refreshItems(queryClient)
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    }
  }

  /** Lets Play next suggest this game again, then re-reads the item. */
  function restoreToPlayNext() {
    return guarded(restoreRequest)
  }

  async function restoreRequest() {
    setError(null)
    try {
      const response = await apiFetch(`/api/picker/events/${id}/never`, {
        method: 'DELETE',
      })
      // The write is done once the DELETE answers, whatever the re-read says.
      if (response.ok) await refreshItems(queryClient)
      const reread = response.ok ? await apiFetch(`/api/items/${id}`) : null
      if (!reread?.ok) {
        setError('Couldn’t restore it to Play next.')
        return
      }
      applyServerItem(await reread.json())
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    }
  }

  async function remove() {
    // Deleting is the one irreversible thing this page does; the
    // confirm has already asked in the page.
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
    // Before leaving: the list the page returns to must not show the item.
    await refreshItems(queryClient)
    navigate(adminListPath(item?.type))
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
    state,
    slow,
    error,
    saving,
    runBusy,
    savedAt,
    relinking,
    pinBusy,
    retry,
    writeRuns,
    save,
    remove,
    relink,
    applyServerItem,
    setPinned,
    restoreToPlayNext,
    set,
  }
}
