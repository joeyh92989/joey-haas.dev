import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ConfirmDelete from '../components/ConfirmDelete.jsx'
import CoverImage from '../components/CoverImage.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import {
  ARMED,
  CHECKBOX,
  DANGER,
  FIELD,
  FORM_ACTIONS,
  FORM_GRID,
  LABEL,
  MUTED,
  PRIMARY,
  SMALL,
  TEXTAREA,
} from '../components/adminDataClasses.js'
import { TEXT_LINK } from '../components/detail-classes.js'
import { adminCopy } from '../content/adminCopy.js'
import { ACTION_ERROR } from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import {
  NOTE_MAX,
  entriesPayload,
  entryFrom,
  moveEntry,
  searchListable,
} from '../lib/listEdit.js'
import { listPath } from '../lib/spinePaths.js'
import { useLiveRead } from '../lib/useLiveRead.js'

const copy = adminCopy.lists

/** The editable details of a list, from the API's body. */
function detailsOf(list) {
  return {
    title: list.title,
    slug: list.slug,
    description: list.description ?? '',
    is_public: list.is_public,
  }
}

/**
 * /admin/lists/:id: the list's details, its games in order and a note for
 * each. Games are added from a search over the admin items; Up and Down move
 * one place (a button each, so the keyboard reaches them, and a live line says
 * where the game landed). Nothing is written until Save, which sends the
 * whole ordered set (PUT .../entries) and then the details (PATCH).
 */
export default function AdminList() {
  const { id } = useParams()
  const navigate = useNavigate()
  const read = useLiveRead(`/api/lists/${encodeURIComponent(id)}`, [id])
  const list = read.data

  // The form is seeded from the read once; after that it is the owner's.
  const [seededFrom, setSeededFrom] = useState(null)
  const [details, setDetails] = useState(null)
  // What is saved, for the header and the "View" link (the form may differ).
  const [head, setHead] = useState(null)
  const [entries, setEntries] = useState([])
  const [dirty, setDirty] = useState(false)
  if (list && seededFrom !== list) {
    setSeededFrom(list)
    setHead({ title: list.title, slug: list.slug, is_public: list.is_public })
    setDetails(detailsOf(list))
    setEntries(list.entries.map(entryFrom))
    setDirty(false)
  }

  const [games, setGames] = useState(null)
  const [query, setQuery] = useState('')
  const [announce, setAnnounce] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  const focusAfter = useRef(null)
  const list_ = useRef(null)

  // The admin items, read once for the search; a failed read leaves the
  // search saying no game matches, and the rest of the page works.
  useEffect(() => {
    let cancelled = false
    apiFetch('/api/items?type=game')
      .then((response) => (response.ok ? response.json() : []))
      .catch(() => [])
      .then((rows) => {
        if (!cancelled) setGames(Array.isArray(rows) ? rows : [])
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Keep focus on the control that was pressed after the row moved: the same
  // button in its new place, or its neighbour when it is now at an end.
  useEffect(() => {
    const target = focusAfter.current
    if (!target) return
    focusAfter.current = null
    if (target.which === 'remove') {
      const row = target.id
        ? list_.current?.querySelector(`[data-entry="${target.id}"]`)
        : null
      ;(
        row?.querySelector('[data-move="remove"]') ??
        document.getElementById('list-search')
      )?.focus()
      return
    }
    const root = list_.current
    const row = root?.querySelector(`[data-entry="${target.id}"]`)
    const wanted = row?.querySelector(`[data-move="${target.which}"]`)
    const other = row?.querySelector(
      `[data-move="${target.which === 'up' ? 'down' : 'up'}"]`,
    )
    const pick = wanted && !wanted.disabled ? wanted : other
    ;(pick && !pick.disabled ? pick : row?.querySelector('input'))?.focus()
  }, [entries])

  const change = (next) => {
    setEntries(next)
    setDirty(true)
    setMessage(null)
  }

  function move(index, step) {
    const entry = entries[index]
    const next = moveEntry(entries, index, step)
    if (next === entries) return
    focusAfter.current = {
      id: entry.item_id,
      which: step < 0 ? 'up' : 'down',
    }
    change(next)
    setAnnounce(copy.moved(entry.title, index + step + 1, entries.length))
  }

  function add(item) {
    change([...entries, entryFrom(item)])
    setQuery('')
    setAnnounce(copy.added(item.title))
  }

  function remove(index) {
    const entry = entries[index]
    // Focus goes to the next row's Remove, else the previous, else the search.
    const neighbour = entries[index + 1] ?? entries[index - 1]
    focusAfter.current = { id: neighbour?.item_id ?? null, which: 'remove' }
    change(entries.filter((_, at) => at !== index))
    setAnnounce(copy.removed(entry.title))
  }

  function setNote(index, note) {
    change(
      entries.map((entry, at) => (at === index ? { ...entry, note } : entry)),
    )
  }

  function setDetail(field, value) {
    setDetails((current) => ({ ...current, [field]: value }))
    setDirty(true)
    setMessage(null)
  }

  async function save(event) {
    event.preventDefault()
    if (busy || !details.title.trim()) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      // Entries first: if they are refused nothing else is written, and the
      // page says so. The PATCH (where `is_public` lives) comes last, so a
      // list is never made public ahead of its games.
      const put = await apiFetch(
        `/api/lists/${encodeURIComponent(id)}/entries`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entriesPayload(entries)),
        },
      )
      if (!put.ok) {
        setError(
          `${await errorMessage(put, { ownConflicts: true })} ${copy.detailsNotSaved}`,
        )
        return
      }
      const patched = await apiFetch(`/api/lists/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: details.title.trim(),
          slug: details.slug.trim() || undefined,
          description: details.description.trim() || null,
          is_public: details.is_public,
        }),
      })
      if (!patched.ok) {
        // The entries are saved; show them as the server holds them.
        const kept = await put.json()
        setEntries(kept.entries.map(entryFrom))
        setError(
          `${await errorMessage(patched, { ownConflicts: true })} ${copy.entriesSavedDetailsNot}`,
        )
        return
      }
      const saved = await patched.json()
      setHead({
        title: saved.title,
        slug: saved.slug,
        is_public: saved.is_public,
      })
      setDetails(detailsOf(saved))
      setEntries(saved.entries.map(entryFrom))
      setDirty(false)
      setMessage(copy.saved)
    } catch {
      setError(copy.saveFailed)
    } finally {
      setBusy(false)
    }
  }

  const remove_ = useCallback(async () => {
    setError(null)
    try {
      const response = await apiFetch(`/api/lists/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        setError(copy.deleteFailed)
        return
      }
    } catch {
      setError(ACTION_ERROR)
      return
    }
    navigate('/admin/lists')
  }, [id, navigate])

  const back = (
    <Link
      className={`${TEXT_LINK} max-[700px]:inline-flex max-[700px]:min-h-11 max-[700px]:items-center`}
      to="/admin/lists"
    >
      {copy.backToLists}
    </Link>
  )
  if (!list || !details || !head) {
    return (
      <section className="admin-list">
        <AdminPageHeader title={copy.pageTitle} description={back} />
        <LoadState
          loading={!read.failed}
          failed={read.failed}
          onRetry={read.retry}
        />
      </section>
    )
  }

  const hits = games
    ? searchListable(
        games,
        query,
        entries.map((e) => e.item_id),
      )
    : []
  return (
    <section className="admin-list">
      <AdminPageHeader title={head.title} description={back}>
        {head.is_public && (
          <Link
            className={`${TEXT_LINK} max-[700px]:inline-flex max-[700px]:min-h-11 max-[700px]:items-center`}
            to={listPath(head.slug)}
          >
            {copy.view}
          </Link>
        )}
      </AdminPageHeader>

      <form className="grid max-w-3xl gap-6" onSubmit={save}>
        <div className={FORM_GRID}>
          <label htmlFor="list-title" className={LABEL}>
            {copy.titleLabel}
          </label>
          <input
            id="list-title"
            className={FIELD}
            value={details.title}
            maxLength={200}
            required
            onChange={(event) => setDetail('title', event.target.value)}
          />
          <label htmlFor="list-slug" className={LABEL}>
            {copy.slugLabel}
          </label>
          <div className="grid gap-1">
            <input
              id="list-slug"
              className={FIELD}
              value={details.slug}
              aria-describedby="list-slug-help"
              onChange={(event) => setDetail('slug', event.target.value)}
            />
            <p id="list-slug-help" className={`${MUTED} m-0 text-xs`}>
              {copy.slugHelp}
            </p>
          </div>
          <label htmlFor="list-description" className={LABEL}>
            {copy.descriptionLabel}
          </label>
          <textarea
            id="list-description"
            className={TEXTAREA}
            rows={2}
            value={details.description}
            onChange={(event) => setDetail('description', event.target.value)}
          />
          <label htmlFor="list-public" className={LABEL}>
            {copy.publicLabel}
          </label>
          <div className="flex items-center gap-2">
            <input
              id="list-public"
              type="checkbox"
              className={CHECKBOX}
              checked={details.is_public}
              aria-describedby="list-public-help"
              onChange={(event) => setDetail('is_public', event.target.checked)}
            />
            <span id="list-public-help" className={`${MUTED} text-xs`}>
              {copy.publicHelp}
            </span>
          </div>
        </div>

        <section aria-labelledby="list-add-heading" className="grid gap-2">
          <h2 id="list-add-heading" className="m-0 text-base font-medium">
            {copy.addHeading}
          </h2>
          <label htmlFor="list-search" className={LABEL}>
            {copy.searchLabel}
          </label>
          <input
            id="list-search"
            type="search"
            className={FIELD}
            value={query}
            autoComplete="off"
            aria-describedby="list-search-hint"
            onChange={(event) => setQuery(event.target.value)}
          />
          <p id="list-search-hint" className={`${MUTED} m-0 text-xs`}>
            {copy.searchHint}
          </p>
          {query.trim() &&
            (hits.length === 0 ? (
              <p className={`${MUTED} m-0 text-sm`} role="status">
                {copy.searchNone}
              </p>
            ) : (
              <ul className="m-0 grid list-none gap-1 p-0">
                {hits.map((hit) => (
                  <li
                    key={hit.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-1.5"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {hit.title}
                      {hit.year ? (
                        <span className={`${MUTED} text-xs`}>
                          {' '}
                          · {hit.year}
                        </span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      className={SMALL}
                      aria-label={`${copy.add} ${hit.title}`}
                      onClick={() => add(hit)}
                    >
                      {copy.add}
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </section>

        <section aria-labelledby="list-entries-heading" className="grid gap-2">
          <h2 id="list-entries-heading" className="m-0 text-base font-medium">
            {copy.entriesHeading}
          </h2>
          {entries.length === 0 ? (
            <EmptyState title={copy.entriesEmpty} />
          ) : (
            <ol ref={list_} className="m-0 grid list-none gap-2 p-0">
              {entries.map((entry, index) => {
                const noteId = `list-note-${entry.item_id}`
                return (
                  <li
                    key={entry.item_id}
                    data-entry={entry.item_id}
                    className="grid grid-cols-[1.75rem_3rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-md border border-border bg-card p-3 max-[700px]:grid-cols-[1.5rem_2.5rem_minmax(0,1fr)]"
                  >
                    <span
                      className="pt-1 font-mono text-base text-muted-foreground tabular-nums"
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>
                    <span className="block w-full">
                      <CoverImage src={entry.cover_url} type="game" />
                    </span>
                    <div className="grid min-w-0 gap-2">
                      <p className="m-0 font-medium [overflow-wrap:anywhere]">
                        {entry.title}
                        {!entry.is_public && (
                          <span className={`${MUTED} ml-2 text-xs font-normal`}>
                            {copy.notPublic}
                          </span>
                        )}
                      </p>
                      <div className="grid gap-1">
                        <input
                          id={noteId}
                          className={FIELD}
                          value={entry.note}
                          maxLength={NOTE_MAX}
                          aria-label={copy.noteLabel(entry.title)}
                          aria-describedby={`${noteId}-count`}
                          onChange={(event) =>
                            setNote(index, event.target.value)
                          }
                        />
                        <span
                          id={`${noteId}-count`}
                          className={`${MUTED} font-mono text-xs tabular-nums`}
                        >
                          {copy.noteCount(entry.note.length, NOTE_MAX)}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={SMALL}
                          data-move="up"
                          disabled={index === 0}
                          aria-label={copy.moveUp(entry.title)}
                          onClick={() => move(index, -1)}
                        >
                          {copy.up}
                        </button>
                        <button
                          type="button"
                          className={SMALL}
                          data-move="down"
                          disabled={index === entries.length - 1}
                          aria-label={copy.moveDown(entry.title)}
                          onClick={() => move(index, 1)}
                        >
                          {copy.down}
                        </button>
                        <button
                          type="button"
                          className={SMALL}
                          data-move="remove"
                          aria-label={copy.removeName(entry.title)}
                          onClick={() => remove(index)}
                        >
                          {copy.remove}
                        </button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
          <p className="visually-hidden" role="status" aria-live="polite">
            {announce}
          </p>
        </section>

        <div className={FORM_ACTIONS}>
          <button type="submit" className={PRIMARY} disabled={busy}>
            {busy ? copy.saving : copy.save}
          </button>
          {dirty && !busy && (
            <span className={`${MUTED} text-sm`}>{copy.unsaved}</span>
          )}
          {message && (
            <span role="status" className="text-sm">
              {message}
            </span>
          )}
        </div>
        {error && (
          <p role="alert" className="admin-error m-0 text-sm">
            {error}
          </p>
        )}
      </form>

      <div className="mt-10">
        <ConfirmDelete
          className={DANGER}
          subject={copy.deleteSubject}
          armedClassName={ARMED}
          detail={copy.deleteDetail(head.title)}
          onConfirm={remove_}
        />
      </div>
    </section>
  )
}
