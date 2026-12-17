import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { EMPTY_COMIC_FIELDS } from '../../../components/ItemForm.jsx'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import { comicPayload } from '../../../lib/comics.js'
import { deletedLine, deletedManyLine } from '../../../content/shelfDelete.js'
import { ACTION_ERROR } from '../../../content/status.js'
import { spine } from '../../../content/spine.js'
import { readShelfPref, writeShelfPref } from '../../../lib/shelf.js'
import {
  isWrapUp,
  pinPath,
  setStatus as postStatus,
} from '../../../lib/statusMoves.js'
import { useItemsRead } from '../../../lib/useItemsRead.js'
import { EMPTY_FORM, NO_GAME_FILTER, SIZES, VIEWS } from './collectionLib.js'
import { useAdminShelfActions } from './useAdminShelfActions.js'

/**
 * Everything the Games list at /admin/shelf/games keeps: state, refs, effects
 * and the handlers that write (the page is AdminCollection; the shared writes
 * are useAdminShelfActions). It returns what the render needs.
 */
export function useAdminCollection() {
  const { items: allItems, status, slow, retry } = useItemsRead()
  // The API lists every type; this page keeps the games.
  const items = useMemo(
    () => allItems.filter((item) => item.type === 'game'),
    [allItems],
  )
  const [query, setQuery] = useState('')
  const searchField = useRef(null)
  // The pull list's Own… arrives with the volume to prefill (spec, section 4).
  const { state: arrival, key: arrivalKey, pathname, search } = useLocation()
  const navigate = useNavigate()
  const [form, setForm] = useState(() => ({
    ...EMPTY_FORM,
    ...arrival?.prefill,
  }))
  // History keeps location state across a reload, which would prefill the
  // form again after the item was saved; once read, it is cleared.
  useEffect(() => {
    if (arrival?.prefill)
      navigate({ pathname, search }, { replace: true, state: null })
  }, [arrival, navigate, pathname, search])
  // The full form is one click away; the pull list's Own… lands in it open.
  const [fullOpen, setFullOpen] = useState(() => Boolean(arrival?.prefill))
  const fullFormRef = useRef(null)
  const landedPrefilled = useRef(Boolean(arrival?.prefill))
  // A prefill that arrives while the page is mounted (same-route navigation)
  // is applied once per location key, like a fresh arrival.
  const appliedKey = useRef(arrival?.prefill ? arrivalKey : null)
  const [focusTick, setFocusTick] = useState(0)
  useEffect(() => {
    if (!arrival?.prefill || appliedKey.current === arrivalKey) return
    appliedKey.current = arrivalKey
    setForm({ ...EMPTY_FORM, ...arrival.prefill })
    setFullOpen(true)
    landedPrefilled.current = true
    setFocusTick((tick) => tick + 1)
  }, [arrival, arrivalKey])
  // Arriving with a prefill, bring the open form into view and focus Title
  // once the page has loaded and the form exists.
  useEffect(() => {
    const details = fullFormRef.current
    if (!landedPrefilled.current || !details) return
    landedPrefilled.current = false
    details.scrollIntoView?.({ block: 'start' })
    details.querySelector('.item-form input[required]')?.focus()
  }, [status, focusTick])
  const [error, setError] = useState(null)
  // After a delete, focus moves to the list rather than falling to the body.
  const listRef = useRef(null)
  const focusListNext = useRef(false)
  useEffect(() => {
    if (!focusListNext.current) return
    focusListNext.current = false
    listRef.current?.focus()
  }, [items])
  // The Wrap up sheet's subject and preselected outcome, or null: Finish,
  // Pause and Abandon open it instead of writing (Tonight continue spec).
  const [wrap, setWrap] = useState(null)
  const [saving, setSaving] = useState(false)
  // Title of a comic just saved from this page's form: the games list below
  // won't show it, so a link says where it went.
  const [savedComic, setSavedComic] = useState(null)
  // A game just saved from the form: its title and id, for the link.
  const [savedItem, setSavedItem] = useState(null)
  const [view, setView] = useState(() => {
    const stored = readShelfPref('shelf.admin.view', 'shelf')
    return VIEWS.includes(stored) ? stored : 'shelf'
  })
  const [filters, setFilters] = useState(NO_GAME_FILTER)
  const [sort, setSort] = useState({ value: 'added', direction: 'desc' })
  const [seed, setSeed] = useState(() => Date.now())
  const [size, setSize] = useState(() => {
    const stored = readShelfPref('shelf.admin.size', 'comfortable')
    return SIZES.includes(stored) ? stored : 'comfortable'
  })
  // On by default here, unlike the public shelf: the admin's job is the
  // backlog.
  const [dim, setDim] = useState(() => readShelfPref('shelf.admin.dim', true))
  const [nudgeDismissed, setNudgeDismissed] = useState(false)
  // List view: the rows chosen for a bulk set, and what to set on them.
  const [selected, setSelected] = useState(() => new Set())
  const [bulkPlatform, setBulkPlatform] = useState('')
  const [bulkFormat, setBulkFormat] = useState('')
  // The line after a delete: "Deleted “X”."
  const [notice, setNotice] = useState(null)

  // Visibility, refresh, redo and delete (#1084). `busy` is the one flag the
  // bulk set shares with bulk visibility; `reread` reads the shelf again.
  const shelf = useAdminShelfActions({ setError, setNotice, navigate })
  const {
    busy: bulkBusy,
    setBusy: setBulkBusy,
    reread,
    refreshing,
    refreshResult,
  } = shelf

  /**
   * Fills the form from a picked candidate, leaving the title editable.
   *
   * Only the four fields the picker actually returns are set here. Cover art,
   * creator, and the metadata snapshot come from the server after the item
   * exists, so the browser never assembles a snapshot it cannot verify.
   */
  function applyCandidate(candidate) {
    setForm((current) => ({
      ...current,
      title: candidate.title,
      year: candidate.year ?? '',
      external_source: candidate.external_source,
      external_id: candidate.external_id,
    }))
  }

  function clearLink() {
    setForm((current) => ({
      ...current,
      external_source: null,
      external_id: null,
    }))
  }

  async function addItem(event) {
    event.preventDefault()
    setError(null)
    setSavedComic(null)
    setSavedItem(null)
    setSaving(true)
    const comic = form.type === 'comic' ? comicPayload(form) : null
    if (comic?.error) {
      setError(comic.error)
      setSaving(false)
      return
    }
    // The comic keys are form state; only comicPayload's version is sent.
    const rest = Object.fromEntries(
      Object.entries(form).filter(([key]) => !(key in EMPTY_COMIC_FIELDS)),
    )
    const body = {
      ...rest,
      ...comic?.fields,
      title: form.title.trim(),
      rating: form.rating === '' ? null : Number(form.rating),
      year: form.year === '' ? null : Number(form.year),
      owned_format: form.owned_format === '' ? null : form.owned_format,
    }
    let created
    try {
      const response = await apiFetch('/api/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        // A 422 names the rule, such as a malformed range; say it.
        setError(
          response.status === 422
            ? await errorMessage(response)
            : 'Couldn’t save that item.',
        )
        return
      }
      // Enrichment is a second call on purpose: the snapshot, cover, and
      // creator are fetched server-side from the linked source rather than
      // trusted from the browser. A failure here leaves a perfectly good
      // item that is simply not enriched yet, so it is not an error.
      created = await response.json().catch(() => null)
      if (body.external_source && body.external_id && created) {
        // A Comic Vine series reads its issues too, through the comics
        // route; refresh-metadata reads only the volume.
        const refresh =
          body.type === 'comic' && body.external_source === 'comicvine'
            ? `/api/comics/${created.id}/refresh`
            : `/api/items/${created.id}/refresh-metadata`
        await apiFetch(refresh, { method: 'POST' }).catch(() => {})
      }
      setForm(EMPTY_FORM)
      if (body.type === 'comic') setSavedComic(body.title)
      else setSavedItem({ title: body.title, id: created?.id ?? null })
      // Saving stays on until the shelf has the new row.
      await reread()
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await reread()
    } finally {
      setSaving(false)
    }
  }

  /**
   * PATCHes one item and reloads.
   *
   * Never optimistic: on failure the error is reported and the page keeps
   * showing the last state the server confirmed, so a card never claims a
   * rating or a status that was not saved.
   */
  async function patchItem(id, body, failure = 'Couldn’t update that item.') {
    setError(null)
    try {
      const response = await apiFetch(`/api/items/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        // A 409 is the server explaining a rule, such as the favourites
        // cap, in words worth showing; anything else gets the generic line.
        setError(
          response.status === 409
            ? await errorMessage(response, { conflictFallback: failure })
            : failure,
        )
        return
      }
    } catch {
      // The reply may have been lost after the write: read the truth.
      setError(ACTION_ERROR)
    }
    await reread()
  }

  /**
   * Pins or unpins one game as Up next, through its own route rather than a
   * PATCH: a pin clears any other and marks the game in progress, so the
   * reload shows both. A 422 is the server saying why, in words worth
   * showing (a want-list game cannot be pinned).
   */
  async function pinItem(item, pinned) {
    setError(null)
    try {
      const method = pinned ? 'POST' : 'DELETE'
      const response = await apiFetch(pinPath(item.id, method), { method })
      if (!response.ok) {
        const detail =
          response.status === 422
            ? await response
                .json()
                .then((payload) => payload?.detail)
                .catch(() => null)
            : null
        setError(
          typeof detail === 'string' ? detail : 'Couldn’t change Up next.',
        )
        return
      }
    } catch {
      // The reply may have been lost after the write: read the truth.
      setError(ACTION_ERROR)
    }
    await reread()
  }

  /**
   * Changes status through the status route, in both views: the server
   * opens, closes or pauses the playthrough and dates it by the owner's
   * day. A 422 is the server saying why, in words worth showing.
   */
  function openWrapUp(item, preselect = 'finished') {
    setWrap({
      item: {
        id: item.id,
        title: item.title,
        cover_url: item.cover_url,
        type: item.type,
      },
      preselect,
    })
  }

  /** The sheet saved: the shelf reads again; a failed rating is said. */
  async function wrapDone({ ratingFailed }) {
    setWrap(null)
    if (ratingFailed) setError(spine.next.tonight.sheet.ratingFailed)
    await reread()
  }

  async function updateStatus(item, nextStatus) {
    setError(null)
    if (isWrapUp(nextStatus) && nextStatus !== item.status) {
      openWrapUp(item, nextStatus)
      return
    }
    try {
      const response = await postStatus(item.id, nextStatus)
      if (!response.ok) {
        const detail =
          response.status === 422
            ? await response
                .json()
                .then((payload) => payload?.detail)
                .catch(() => null)
            : null
        setError(
          typeof detail === 'string' ? detail : 'Couldn’t change that status.',
        )
        return
      }
    } catch {
      // The reply may have been lost after the write: read the truth.
      setError(ACTION_ERROR)
    }
    await reread()
  }

  /**
   * Publishes or hides one item.
   *
   * Reloads rather than flipping the checkbox optimistically: showing a row
   * as public when the save failed is worse than showing it as private for
   * the length of a round trip.
   */
  function updateVisibility(id, isPublic) {
    return patchItem(
      id,
      { is_public: isPublic },
      'Couldn’t change that item’s visibility.',
    )
  }

  function changeView(next) {
    setView(next)
    writeShelfPref('shelf.admin.view', next)
  }

  function changeSize(next) {
    setSize(next)
    writeShelfPref('shelf.admin.size', next)
  }

  function changeDim(next) {
    setDim(next)
    writeShelfPref('shelf.admin.dim', next)
  }

  /**
   * Publishes or hides every game in one request.
   *
   * Publishing asks first, inline (ConfirmDelete on its button). It is the most consequential action on this page —
   * it puts every private row on a public website, including any still
   * waiting to be corrected — and it would otherwise be less guarded than
   * deleting a single item, which does ask. Hiding is not gated: it only ever
   * removes things from public view.
   */
  function setAllVisibility(isPublic) {
    // Only this page's rows: comics have their own list and their own say.
    return shelf.setAllVisibility(
      items.map((item) => item.id),
      isPublic,
    )
  }

  function toggleSelected(id) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelected((current) =>
      current.size === items.length
        ? new Set()
        : new Set(items.map((item) => item.id)),
    )
  }

  /**
   * Sets the chosen platform and/or format on every selected row, in one
   * request that the server applies all or nothing. On a refusal the
   * selection is kept, so it can be adjusted and sent again.
   */
  async function applyBulkSet() {
    const changes = {}
    if (bulkPlatform !== '') changes.platform_id = Number(bulkPlatform)
    if (bulkFormat !== '') changes.physical_format = bulkFormat
    setError(null)
    setBulkBusy(true)
    try {
      const response = await apiFetch('/api/items/bulk', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [...selected], changes }),
      })
      if (!response.ok) {
        const detail = await response
          .json()
          .then((payload) => payload?.detail)
          .catch(() => null)
        setError(
          typeof detail === 'string' ? detail : 'Couldn’t update those items.',
        )
        return
      }
      setSelected(new Set())
      setBulkPlatform('')
      setBulkFormat('')
      await reread()
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write landed: read again.
      await reread()
    } finally {
      setBulkBusy(false)
    }
  }

  /**
   * Re-fetches every linked item of one type: games in batches, comics and
   * movies one request each (Comic Vine at one a second, so comics take the
   * longest). Synchronous on the server, so the counts come back in the
   * same response.
   */
  const { refreshMetadata } = shelf

  /** Deletes one row (after its confirm) and says which one went. */
  function removeItem(item) {
    return shelf.removeItem(item.id, {
      onDeleted() {
        setSelected((current) => {
          if (!current.has(item.id)) return current
          const next = new Set(current)
          next.delete(item.id)
          return next
        })
        setNotice(deletedLine(item.title))
        // The row is gone, and so is the button that had focus: park it on
        // the list once the new rows are drawn.
        focusListNext.current = true
      },
    })
  }

  /**
   * Deletes the rows the confirm named, in one request, all or nothing.
   * `ids` are the ones armed, never whatever is selected by now.
   */
  function removeSelected(ids) {
    return shelf.removeMany(ids, {
      onDeleted(deleted) {
        setNotice(deletedManyLine(deleted))
        // The selection clears on success and stays on failure, like bulk set.
        setSelected((current) => {
          const next = new Set(current)
          for (const id of ids) next.delete(id)
          return next
        })
        focusListNext.current = true
      },
    })
  }

  /**
   * Sends a row back through Add: it is removed and comes back as one entry
   * in a sitting, ready to match again. Goes to that sitting.
   */
  function redoItem(item) {
    return shelf.redoItem(item.id)
  }

  const publicCount = items.filter((item) => item.is_public).length

  return {
    allItems,
    items,
    status,
    slow,
    retry,
    query,
    setQuery,
    searchField,
    form,
    setForm,
    fullOpen,
    setFullOpen,
    fullFormRef,
    error,
    setError,
    listRef,
    wrap,
    setWrap,
    saving,
    savedComic,
    savedItem,
    view,
    filters,
    setFilters,
    sort,
    setSort,
    seed,
    setSeed,
    size,
    dim,
    nudgeDismissed,
    setNudgeDismissed,
    selected,
    bulkPlatform,
    setBulkPlatform,
    bulkFormat,
    setBulkFormat,
    notice,
    bulkBusy,
    refreshing,
    refreshResult,
    refreshMetadata,
    publicCount,
    applyCandidate,
    clearLink,
    addItem,
    patchItem,
    pinItem,
    openWrapUp,
    wrapDone,
    updateStatus,
    updateVisibility,
    changeView,
    changeSize,
    changeDim,
    setAllVisibility,
    toggleSelected,
    toggleAll,
    applyBulkSet,
    removeItem,
    removeSelected,
    redoItem,
  }
}
