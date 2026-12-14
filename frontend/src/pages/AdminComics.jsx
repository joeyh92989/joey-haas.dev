import { useCallback, useEffect, useRef, useState } from 'react'
import { cx } from '../lib/cx.js'
import {
  COMIC_ACTIONS,
  SHELF_ACTIONS_DANGER,
  SHELF_ACTIONS_ROW,
} from '../components/shelfClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { Link, useNavigate } from 'react-router'
import { SHELF_BAR_SEARCH } from '../components/shelfClasses.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import {
  HEAD_BULK,
  HEAD_GROUP,
  HEAD_LINK,
} from '../components/adminHomeClasses.js'
import CardActionsShell from '../components/CardActionsShell.jsx'
import ComicCardRun from '../components/ComicCardRun.jsx'
import ComicFigures from '../components/ComicFigures.jsx'
import EmptyState from '../components/EmptyState.jsx'
import FilterChips from '../components/FilterChips.jsx'
import ShelfControls from '../components/ShelfControls.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import ResultBar from '../components/ResultBar.jsx'
import ConfirmDelete from '../components/ConfirmDelete.jsx'
import ShelfConfirm from '../components/ShelfConfirm.jsx'
import { Button } from '../components/ui/button.jsx'
import { Input } from '../components/ui/input.jsx'
import {
  ACTION,
  ARMED,
  ARMED_NEUTRAL,
  CHECK_LABEL,
  SHELF_CHECKBOX,
  DANGER,
  PHONE_TARGET,
  TOGGLE,
} from '../components/adminShelfClasses.js'
import { catalogueNumbers } from '../lib/catalogue.js'
import { RunKey } from '../components/RunLanes.jsx'
import SortControl from '../components/SortControl.jsx'
import { publishAllDetail } from '../content/shelfPublish.js'
import { ACTION_ERROR, WAKING } from '../content/status.js'
import LoadState from '../components/LoadState.jsx'
import { spine } from '../content/spine.js'
import {
  DELETE_FAILED,
  REDO_FAILED,
  deletedLine,
} from '../content/shelfDelete.js'
import { apiFetch } from '../lib/api.js'
import {
  COMIC_SORTS,
  bookFigures,
  chipCounts,
  filterComics,
  kindSummary,
  publishersByCount,
  searchComics,
  sortComics,
  titleQualifiers,
} from '../lib/comics.js'
import {
  activeFilterCount,
  readShelfPref,
  writeShelfPref,
} from '../lib/shelf.js'
import {
  filterByTags,
  hasTagFilter,
  noTags,
  tagChipGroups,
} from '../lib/tags.js'
import { itemPath, itemRowPath } from '../lib/spinePaths.js'
import { useElapsed } from '../lib/useElapsed.js'
import { SLOW_LOAD_AFTER_S } from '../lib/waits.js'

const copy = spine.comics
// What the owner can filter comics by; Based on is shown, not filtered.
const FILTER_GROUPS = ['genre', 'form']
const PUBLISHERS_SHOWN = 3
const SORTS = copy.sorts.map((sort) => ({ ...sort, direction: 'asc' }))

/** Preference keys: the admin shelf's namespace, per page. */
const PREF = {
  chip: 'shelf.admin.comics.chip',
  sort: 'shelf.admin.comics.sort',
}

/** The chips the public page has, and the one only the owner can use. */
const ADMIN_CHIPS = [
  'following',
  'gaps',
  'unread',
  'want',
  'books',
  'issues',
  'private',
]

/** A stored preference, only when it is one of the values on offer. */
function storedPref(key, allowed, fallback) {
  const value = readShelfPref(key, fallback)
  return allowed.includes(value) ? value : fallback
}

/**
 * One admin item as the row the public comics page draws, so the card, the
 * lanes and the filters are the same code on both sides. `comic_run` is the
 * API's own summary of the run (`comics.row_run`).
 */
function asRow(item) {
  const run = item.comic_run ?? {}
  return {
    item_id: item.id,
    item_slug: item.slug,
    title: item.title,
    publisher: item.creator,
    year: item.year,
    cover_url: item.cover_url,
    status: item.status,
    // The run summary carries it once the API does; the public row has it.
    caught_up: Boolean(run.caught_up),
    rating: item.rating,
    following: Boolean(item.following),
    wanted: item.owned_format === 'none',
    ongoing: Boolean(run.ongoing),
    owned: run.owned ?? 0,
    released: run.released ?? 0,
    missing: run.missing ?? 0,
    run_state: run.state ?? null,
    segments: run.segments ?? [],
    read: run.read ?? 0,
    // Distinct read marks, the public figure's own definition (#333).
    issues_read: run.issues_read ?? 0,
    read_to: item.read_to,
    read_next: run.read_next ?? null,
    next_issue: null,
    is_public: item.is_public,
    external_id: item.external_id,
    external_source: item.external_source,
    tags: item.tags,
    // The title's kind and owned volumes, from the API's run summary: the
    // same words as the public shelf's card.
    kind: run.kind,
    volumes_owned: run.volumes_owned ?? 0,
    volume_numbers: run.volume_numbers ?? [],
    volumes_unnumbered: run.volumes_unnumbered ?? 0,
  }
}

/** The figures, over every series the owner holds. */
function figures(rows) {
  const held = rows.filter((row) => !row.wanted)
  const owned = held.reduce((sum, row) => sum + row.owned, 0)
  const read = held.reduce((sum, row) => sum + row.read, 0)
  return {
    series: held.length,
    complete: held.filter((row) => row.run_state === 'complete').length,
    gaps: held.filter((row) => row.run_state === 'gaps').length,
    owned,
    missing: held.reduce((sum, row) => sum + row.missing, 0),
    readPercent: owned > 0 ? Math.round((read / owned) * 100) : null,
    ...bookFigures(rows),
  }
}

/**
 * The card's owner controls, a sibling of its link: revealed on hover and
 * focus, or behind a "…" on touch (`CardActionsShell`, as the Games card).
 */
function ComicActions({ row, onFollow, onPublish, onDelete, onRedo }) {
  return (
    <CardActionsShell
      label={`Actions for ${row.title}`}
      focusSelector="button, a[href], input"
      className="comic-actions-shell"
    >
      <div className={`comic-actions ${COMIC_ACTIONS}`}>
        {row.external_source === 'comicvine' && (
          <Button
            variant="chip"
            size="chip"
            className={TOGGLE}
            aria-pressed={row.following}
            onClick={() => onFollow(row, !row.following)}
          >
            {adminCopy.comics.follow}
          </Button>
        )}
        <label className={CHECK_LABEL}>
          <input
            type="checkbox"
            className={SHELF_CHECKBOX}
            checked={row.is_public}
            aria-label={`Public: ${row.title}`}
            onChange={(event) => onPublish(row, event.target.checked)}
          />
          <span aria-hidden="true">{adminCopy.comics.isPublic}</span>
        </label>
        {row.is_public && (
          <Button
            variant="link"
            className={PHONE_TARGET}
            nativeButton={false}
            render={<Link to={itemRowPath(row)} />}
          >
            {row.missing > 0
              ? `Cover wall · ${row.missing} missing`
              : 'Cover wall'}
          </Button>
        )}
        <Button
          variant="link"
          className={PHONE_TARGET}
          nativeButton={false}
          render={<Link to={`/admin/shelf/comics/${row.item_id}`} />}
        >
          {adminCopy.comics.edit}
        </Button>
      </div>
      <div
        className={cx(
          'shelf-actions-row shelf-actions-danger',
          SHELF_ACTIONS_ROW,
          SHELF_ACTIONS_DANGER,
        )}
      >
        <ShelfConfirm
          mode="redo"
          ids={[row.item_id]}
          title={row.title}
          className={ACTION}
          armedClassName={ARMED}
          onConfirm={() => onRedo(row)}
        />
        <ShelfConfirm
          ids={[row.item_id]}
          title={row.title}
          className={DANGER}
          armedClassName={ARMED}
          onConfirm={() => onDelete(row)}
        />
      </div>
    </CardActionsShell>
  )
}

/**
 * The Comics list at /admin/shelf/comics, the admin twin of /shelf/comics
 * (shelf split, item 3): the public page's parts, built from the same
 * pieces, with the owner's controls on each card. One series is one row
 * here and on the public page, and a comic is on no Games list.
 *
 * It reads `GET /api/items`, which carries each series' run (`comic_run`).
 * The per-series sync state is not on that read (`issues_synced_on` is not
 * in `ItemOut`), so the card says nothing about it rather than guess; that
 * is written down for the comics sweep item (queue item 5).
 */
export default function AdminComics() {
  const navigate = useNavigate()
  const [notice, setNotice] = useState(null)
  const [items, setItems] = useState([])
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshResult, setRefreshResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [chip, setChip] = useState(() =>
    storedPref(PREF.chip, ['all', ...ADMIN_CHIPS], 'all'),
  )
  const [sort, setSort] = useState(() =>
    storedPref(PREF.sort, COMIC_SORTS, 'title'),
  )
  const [publisher, setPublisher] = useState(null)
  const [picked, setPicked] = useState(() => noTags('comic'))
  const [query, setQuery] = useState('')
  const searchField = useRef(null)
  const loadSeq = useRef(0)
  // After a delete, focus moves to the grid rather than falling to the body
  // (the Games page does the same).
  const listRef = useRef(null)
  const focusListNext = useRef(false)
  useEffect(() => {
    if (!focusListNext.current) return
    focusListNext.current = false
    listRef.current?.focus()
  }, [items])
  const waiting = status === 'loading'
  const seconds = useElapsed(waiting)

  const fetchItems = useCallback(async () => {
    try {
      const response = await apiFetch('/api/items')
      if (response.status === 401) return { status: 'unauthorized', items: [] }
      if (!response.ok) return { status: 'error', items: [] }
      return { status: 'ready', items: await response.json() }
    } catch {
      return { status: 'error', items: [] }
    }
  }, [])

  // Every write ends in a reload; only the newest may apply.
  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const result = await fetchItems()
    if (seq !== loadSeq.current) return
    setItems(result.items)
    setStatus(result.status)
  }, [fetchItems])

  // The first read goes through load() too, so a slow one can never overwrite
  // a newer reload; leaving the page invalidates whatever is in flight.
  useEffect(() => {
    load()
    const seq = loadSeq
    return () => {
      seq.current += 1
    }
  }, [load])

  /**
   * A write that reports its own failure in words and reloads on success.
   * Resolves true when it succeeded.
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
      // Busy until the reload lands, or a second click races it.
      await load()
      return true
    } catch {
      setError(ACTION_ERROR)
      return false
    } finally {
      setBusy(false)
    }
  }

  function setPublic(row, isPublic) {
    return write(
      () =>
        apiFetch(`/api/items/${row.item_id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_public: isPublic }),
        }),
      'Couldn’t change that series’ visibility.',
    )
  }

  /** Deletes one series (after its confirm) and says which one went. */
  async function removeSeries(row) {
    setNotice(null)
    // Set first: the reload inside `write` is what the focus effect waits for.
    focusListNext.current = true
    const done = await write(
      () => apiFetch(`/api/items/${row.item_id}`, { method: 'DELETE' }),
      DELETE_FAILED,
    )
    if (done) setNotice(deletedLine(row.title))
    else focusListNext.current = false
  }

  /** Sends a series back through Add and goes to the sitting it landed in. */
  async function redoSeries(row) {
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/items/${row.item_id}/redo`, {
        method: 'POST',
      })
      if (!response.ok) {
        setError(REDO_FAILED)
        return
      }
      const { sitting_id: sittingId } = await response.json()
      navigate(`/admin/collection/add/${sittingId}`)
    } catch {
      setError(ACTION_ERROR)
    }
  }

  function setFollowing(row, follow) {
    return write(
      () =>
        apiFetch(`/api/comics/${follow ? 'follow' : 'unfollow'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ external_id: row.external_id }),
        }),
      follow
        ? 'Couldn’t follow that series.'
        : 'Couldn’t unfollow that series.',
    )
  }

  /**
   * Publishes or hides every comic series in one request, by id: the bulk
   * route would otherwise take every type. Publishing asks first, inline (ConfirmDelete on its button).
   */
  async function setAllVisibility(isPublic) {
    await write(
      () =>
        apiFetch('/api/items/visibility', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            is_public: isPublic,
            ids: rows.map((row) => row.item_id),
          }),
        }),
      'Couldn’t change visibility.',
    )
  }

  async function refreshMetadata() {
    setError(null)
    setRefreshResult(null)
    setRefreshing(true)
    try {
      const response = await apiFetch(
        '/api/items/refresh-metadata/bulk?type=comic',
        { method: 'POST' },
      )
      if (!response.ok) {
        setError('Couldn’t refresh comic metadata.')
        return
      }
      setRefreshResult(await response.json())
      await load()
    } catch {
      setError(ACTION_ERROR)
    } finally {
      setRefreshing(false)
    }
  }

  const rows = items.filter((item) => item.type === 'comic').map(asRow)
  const publicCount = rows.filter((row) => row.is_public).length
  const ready = status === 'ready' && rows.length > 0

  const header = (
    <AdminPageHeader
      title={copy.title}
      description={
        ready ? `${publicCount} of ${rows.length} public` : undefined
      }
    >
      <div className={HEAD_GROUP}>
        <Link className={HEAD_LINK} to={copy.path}>
          View {copy.path} <span aria-hidden="true">↗</span>
        </Link>
        <Button
          variant="outline"
          size="sm"
          className={PHONE_TARGET}
          nativeButton={false}
          render={<Link to="/admin/collection/add" />}
        >
          {adminCopy.comics.addComics}
        </Button>
      </div>
      {ready && (
        <>
          <div
            className={HEAD_BULK}
            role="group"
            aria-label={adminCopy.comics.bulkActions}
          >
            <ConfirmDelete
              className={ACTION}
              armedClassName={ARMED_NEUTRAL}
              label={`Publish all ${rows.length}`}
              subject={`${rows.length} comic series`}
              name={`Publish all ${rows.length}`}
              confirmLabel="Yes, publish"
              detail={publishAllDetail(
                rows.length,
                'comic series',
                'comic series',
              )}
              disabled={busy || publicCount === rows.length}
              onConfirm={() => setAllVisibility(true)}
            />
            <Button
              variant="outline"
              size="sm"
              className={PHONE_TARGET}
              disabled={busy || publicCount === 0}
              onClick={() => setAllVisibility(false)}
            >
              {adminCopy.comics.hideAll}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={PHONE_TARGET}
              disabled={refreshing}
              onClick={refreshMetadata}
            >
              {refreshing
                ? adminCopy.comics.refreshing
                : adminCopy.comics.refreshMetadata}
            </Button>
          </div>
        </>
      )}
    </AdminPageHeader>
  )

  if (status === 'unauthorized') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          {adminCopy.comics.notSignedIn}{' '}
          <Link to="/admin">{adminCopy.comics.goToAdmin}</Link>.
        </p>
      </section>
    )
  }
  if (status === 'error') {
    return (
      <section>
        {header}
        <LoadState
          failed
          onRetry={() => {
            setStatus('loading')
            load()
          }}
        />
      </section>
    )
  }
  if (waiting) {
    return (
      <section>
        {header}
        <p className="muted" role="status">
          {seconds >= SLOW_LOAD_AFTER_S ? WAKING : 'Loading…'}
        </p>
      </section>
    )
  }
  if (rows.length === 0) {
    return (
      <section>
        {header}
        <EmptyState title={copy.empty} />
      </section>
    )
  }

  const fig = figures(rows)
  const counts = {
    ...chipCounts(rows),
    private: rows.filter((row) => !row.is_public).length,
  }
  const visibleRows = sortComics(
    filterByTags(
      searchComics(
        chip === 'private'
          ? rows.filter((row) => !row.is_public)
          : filterComics(rows, chip, null),
        query,
      ).filter((row) => publisher == null || row.publisher === publisher),
      'comic',
      picked,
    ),
    sort,
  )
  const filtered =
    query.trim() !== '' ||
    chip !== 'all' ||
    publisher !== null ||
    hasTagFilter('comic', picked)
  // Numbered over every series, private included, so a filter never
  // renumbers; a number here can differ from the same series' public one.
  const numbers = catalogueNumbers(rows, (row) => row.item_id)
  // The public page's card parity: same-title series carry what tells them
  // apart, and a grid with volume or single-book lines reserves them.
  const qualifiers = titleQualifiers(rows)
  const reserve = rows.some((row) => {
    const { kind, volumes } = kindSummary(row)
    return volumes || kind === 'single_book'
  })
  const publishers = publishersByCount(rows)
  const publisherOptions =
    publisher && !publishers.some((entry) => entry.publisher === publisher)
      ? [...publishers, { publisher, count: 0 }]
      : publishers
  const selection = { show: chip === 'all' ? null : chip, publisher, ...picked }
  const groups = [
    {
      key: 'show',
      label: copy.groupShow,
      options: ADMIN_CHIPS.map((value) => ({
        value,
        label: copy.chips[value],
        count: counts[value],
      })),
    },
    // Based on is shown on a card's page, not filtered, as on the public page.
    ...tagChipGroups('comic', rows).filter(({ key }) =>
      FILTER_GROUPS.includes(key),
    ),
    {
      key: 'publisher',
      label: copy.chips.publisher,
      limit: PUBLISHERS_SHOWN,
      options: publisherOptions.map((entry) => ({
        value: entry.publisher,
        label: entry.publisher,
        count: entry.count,
      })),
    },
  ]

  function changeFilters(next) {
    const show = next.show ?? 'all'
    if (show !== chip) {
      setChip(show)
      writeShelfPref(PREF.chip, show)
    }
    setPublisher(next.publisher ?? null)
    setPicked(
      Object.fromEntries(FILTER_GROUPS.map((key) => [key, next[key] ?? null])),
    )
  }

  function clearAll() {
    changeFilters({})
    setQuery('')
    // Clear filters unmounts itself; focus would fall to the body.
    searchField.current?.focus()
  }

  return (
    <section>
      {header}

      {notice && <p role="status">{notice}</p>}

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {refreshResult && (
        <p className="muted" role="status">
          {`Updated ${refreshResult.updated} · skipped ${refreshResult.skipped} · failed ${refreshResult.failed}`}
        </p>
      )}

      <ComicFigures
        label="Comic totals"
        series={fig.series}
        complete={fig.complete}
        gaps={fig.gaps}
        issues={fig.owned}
        missing={fig.missing}
        readPercent={fig.readPercent}
        books={fig.books}
        volumesMissing={fig.volumesMissing}
        issuesRead={fig.issuesRead}
        hasLine={fig.hasLine}
      />

      <ShelfControls
        search={
          <label className={SHELF_BAR_SEARCH}>
            <span className="visually-hidden">{copy.search}</span>
            <Input
              ref={searchField}
              type="search"
              placeholder={copy.search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        }
        activeCount={activeFilterCount(selection)}
        filters={
          <FilterChips
            labelled
            groups={groups}
            value={selection}
            onChange={changeFilters}
          />
        }
        sort={
          <SortControl
            value={sort}
            direction="asc"
            seed={0}
            onChange={({ value }) => {
              setSort(value)
              writeShelfPref(PREF.sort, value)
            }}
            onShuffle={() => {}}
            sorts={SORTS}
            directional={false}
            select
            hideLabel
          />
        }
      />

      <ResultBar
        shown={visibleRows.length}
        total={rows.length}
        filtered={filtered}
        noun={copy.noun}
        plural={copy.nounPlural}
        onClear={clearAll}
      >
        <RunKey />
      </ResultBar>

      <div
        className="collection-list focus:outline-none"
        ref={listRef}
        tabIndex={-1}
      >
        {visibleRows.length === 0 ? (
          <EmptyState title={copy.noMatch} />
        ) : (
          <PosterGrid
            items={visibleRows.map((row) => ({
              id: row.item_id,
              slug: row.item_slug,
              type: 'comic',
              title: row.title,
              year: row.year,
              creator: row.publisher,
              cover_url: row.cover_url,
              status: row.status,
              caught_up: row.caught_up,
              rating: row.rating,
              is_public: row.is_public,
              row,
            }))}
            size="comfortable"
            layout="records"
            renderCard={(item) => (
              <PosterCard
                item={item}
                to={
                  item.is_public
                    ? itemPath(item)
                    : `/admin/shelf/comics/${item.id}`
                }
                number={numbers.get(item.id)}
                stacked
                run={<ComicCardRun row={item.row} reserve={reserve} />}
                qualifier={
                  qualifiers.size > 0
                    ? (qualifiers.get(item.row.item_id) ?? '')
                    : undefined
                }
                statusLabels={{ ...copy.status, caughtUp: copy.caughtUp }}
                actions={() => (
                  <ComicActions
                    row={item.row}
                    onFollow={setFollowing}
                    onPublish={setPublic}
                    onDelete={removeSeries}
                    onRedo={redoSeries}
                  />
                )}
              />
            )}
          />
        )}
      </div>
    </section>
  )
}
