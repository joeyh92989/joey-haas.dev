import { useCallback, useEffect, useRef, useState } from 'react'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import Panel from '../components/Panel.jsx'
import TmdbCredit from '../components/TmdbCredit.jsx'
import FilmPoster from '../components/watch/FilmPoster.jsx'
import FilmSearch from '../components/watch/FilmSearch.jsx'
import LogForm from '../components/watch/LogForm.jsx'
import RecentLog from '../components/watch/RecentLog.jsx'
import { Button } from '../components/ui/button.jsx'
import { ACTION_ERROR } from '../content/status.js'
import {
  buildLogBody,
  deleteWatch,
  entryWhen,
  fetchLog,
  logWatch,
  searchFilms,
  setTitlePublic,
  whereLabel,
} from '../lib/watch.js'
import {
  CREDIT,
  FILM_TITLE,
  GROW,
  MONO,
  PICKED,
  SAVED,
  STEPS,
  STEP_COUNT,
  STEP_SHUT,
  STEP_SHUT_HEAD,
  WRAP,
} from '../components/watchLogClasses.js'
import { PANEL_TITLE } from '../components/adminHomeClasses.js'

/** How long typing pauses before the search runs. */
const SEARCH_PAUSE_MS = 250

/** The words of a save: "watched Dec 12, Disc, 8/10". */
function savedSentence(body, title, entry, undoable) {
  const parts = []
  if (body.mode === 'seen_before') parts.push('seen before')
  else if (entry) parts.push(entryWhen(entry))
  if (body.mode !== 'seen_before' && body.where)
    parts.push(whereLabel(body.where))
  const rating = title?.rating ?? body.rating
  if (rating) parts.push(`${rating}/10`)
  const year = body.year ? ` (${body.year})` : ''
  const stays =
    undoable && body.rating
      ? ` Undo removes the entry. Rating ${body.rating}/10 stays on the film.`
      : ''
  const hidden =
    title?.is_public === true && title?.hidden_by_item === true
      ? ' It is public, but it stays hidden while its disc is private.'
      : ''
  return `Saved. ${body.title}${year}, ${parts.join(', ')}.${stays}${hidden}`
}

/**
 * Whether the picked film is public, as far as the page knows: a loaded log
 * row wins; else the search result's `is_public` (true or false is the
 * title's state; null is a film with no title yet, which the server creates
 * private, so Private). Undefined when nothing says (an older API answer):
 * the form then opens Private and always sends its choice.
 */
function knownPublic(row, film) {
  if (row) return row.title.is_public === true
  if (film.is_public === true || film.is_public === false) return film.is_public
  if (film.is_public === null) return false
  return undefined
}

/**
 * Film log (`/admin/watching/log`): search a film, pick it, say how it went.
 * Two steps in one reading column: "Find the film" collapses to a one-line
 * summary once a film is picked and "Log it" opens; the recent log sits under
 * them and the TMDB credit ends the page.
 */
export default function WatchLog() {
  const [query, setQuery] = useState('')
  const [answered, setSearch] = useState({
    for: '',
    status: 'idle',
    reason: null,
    results: [],
  })
  const [searchTries, setSearchTries] = useState(0)
  const [picked, setPicked] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [saved, setSaved] = useState(null)
  const [pendingTitles, setPendingTitles] = useState(() => new Set())
  const [changed, setChanged] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [entries, setEntries] = useState(null)
  const [logFailed, setLogFailed] = useState(false)
  const [logTries, setLogTries] = useState(0)
  const inputRef = useRef(null)
  const focusSearch = useRef(false)
  const recentRef = useRef(null)

  // The recent log.
  useEffect(() => {
    let live = true
    fetchLog()
      .then((list) => {
        if (!live) return
        setEntries(list)
        setLogFailed(false)
      })
      .catch(() => live && setLogFailed(true))
    return () => {
      live = false
    }
  }, [logTries])
  const reloadLog = () => setLogTries((n) => n + 1)

  // The search, after a pause in typing. A newer query cancels the older.
  useEffect(() => {
    const asked = query.trim()
    if (!asked) return undefined
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setSearch((old) => ({ ...old, for: null }))
      searchFilms(asked, controller.signal)
        .then((answer) =>
          setSearch({
            for: asked,
            status: answer.state,
            reason: answer.reason ?? null,
            results: answer.results ?? [],
          }),
        )
        .catch((error) => {
          if (error.name !== 'AbortError')
            setSearch({
              for: asked,
              status: 'failed',
              reason: null,
              results: [],
            })
        })
    }, SEARCH_PAUSE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, searchTries])

  // Back on the title field after Change, Cancel or a save.
  useEffect(() => {
    if (!picked && focusSearch.current) {
      focusSearch.current = false
      inputRef.current?.focus()
    }
  }, [picked])

  const lastLog = useCallback(
    (film) =>
      (entries ?? []).find((entry) => entry.title.tmdb_id === film.tmdb_id),
    [entries],
  )

  function pick(film) {
    setSaved(null)
    setChanged(null)
    setSaveError(null)
    setPicked(film)
  }

  function back() {
    focusSearch.current = true
    setSaveError(null)
    setPicked(null)
  }

  async function save(form) {
    const body = buildLogBody(picked, form)
    setSaving(true)
    setSaveError(null)
    try {
      const answer = await logWatch(body)
      // Undo only for a row this save inserted: a closed stop or a run-linked
      // watch would be lost or refused, and the rating stays either way.
      const undoable = Boolean(
        answer.created && answer.entry && !answer.entry.run_linked,
      )
      setChanged(null)
      setSaved({
        id: answer.entry?.id ?? null,
        undo: undoable,
        text: savedSentence(
          body,
          answer.title,
          answer.entry ?? undefined,
          undoable,
        ),
      })
      setQuery('')
      focusSearch.current = true
      setPicked(null)
      reloadLog()
    } catch (error) {
      setSaveError(error.message || ACTION_ERROR)
    } finally {
      setSaving(false)
    }
  }

  /** Deletes a watch (a row's Delete, or the saved line's Undo). */
  async function remove({ id }) {
    setActionError(null)
    try {
      await deleteWatch(id)
      setEntries((old) => old?.filter((row) => row.id !== id))
      setSaved((old) => (old?.id === id ? null : old))
      // The button that asked is gone: land on the search box, or the log.
      ;(inputRef.current ?? recentRef.current)?.focus()
    } catch (error) {
      setActionError(error.message || ACTION_ERROR)
    }
  }

  /** Makes a title public or private; every row of it follows the answer. */
  async function togglePublic(film, isPublic) {
    setActionError(null)
    setPendingTitles((old) => new Set(old).add(film.id))
    try {
      const answer = await setTitlePublic(film.id, isPublic)
      setEntries((old) =>
        old?.map((row) =>
          row.title.id === film.id
            ? {
                ...row,
                title: {
                  ...row.title,
                  is_public: answer.is_public,
                  hidden_by_item: answer.hidden_by_item === true,
                },
              }
            : row,
        ),
      )
      setSaved(null)
      setChanged(
        answer.is_public && answer.hidden_by_item
          ? `${film.title} is now public, but it stays hidden while its disc is private.`
          : answer.is_public
            ? `${film.title} is now public. It can take a few minutes to show on the Watched page.`
            : `${film.title} is now private. It can take a few minutes to leave the Watched page.`,
      )
    } catch (error) {
      setActionError(error.message || ACTION_ERROR)
    } finally {
      setPendingTitles((old) => {
        const next = new Set(old)
        next.delete(film.id)
        return next
      })
    }
  }

  // What the field shows: the last answer if it is for this query, else "loading".
  const search =
    !query.trim() || answered.for === query.trim()
      ? answered
      : { ...answered, status: 'loading' }
  const off = answered.status === 'not_configured'

  return (
    <div className={WRAP}>
      <AdminPageHeader
        title="Film log"
        description="search, pick, say how it went"
      />
      <div role="status">
        {!saved && changed && <p className={SAVED}>{changed}</p>}
        {saved && (
          <p className={SAVED}>
            <span>{saved.text}</span>
            {saved.undo && (
              <Button
                variant="link"
                size="sm"
                className="tap-tablet"
                onClick={() => remove({ id: saved.id })}
              >
                Undo
              </Button>
            )}
          </p>
        )}
      </div>
      {actionError && (
        <p className="admin-error" role="alert">
          {actionError}
        </p>
      )}
      <div className={STEPS}>
        {picked ? (
          <Panel
            title="Film"
            action={<span className={STEP_COUNT}>1 of 2</span>}
          >
            <div className={PICKED}>
              <FilmPoster film={picked} size="md" />
              <div className={GROW}>
                <p className={`m-0 ${FILM_TITLE}`}>{picked.title}</p>
                {picked.year && <p className={`m-0 ${MONO}`}>{picked.year}</p>}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="tap-tablet"
                onClick={back}
              >
                Change
              </Button>
            </div>
          </Panel>
        ) : (
          <Panel
            title="Find the film"
            action={<span className={STEP_COUNT}>1 of 2</span>}
          >
            <FilmSearch
              query={query}
              onQuery={setQuery}
              search={search}
              onRetry={() => setSearchTries((n) => n + 1)}
              onPick={pick}
              lastLog={lastLog}
              inputRef={inputRef}
            />
          </Panel>
        )}
        {picked ? (
          <Panel
            title="Log it"
            action={<span className={STEP_COUNT}>2 of 2</span>}
          >
            <LogForm
              saving={saving}
              error={saveError}
              onCancel={back}
              onSave={save}
              initialPublic={knownPublic(lastLog(picked), picked)}
              hiddenByDisc={
                lastLog(picked)?.title.is_public === true &&
                lastLog(picked)?.title.hidden_by_item === true
              }
            />
          </Panel>
        ) : (
          !off && (
            <section className={STEP_SHUT} aria-labelledby="watch-log-shut">
              <header className={STEP_SHUT_HEAD}>
                <h2 id="watch-log-shut" className={PANEL_TITLE}>
                  Log it
                </h2>
                <span className={STEP_COUNT}>
                  2 of 2, after you pick a film
                </span>
              </header>
            </section>
          )
        )}
      </div>
      <RecentLog
        entries={entries}
        failed={logFailed}
        onRetry={reloadLog}
        savedId={saved?.id ?? null}
        searchOff={off}
        onDelete={remove}
        onTogglePublic={togglePublic}
        pendingTitles={pendingTitles}
        headingRef={recentRef}
      />
      <TmdbCredit className={CREDIT} />
    </div>
  )
}
