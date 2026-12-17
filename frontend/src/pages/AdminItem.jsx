import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ITEM_DETAIL,
  ITEM_DETAIL_COVER,
  ITEM_DETAIL_LINK,
  ITEM_RELINK,
  ITEM_STATUS_CONTROL,
  REGISTRY_LINE,
} from '../components/adminPageClasses.js'
import { ITEM_PLAYTHROUGHS } from '../components/detailClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ShelfConfirm from '../components/ShelfConfirm.jsx'
import CoverImage from '../components/CoverImage.jsx'
import {
  CARTRIDGE_ERA_PLATFORMS,
  COMPLETENESS_OPTIONS,
  FORMAT_OPTIONS,
  PLATFORM_OPTIONS,
} from '../components/ItemForm.jsx'
import MetadataPicker from '../components/MetadataPicker.jsx'
import { adminListPath, runWords } from '../lib/shelf.js'
import PlayJournal from '../components/PlayJournal.jsx'
import TagPicker from '../components/TagPicker.jsx'
import PlaythroughEditor from '../components/PlaythroughEditor.jsx'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshItems } from '../lib/refreshItems.js'
import {
  pinPath,
  setStatus as postStatus,
  statusMoves,
} from '../lib/statusMoves.js'
import { ACTION_ERROR, WAKING } from '../content/status.js'
import LoadState from '../components/LoadState.jsx'
import {
  ARMED,
  DATA_CHECKBOX,
  DANGER,
  FIELD,
  FIELD_AUTO,
  FORM_ACTIONS,
  FORM_GRID,
  LABEL,
  MUTED,
  FORM_PRIMARY,
  SMALL,
  TEXTAREA,
} from '../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'
import { changedPayload } from '../features/shelf/admin/formDiff.js'
import { relinkRecord } from '../features/shelf/admin/relink.js'
import { itemPath } from '../lib/spinePaths.js'

// A comic has its own page (`AdminComic`), so it is not offered here.
const TYPES = ['game', 'movie', 'boardgame']
const OWNED_FORMATS = [
  'physical',
  'digital',
  'subscription',
  'borrowed',
  'none',
]

/** Fields the form owns. Anything absent here is never sent on save. */
const EDITABLE = [
  'type',
  'title',
  'year',
  'rating',
  'owned_format',
  'favorite',
  'notes',
  'take',
  'is_public',
  'platform_id',
  'physical_format',
  'cart_id',
  'region',
  'completeness',
  'acquired_at',
  'release_date',
  'tags',
]

/** Fields only a game has; the form hides them for any other type (#971, #1035). */
const GAME_ONLY = [
  'platform_id',
  'physical_format',
  'cart_id',
  'region',
  'completeness',
  'tags',
]

/** The fields the form shows for this type, so a hidden edit is never sent (#1035). */
const editableFor = (type) =>
  type === 'game'
    ? EDITABLE
    : EDITABLE.filter((key) => !GAME_ONLY.includes(key))

/** A form value as the API wants it: an empty string means "not set". */
const orNull = (value) => (value === '' ? null : value)

/** An item as form state: nulls become empty strings so inputs stay controlled. */
function toForm(item) {
  return {
    type: item.type,
    title: item.title ?? '',
    year: item.year ?? '',
    rating: item.rating ?? '',
    owned_format: item.owned_format ?? '',
    favorite: Boolean(item.favorite),
    notes: item.notes ?? '',
    take: item.take ?? '',
    is_public: Boolean(item.is_public),
    platform_id: item.platform_id ?? '',
    physical_format: item.physical_format ?? '',
    cart_id: item.cart_id ?? '',
    region: item.region ?? '',
    completeness: item.completeness ?? '',
    acquired_at: item.acquired_at ?? '',
    release_date: item.release_date ?? '',
    tags: item.tags ?? [],
  }
}

/** Form state back to API shape: empty strings become null again. */
function toPayload(form) {
  return {
    type: form.type,
    title: form.title.trim(),
    year: form.year === '' ? null : Number(form.year),
    rating: form.rating === '' ? null : Number(form.rating),
    owned_format: form.owned_format === '' ? null : form.owned_format,
    favorite: form.favorite,
    notes: form.notes === '' ? null : form.notes,
    take: form.take.trim() === '' ? null : form.take.trim(),
    is_public: form.is_public,
    platform_id: form.platform_id === '' ? null : Number(form.platform_id),
    physical_format: orNull(form.physical_format),
    cart_id: orNull(form.cart_id.trim()),
    region: orNull(form.region.trim()),
    completeness: orNull(form.completeness),
    acquired_at: orNull(form.acquired_at),
    release_date: orNull(form.release_date),
    tags: form.tags,
  }
}

/**
 * Only what actually changed.
 *
 * PATCH accepts every field, so sending the whole form would work — but it
 * would also overwrite anything the form does not manage with whatever it
 * happened to render, and quietly re-save fields the user never touched.
 */
function changedFields(original, form) {
  const after = toPayload(form)
  return changedPayload(
    toPayload(toForm(original)),
    after,
    editableFor(after.type),
  )
}

/** The public take's cap; the API refuses anything longer. */
const TAKE_MAX = 200

const SWITCH_2 = 508

/**
 * What r/NSCollectors says about this copy's edition, under the format field.
 * Switch 2 only: that is where a box can hold a Game-Key Card. A disagreement
 * offers the registry's format in one press; the registry's cart ID is shown,
 * never copied -- a cart ID means "printed on my copy".
 */
function RegistryLine({ item, onAdopted }) {
  const queryClient = useQueryClient()
  const [note, setNote] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // Read again whenever the saved format changes, so an adopt or a save
  // turns a disagreement into "agrees" without a reload.
  // The edition the note picks also depends on the copy's region, cart ID and
  // linked game, so a change to any of them reads the note again.
  const {
    id,
    physical_format: savedFormat,
    format_source: savedSource,
    region,
    cart_id: cartId,
    external_id: externalId,
  } = item

  useEffect(() => {
    let live = true
    apiFetch(`/api/physical/items/${id}/registry`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (live) setNote(body)
      })
      .catch(() => {
        if (live) setNote(null)
      })
    return () => {
      live = false
    }
  }, [id, savedFormat, savedSource, region, cartId, externalId])

  async function adopt() {
    setBusy(true)
    setError(null)
    try {
      const response = await apiFetch(`/api/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edition_id: note.edition.id }),
      })
      if (!response.ok) {
        setError(
          await errorMessage(response, {
            conflictFallback: 'Couldn’t adopt that edition.',
          }),
        )
        return
      }
      onAdopted(await response.json())
      await refreshItems(queryClient)
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    } finally {
      setBusy(false)
    }
  }

  if (!note?.note) return null
  return (
    <div className={`registry-line ${REGISTRY_LINE}`}>
      <p className={note.agrees === false ? undefined : MUTED}>{note.note}</p>
      {note.agrees === false && (
        <button type="button" className={SMALL} disabled={busy} onClick={adopt}>
          {adminCopy.item.useRegistryValue}
        </button>
      )}
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * One item, fully editable.
 *
 * A separate route rather than inline editing because the collection table
 * already carries six columns, and this page also has to host the metadata
 * picker for re-linking — a search field and a candidate list do not fit in a
 * table row.
 */
export default function AdminItem() {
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

  // One header for every state: "Item" until the row loads, then its title.
  const header = (
    <AdminPageHeader
      title={state === 'ready' && item ? item.title : 'Item'}
      description={
        <Link className={RUNNING_TEXT_LINK} to={adminListPath(item?.type)}>
          ← Back to {item?.type === 'comic' ? 'Comics' : 'Games'}
        </Link>
      }
    />
  )

  if (state === 'loading') {
    return (
      <section>
        {header}
        <p className={MUTED} role="status">
          {slow ? WAKING : 'Loading…'}
        </p>
      </section>
    )
  }

  if (state === 'unauthorized') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          {adminCopy.item.notSignedIn}{' '}
          <Link className={RUNNING_TEXT_LINK} to="/admin">
            {adminCopy.item.goToAdmin}
          </Link>
          .
        </p>
      </section>
    )
  }

  if (state === 'missing') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          {adminCopy.itemMissing}
        </p>
      </section>
    )
  }

  if (state === 'error') {
    return (
      <section>
        {header}
        <LoadState failed onRetry={retry} />
      </section>
    )
  }

  // A comic is edited on its own page.
  if (item.type === 'comic') {
    return <Navigate replace to={`/admin/shelf/comics/${id}`} />
  }

  return (
    <section>
      {header}

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {savedAt && (
        <p className={MUTED} role="status">
          {adminCopy.item.saved}
        </p>
      )}

      <div className="mb-4 grid justify-items-start gap-2 [&_p]:m-0">
        {item.pinned_at ? (
          <p>
            Up next.{' '}
            <button
              type="button"
              className={SMALL}
              disabled={pinBusy}
              onClick={() => setPinned('DELETE')}
            >
              {adminCopy.item.unpin}
            </button>
          </p>
        ) : (
          <p>
            <button
              type="button"
              className={SMALL}
              disabled={pinBusy}
              onClick={() => setPinned('POST')}
            >
              {adminCopy.item.pinAsUpNext}
            </button>
          </p>
        )}
        {item.play_next_excluded && (
          <p>
            <span className={MUTED}>{adminCopy.item.excludedFromPlayNext}</span>{' '}
            <button
              type="button"
              className={SMALL}
              disabled={pinBusy}
              onClick={restoreToPlayNext}
            >
              {adminCopy.item.restore}
            </button>
          </p>
        )}
      </div>

      <div className={`item-detail ${ITEM_DETAIL}`}>
        <div className={`item-detail-cover ${ITEM_DETAIL_COVER}`}>
          <CoverImage src={item.cover_url} type={item.type} alt="" />
          <p className={`${MUTED} item-detail-link ${ITEM_DETAIL_LINK}`}>
            {item.external_source ? (
              <>
                Linked to {item.external_source} #{item.external_id}
              </>
            ) : (
              'Not linked to a source'
            )}
          </p>
          {item.creator && <p className={MUTED}>{item.creator}</p>}

          <div className={`item-relink ${ITEM_RELINK}`}>
            <h2>{adminCopy.item.relink}</h2>
            <p className={MUTED}>{adminCopy.item.relinkHelp}</p>
            {relinking && (
              <p className={MUTED} role="status">
                {adminCopy.item.relinking}
              </p>
            )}
            <MetadataPicker type={form.type} onSelect={relink} />
          </div>

          <PlayJournal itemId={item.id} type={item.type} />
        </div>

        <div className="item-detail-main">
          <form className={FORM_GRID} onSubmit={save}>
            <label htmlFor="title" className={LABEL}>
              {adminCopy.item.title}
            </label>
            <input
              className={FIELD}
              id="title"
              value={form.title}
              onChange={set('title')}
              required
            />

            <label htmlFor="type" className={LABEL}>
              {adminCopy.item.type}
            </label>
            <select
              className={FIELD}
              id="type"
              value={form.type}
              onChange={set('type')}
            >
              {TYPES.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>

            <label htmlFor="year" className={LABEL}>
              {adminCopy.item.year}
            </label>
            <input
              className={FIELD}
              id="year"
              type="number"
              min="1880"
              max="2100"
              value={form.year}
              onChange={set('year')}
            />

            <label htmlFor="owned_format" className={LABEL}>
              {adminCopy.item.format}
            </label>
            <select
              className={FIELD}
              id="owned_format"
              value={form.owned_format}
              onChange={set('owned_format')}
            >
              <option value="">{adminCopy.item.unspecified}</option>
              {OWNED_FORMATS.map((value) => (
                <option key={value} value={value}>
                  {value === 'none' ? 'want (not owned)' : value}
                </option>
              ))}
            </select>

            {form.type === 'game' && (
              <>
                <label htmlFor="platform_id" className={LABEL}>
                  {adminCopy.item.platform}
                </label>
                <select
                  className={FIELD}
                  id="platform_id"
                  value={form.platform_id}
                  onChange={set('platform_id')}
                >
                  <option value="">{adminCopy.item.unspecified}</option>
                  {PLATFORM_OPTIONS.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>

                <label htmlFor="physical_format" className={LABEL}>
                  {adminCopy.item.copyFormat}
                </label>
                <select
                  className={FIELD}
                  id="physical_format"
                  value={form.physical_format}
                  onChange={set('physical_format')}
                >
                  <option value="">{adminCopy.item.notRecorded}</option>
                  {FORMAT_OPTIONS.map(([format, label]) => (
                    <option key={format} value={format}>
                      {label}
                    </option>
                  ))}
                </select>
                {item.platform_id === SWITCH_2 && (
                  <RegistryLine item={item} onAdopted={applyServerItem} />
                )}

                {/* The code on a Switch 2 label decides the format; the server
                    refuses one that contradicts it. */}
                <label htmlFor="cart_id" className={LABEL}>
                  {adminCopy.item.cartId}
                </label>
                <input
                  className={FIELD}
                  id="cart_id"
                  placeholder={adminCopy.item.cartIdPlaceholder}
                  value={form.cart_id}
                  onChange={set('cart_id')}
                />

                <label htmlFor="region" className={LABEL}>
                  {adminCopy.item.region}
                </label>
                <input
                  className={FIELD}
                  id="region"
                  placeholder={adminCopy.item.regionPlaceholder}
                  maxLength={4}
                  value={form.region}
                  onChange={set('region')}
                />

                {CARTRIDGE_ERA_PLATFORMS.includes(Number(form.platform_id)) && (
                  <>
                    <label htmlFor="completeness" className={LABEL}>
                      {adminCopy.item.completeness}
                    </label>
                    <select
                      className={FIELD}
                      id="completeness"
                      value={form.completeness}
                      onChange={set('completeness')}
                    >
                      <option value="">{adminCopy.item.unspecified}</option>
                      {COMPLETENESS_OPTIONS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </>
            )}

            <label htmlFor="acquired_at" className={LABEL}>
              {adminCopy.item.acquired}
            </label>
            <input
              className={FIELD}
              id="acquired_at"
              type="date"
              value={form.acquired_at}
              onChange={set('acquired_at')}
            />

            {/* On a linked item a metadata refresh overwrites this: the source
              is the truth for a release date, since announced dates move. */}
            <label htmlFor="release_date" className={LABEL}>
              {adminCopy.item.releaseDate}
            </label>
            <input
              className={FIELD}
              id="release_date"
              type="date"
              value={form.release_date}
              onChange={set('release_date')}
            />

            <label htmlFor="rating" className={LABEL}>
              {adminCopy.item.rating}
            </label>
            <input
              className={FIELD}
              id="rating"
              type="number"
              min="1"
              max="10"
              value={form.rating}
              onChange={set('rating')}
            />

            <label htmlFor="notes" className={LABEL}>
              {adminCopy.item.notes}
            </label>
            <textarea
              className={TEXTAREA}
              id="notes"
              rows="3"
              value={form.notes}
              onChange={set('notes')}
            />

            <label htmlFor="take" className={LABEL}>
              {adminCopy.item.take}
            </label>
            <div className="flex flex-col gap-1">
              <textarea
                className={TEXTAREA}
                id="take"
                rows="2"
                maxLength={TAKE_MAX}
                aria-describedby="take-count"
                value={form.take}
                onChange={set('take')}
              />
              <span
                id="take-count"
                className="font-mono text-xs text-muted-foreground"
              >
                {form.take.length} / {TAKE_MAX}
              </span>
            </div>

            <label htmlFor="favorite" className={LABEL}>
              {adminCopy.item.favorite}
            </label>
            <input
              className={DATA_CHECKBOX}
              id="favorite"
              type="checkbox"
              checked={form.favorite}
              onChange={set('favorite')}
            />

            <label htmlFor="is_public" className={LABEL}>
              {adminCopy.item.isPublic}
            </label>
            <input
              className={DATA_CHECKBOX}
              id="is_public"
              type="checkbox"
              checked={form.is_public}
              onChange={set('is_public')}
            />
            {item.is_public && (
              <>
                <span aria-hidden="true" className="hidden min-[560px]:block" />
                <Link className={RUNNING_TEXT_LINK} to={itemPath(item)}>
                  {adminCopy.publish.viewPublic}
                </Link>
              </>
            )}

            {form.type === 'game' && (
              <TagPicker
                type="game"
                value={form.tags}
                onChange={(tags) =>
                  setForm((current) => ({ ...current, tags }))
                }
              />
            )}

            <div className={FORM_ACTIONS}>
              <button type="submit" className={FORM_PRIMARY} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
              <ShelfConfirm
                ids={[id]}
                title={item.title}
                className={DANGER}
                armedClassName={ARMED}
                onConfirm={remove}
              />
            </div>
          </form>

          <section
            className={`item-playthroughs ${ITEM_PLAYTHROUGHS}`}
            aria-labelledby="playthroughs-heading"
          >
            <h2 id="playthroughs-heading">{runWords(item.type).runs}</h2>
            <p className={`item-status-control ${ITEM_STATUS_CONTROL}`}>
              <label htmlFor="status" className={LABEL}>
                {adminCopy.item.status}
              </label>
              <select
                className={FIELD_AUTO}
                id="status"
                value={item.status}
                disabled={runBusy}
                onChange={(event) =>
                  writeRuns(() => postStatus(item.id, event.target.value))
                }
              >
                {statusMoves(item).map((entry) => (
                  <option key={entry.status} value={entry.status}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </p>
            <PlaythroughEditor
              type={item.type}
              runs={item.playthroughs ?? []}
              busy={runBusy}
              onEdit={(number, changes) =>
                writeRuns(() =>
                  apiFetch(`/api/items/${item.id}/playthroughs/${number}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(changes),
                  }),
                )
              }
              onDelete={(number) =>
                writeRuns(() =>
                  apiFetch(`/api/items/${item.id}/playthroughs/${number}`, {
                    method: 'DELETE',
                  }),
                )
              }
              onAdd={(run) =>
                writeRuns(() =>
                  apiFetch(`/api/items/${item.id}/playthroughs`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(run),
                  }),
                )
              }
            />
          </section>
        </div>
      </div>
    </section>
  )
}
