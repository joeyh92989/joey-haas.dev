import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { ITEM_COVER_CELL } from '../components/adminPageClasses.js'
import { Link, useLocation, useNavigate } from 'react-router'
import { SHELF_BAR_SEARCH } from '../components/shelfClasses.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import {
  HEAD_BULK,
  HEAD_GROUP,
  HEAD_LINK,
} from '../components/adminHomeClasses.js'
import CoverImage from '../components/CoverImage.jsx'
import CoverKey from '../components/CoverKey.jsx'
import EmptyState from '../components/EmptyState.jsx'
import AddSection from '../components/intake/AddSection.jsx'
import ItemForm, {
  EMPTY_COMIC_FIELDS,
  FORMAT_OPTIONS,
  PLATFORM_OPTIONS,
} from '../components/ItemForm.jsx'
import MetadataPicker from '../components/MetadataPicker.jsx'
import PosterCard from '../components/PosterCard.jsx'
import NowPlaying from '../components/NowPlaying.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import ResultBar from '../components/ResultBar.jsx'
import ShelfCardActions from '../components/ShelfCardActions.jsx'
import ConfirmDelete from '../components/ConfirmDelete.jsx'
import ShelfConfirm from '../components/ShelfConfirm.jsx'
import ShelfToolbar from '../components/ShelfToolbar.jsx'
import { Button } from '../components/ui/button.jsx'
import { Input } from '../components/ui/input.jsx'
import {
  ACTION,
  ARMED,
  ARMED_NEUTRAL,
  DANGER,
  PHONE_TARGET,
  SELECT,
  TOGGLE,
} from '../components/adminShelfClasses.js'
import WrapUpSheet from '../components/WrapUpSheet.jsx'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import { apiFetch, errorMessage } from '../lib/api.js'
import { catalogueNumbers } from '../lib/catalogue.js'
import { comicPayload } from '../lib/comics.js'
import { finishedIn } from '../lib/dashboard.js'
import { ownerYear } from '../lib/formatDate.js'
import { adminCopy } from '../content/adminCopy.js'
import { tagMoreLabels } from '../content/tags.js'
import {
  filterByTags,
  hasTagFilter,
  MAX_SHARE,
  noTags,
  tagChipGroups,
} from '../lib/tags.js'
import {
  countBy,
  filterItems,
  isDimmable,
  NO_FILTER,
  platformGroup,
  readShelfPref,
  searchItems,
  sortItems,
  STATUS_LABEL,
  STATUS_ORDER,
  writeShelfPref,
} from '../lib/shelf.js'
import {
  isWrapUp,
  pinPath,
  setStatus as postStatus,
  statusMoves,
} from '../lib/statusMoves.js'
import { FavoritesRow } from '../components/ShelfOverview.jsx'
import { gamesPath, itemPath } from '../lib/spinePaths.js'
import { publishAllDetail } from '../content/shelfPublish.js'
import { ACTION_ERROR, WAKING } from '../content/status.js'
import LoadState from '../components/LoadState.jsx'
import { spine } from '../content/spine.js'
import {
  DELETE_FAILED,
  DELETE_MANY_FAILED,
  REDO_FAILED,
  deletedLine,
  deletedManyLine,
} from '../content/shelfDelete.js'
import {
  FULL_ADD_FORM,
  ITEM_TABLE,
  ITEM_TABLE_WRAP,
} from '../components/adminFormClasses.js'

/** The empty selection: the shelf's filters and one null per tag group. */
// The bulk bar's labels: the words beside their selects.
const BULK_LABEL =
  'flex items-center gap-2 text-[0.8125rem] text-muted-foreground'

const NO_GAME_FILTER = { ...NO_FILTER, ...noTags('game') }
/** Play style has the most tags, so its chips sit behind More… past eight. */
const TAG_LIMITS = { play_style: 8 }

const VIEWS = ['shelf', 'list']
const SIZES = ['comfortable', 'compact']

/** The favourites row's size; the API refuses a fifth (see shelf/commit.py). */
const FAVORITES_LIMIT = 4
const FAVORITES_FULL = `You already have ${FAVORITES_LIMIT} favorites. Remove one first.`

/**
 * The refusal when four favourites are set. A favourite that isn't a game
 * (a comic) holds a slot the games row doesn't show, so it is named.
 */
function favoritesFullMessage(others) {
  if (others.length === 0) return FAVORITES_FULL
  const names = others.map((item) => `“${item.title}”`).join(', ')
  return `${FAVORITES_FULL} ${names} ${others.length === 1 ? 'is a favorite' : 'are favorites'} outside Games.`
}

/** Below this many rated or favourited items, the shelf asks for ratings. */
const NUDGE_BELOW = 5

// This page lists games; the bulk refresh here covers the same type
// (items.BULK_REFRESH_SOURCES). Comics have the same button on their page.
const REFRESH_TYPE = 'game'

/**
 * The shelf's headline figures, computed from the admin rows: NULL
 * owned_format is owned, and only an explicit `none` is the want list.
 */
function heroFigures(items) {
  return {
    owned: items.filter((item) => item.owned_format !== 'none').length,
    finished: items.filter((item) => item.status === 'finished').length,
    finishedThisYear: finishedIn(items, ownerYear()),
  }
}

/** The games' three headline figures, as the admin's stat tiles. */
function HeroTiles({ owned, finished, finishedThisYear }) {
  const year = ownerYear()
  const fig = spine.games.figures
  return (
    <StatTiles label="Game totals">
      <StatTile label={fig.owned} value={owned} />
      <StatTile
        label={fig.finished}
        value={finished}
        detail={
          owned > 0
            ? fig.finishedShare(Math.round((finished / owned) * 100))
            : null
        }
      />
      <StatTile label={fig.finishedIn(year)} value={finishedThisYear} />
    </StatTiles>
  )
}

/** The nudge's sentence, counted live from the rows. */
function nudgeText(unrated) {
  const noun = unrated.every((item) => item.type === 'game') ? 'game' : 'item'
  const subject =
    unrated.length === 1
      ? `1 finished ${noun} has`
      : `${unrated.length} finished ${noun}s have`
  return `${subject} no rating. Rating them is what makes Play next work.`
}

const EMPTY_FORM = {
  type: 'game',
  title: '',
  status: 'backlog',
  rating: '',
  year: '',
  owned_format: '',
  external_source: null,
  external_id: null,
  ...EMPTY_COMIC_FIELDS,
}

/**
 * The Games list at /admin/shelf/games, the admin twin of /shelf/games
 * (shelf split, item 3): the public page's parts with the owner's controls.
 * Admin-only, like everything under /admin. Comics have their own twin,
 * AdminComics; this page lists games only, so a comic is on one list.
 *
 * Both the API and the database sleep when idle — Render after fifteen minutes,
 * Neon after five — so a first load can wake two services. The slow message
 * exists so that reads as slow rather than broken.
 */
export default function AdminCollection() {
  const [allItems, setItems] = useState([])
  // The API lists every type; this page keeps the games.
  const items = useMemo(
    () => allItems.filter((item) => item.type === 'game'),
    [allItems],
  )
  const [query, setQuery] = useState('')
  const searchField = useRef(null)
  const [status, setStatus] = useState('loading')
  const [slow, setSlow] = useState(false)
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
  const queryClient = useQueryClient()
  const [bulkBusy, setBulkBusy] = useState(false)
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
  // The type being refreshed ('game', 'comic', 'movie'), or null.
  const [refreshing, setRefreshing] = useState(null)
  const [refreshResult, setRefreshResult] = useState(null)
  // The line after a delete: "Deleted “X”."
  const [notice, setNotice] = useState(null)

  /**
   * Fetches the collection and returns what the UI should show.
   *
   * Deliberately returns rather than setting state, so the effect below can
   * apply the result in a promise continuation. Setting state synchronously
   * from an effect body is what react-hooks/set-state-in-effect forbids.
   */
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

  // Every save ends in a reload, and two quick saves overlap: only the
  // newest reload may apply, or an older list overwrites a newer one.
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const result = await fetchItems()
    if (seq !== loadSeq.current) return
    setItems(result.items)
    setStatus(result.status)
  }, [fetchItems])

  useEffect(() => {
    // Both the API and the database sleep when idle, so a first load can wake
    // two services. Without this the page looks broken rather than slow.
    const timer = setTimeout(() => setSlow(true), 3000)
    const seq = loadSeq

    // The mount read goes through load(), so a newer reload outranks it, and
    // leaving the page invalidates whatever is still in flight.
    load().finally(() => clearTimeout(timer))

    return () => {
      clearTimeout(timer)
      seq.current += 1
    }
  }, [load])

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
      await load()
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.items })
    } catch {
      setError(ACTION_ERROR)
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
      setError(ACTION_ERROR)
      return
    }
    await load()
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
      setError(ACTION_ERROR)
      return
    }
    await load()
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

  /** The sheet saved: the shelf reloads; a failed rating is said. */
  async function wrapDone({ ratingFailed }) {
    setWrap(null)
    if (ratingFailed) setError(spine.next.tonight.sheet.ratingFailed)
    await load()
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
      setError(ACTION_ERROR)
      return
    }
    await load()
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
  async function setAllVisibility(isPublic) {
    setError(null)
    setBulkBusy(true)
    try {
      const response = await apiFetch('/api/items/visibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Only this page's rows: comics have their own list and their own say.
        body: JSON.stringify({
          is_public: isPublic,
          ids: items.map((item) => item.id),
        }),
      })
      if (!response.ok) {
        setError('Couldn’t change visibility.')
        return
      }
      await load()
    } catch {
      setError(ACTION_ERROR)
    } finally {
      setBulkBusy(false)
    }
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
      await load()
    } catch {
      setError(ACTION_ERROR)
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
      await load()
    } catch {
      setError(ACTION_ERROR)
    } finally {
      setRefreshing(null)
    }
  }

  /** Deletes one row (after its confirm) and says which one went. */
  async function removeItem(item) {
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/items/${item.id}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        setError(DELETE_FAILED)
        return
      }
    } catch {
      setError(ACTION_ERROR)
      return
    }
    setSelected((current) => {
      if (!current.has(item.id)) return current
      const next = new Set(current)
      next.delete(item.id)
      return next
    })
    setNotice(deletedLine(item.title))
    // The row is gone, and so is the button that had focus: park it on the
    // list once the new rows are drawn.
    focusListNext.current = true
    await load()
  }

  /**
   * Deletes the rows the confirm named, in one request, all or nothing.
   * `ids` are the ones armed, never whatever is selected by now.
   */
  async function removeSelected(ids) {
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch('/api/items/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      if (!response.ok) {
        setError(`${DELETE_MANY_FAILED} ${await errorMessage(response)}`)
        return
      }
      const { deleted } = await response.json()
      setNotice(deletedManyLine(deleted))
    } catch {
      setError(ACTION_ERROR)
      return
    }
    // The selection clears on success and stays on failure, like bulk set.
    setSelected((current) => {
      const next = new Set(current)
      for (const id of ids) next.delete(id)
      return next
    })
    focusListNext.current = true
    await load()
  }

  /**
   * Sends a row back through Add: it is removed and comes back as one entry
   * in a sitting, ready to match again. Goes to that sitting.
   */
  async function redoItem(item) {
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/items/${item.id}/redo`, {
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

  const publicCount = items.filter((item) => item.is_public).length

  /** The shelf view: the public shelf's components, with admin controls. */
  function renderShelf() {
    const rows = items.map((item) => ({
      ...item,
      wanted: item.owned_format === 'none',
    }))
    const statusCounts = countBy(rows, 'status')
    const unrated = rows.filter(
      (item) => item.status === 'finished' && item.rating == null,
    )
    const engaged = rows.filter(
      (item) => item.rating != null || item.favorite,
    ).length
    // The API's cap counts favourites of every type, not just these games.
    const allFavorites = allItems.filter((item) => item.favorite)
    const favoritesFull = allFavorites.length >= FAVORITES_LIMIT
    const favoritesFullText = favoritesFullMessage(
      allFavorites.filter((item) => item.type !== 'game'),
    )
    const showNudge =
      !nudgeDismissed && engaged < NUDGE_BELOW && unrated.length > 0
    const visible = sortItems(
      filterByTags(
        filterItems(searchItems(rows, query), filters),
        'game',
        filters,
      ),
      sort.value,
      sort.direction,
      seed,
    )
    const filtered =
      query.trim() !== '' ||
      Object.keys(NO_FILTER).some((key) => filters[key] !== NO_FILTER[key]) ||
      hasTagFilter('game', filters)
    const privateCount = rows.filter((item) => !item.is_public).length
    // Numbered over every row, private included, so a filter never renumbers.
    // These count titles the public list does not show, so a number here can
    // differ from the same title's number on /shelf/games.
    const numbers = catalogueNumbers(rows)
    function clearAll() {
      setFilters(NO_GAME_FILTER)
      setQuery('')
      // Clear filters unmounts itself; focus would fall to the body.
      searchField.current?.focus()
    }
    const linkFor = (item) =>
      item.is_public ? itemPath(item) : `/admin/collection/${item.id}`

    return (
      <>
        <HeroTiles {...heroFigures(rows)} />

        <NowPlaying
          items={rows}
          linkFor={(item) => `/admin/collection/${item.id}`}
          onWrapUp={openWrapUp}
        />

        <FavoritesRow items={rows} linkFor={linkFor} placeholders />

        {showNudge && (
          <div
            className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-card p-4"
            role="note"
          >
            <p className="m-0 flex-[1_1_16rem]">{nudgeText(unrated)}</p>
            <Button
              variant="outline"
              size="sm"
              className={PHONE_TARGET}
              onClick={() => setFilters({ ...NO_GAME_FILTER, unrated: true })}
            >
              {adminCopy.collection.showThem}
            </Button>
            <Button
              variant="link"
              className={PHONE_TARGET}
              onClick={() => setNudgeDismissed(true)}
            >
              {adminCopy.collection.dismiss}
            </Button>
          </div>
        )}

        <ShelfToolbar
          labelled
          search={
            <label className={SHELF_BAR_SEARCH}>
              <span className="visually-hidden">{spine.games.search}</span>
              <Input
                ref={searchField}
                type="search"
                placeholder={spine.games.search}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          }
          groups={[
            {
              key: 'status',
              label: 'Status',
              options: STATUS_ORDER.map((value) => ({
                value,
                label: STATUS_LABEL[value],
                count: statusCounts[value] ?? 0,
              })),
            },
            // Counted over the rows this page shows, private included.
            ...tagChipGroups('game', rows, {
              maxShare: MAX_SHARE,
              limit: TAG_LIMITS,
              selected: filters,
              moreLabel: tagMoreLabels,
            }),
            ...[platformGroup(rows)].filter(Boolean),
          ]}
          toggles={[
            {
              key: 'wanted',
              label: 'Want',
              count: rows.filter((item) => item.wanted).length,
            },
            {
              key: 'unrated',
              label: 'Finished, unrated',
              count: unrated.length,
            },
            { key: 'private', label: 'Private', count: privateCount },
          ]}
          filters={filters}
          onFiltersChange={setFilters}
          sort={sort}
          onSortChange={setSort}
          seed={seed}
          onShuffle={() => setSeed((current) => current + 1)}
          size={size}
          onSizeChange={changeSize}
          dim={dim}
          onDimChange={changeDim}
        />

        <ResultBar
          shown={visible.length}
          total={rows.length}
          filtered={filtered}
          noun={spine.games.noun}
          onClear={clearAll}
        >
          <CoverKey />
        </ResultBar>

        {visible.length === 0 ? (
          <EmptyState title={spine.games.noMatch} />
        ) : (
          <PosterGrid
            items={visible}
            size={size}
            layout="records"
            renderCard={(item) => (
              <PosterCard
                item={item}
                to={linkFor(item)}
                number={numbers.get(item.id)}
                dimmed={dim && isDimmable(item)}
                actions={(row) => (
                  <ShelfCardActions
                    item={row}
                    favoritesFull={favoritesFull}
                    onRate={(target, rating) =>
                      patchItem(target.id, { rating })
                    }
                    onFavorite={(target, favorite) => {
                      // Refused here without a round trip; the server
                      // enforces the same rule for every other path.
                      if (favorite && favoritesFull) {
                        setError(favoritesFullText)
                        return
                      }
                      patchItem(target.id, { favorite })
                    }}
                    onStatus={updateStatus}
                    onPublish={(target, isPublic) =>
                      updateVisibility(target.id, isPublic)
                    }
                    onPin={pinItem}
                    onDelete={removeItem}
                    onRedo={redoItem}
                  />
                )}
              />
            )}
          />
        )}
      </>
    )
  }

  // One header for every state. The bulk controls join it once there are
  // rows: the counts are the point, since publishing a whole collection
  // should be a deliberate act, not an unlabelled button.
  const ready = status === 'ready' && items.length > 0
  const header = (
    <AdminPageHeader
      title={adminCopy.collection.gamesTitle}
      description={
        ready ? `${publicCount} of ${items.length} public` : undefined
      }
    >
      <div className={HEAD_GROUP}>
        <Link className={HEAD_LINK} to={gamesPath()}>
          View {gamesPath()} <span aria-hidden="true">↗</span>
        </Link>
        <Button
          variant="outline"
          size="sm"
          className={PHONE_TARGET}
          nativeButton={false}
          render={<Link to="/admin/collection/add" />}
        >
          {adminCopy.collection.addGames}
        </Button>
      </div>
      {ready && (
        <>
          <div
            className={HEAD_BULK}
            role="group"
            aria-label={adminCopy.collection.bulkActions}
          >
            <ConfirmDelete
              className={ACTION}
              armedClassName={ARMED_NEUTRAL}
              label={`Publish all ${items.length}`}
              subject={`${items.length} games`}
              name={`Publish all ${items.length}`}
              confirmLabel="Yes, publish"
              detail={publishAllDetail(items.length, 'game')}
              disabled={bulkBusy || publicCount === items.length}
              onConfirm={() => setAllVisibility(true)}
            />
            <Button
              variant="outline"
              size="sm"
              className={PHONE_TARGET}
              disabled={bulkBusy || publicCount === 0}
              onClick={() => setAllVisibility(false)}
            >
              {adminCopy.collection.hideAll}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={PHONE_TARGET}
              disabled={refreshing !== null}
              onClick={() => refreshMetadata(REFRESH_TYPE)}
            >
              {refreshing === REFRESH_TYPE
                ? 'Refreshing…'
                : `Refresh ${REFRESH_TYPE} metadata`}
            </Button>
          </div>
          <div
            className={HEAD_GROUP}
            role="group"
            aria-label={adminCopy.collection.view}
          >
            {[
              ['shelf', 'Shelf'],
              ['list', 'List'],
            ].map(([value, label]) => (
              <Button
                key={value}
                variant="chip"
                size="chip"
                className={TOGGLE}
                aria-pressed={view === value}
                onClick={() => changeView(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </>
      )}
    </AdminPageHeader>
  )

  if (status === 'loading') {
    return (
      <section>
        {header}
        <p className="muted" role="status">
          {slow ? WAKING : 'Loading…'}
        </p>
      </section>
    )
  }

  if (status === 'unauthorized') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          {adminCopy.collection.notSignedIn}{' '}
          <Link to="/admin">{adminCopy.collection.goToAdmin}</Link>.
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

  return (
    <section>
      {header}

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      {notice && <p role="status">{notice}</p>}

      {savedItem && (
        <p role="status">
          {adminCopy.collection.savedItem(savedItem.title)}
          {savedItem.id && (
            <>
              {' '}
              <Link to={`/admin/collection/${savedItem.id}`}>
                {adminCopy.collection.openItem}
              </Link>
            </>
          )}
        </p>
      )}

      {savedComic && (
        <p role="status">
          Saved “{savedComic}”. Comics show on{' '}
          <Link to="/admin/shelf/comics">
            {adminCopy.collection.comicsPage}
          </Link>
          {adminCopy.collection.notHere}
        </p>
      )}

      <AddSection area="shelf" onAdded={load}>
        <WrapUpSheet
          subject={wrap}
          onClose={() => setWrap(null)}
          onDone={wrapDone}
        />

        <details
          className={`full-add-form ${FULL_ADD_FORM}`}
          ref={fullFormRef}
          open={fullOpen}
          onToggle={(event) => setFullOpen(event.currentTarget.open)}
        >
          <summary>{adminCopy.collection.addWithFullForm}</summary>

          <MetadataPicker type={form.type} onSelect={applyCandidate} />

          <ItemForm
            value={form}
            onChange={setForm}
            onSubmit={addItem}
            busy={saving}
            linkedSource={form.external_source}
            onClearLink={clearLink}
          />
        </details>

        <div
          className="collection-list focus:outline-none"
          ref={listRef}
          tabIndex={-1}
        >
          {items.length === 0 ? (
            <EmptyState title={spine.games.empty} />
          ) : (
            <>
              {refreshResult && (
                <p className="muted" role="status">
                  {`Updated ${refreshResult.updated} · skipped ${refreshResult.skipped} · failed ${refreshResult.failed}`}
                </p>
              )}

              {view === 'shelf' ? (
                renderShelf()
              ) : (
                <div className={`item-table-wrap ${ITEM_TABLE_WRAP}`}>
                  {selected.size > 0 && (
                    <div
                      className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border bg-card px-4 py-2"
                      role="group"
                      aria-label={adminCopy.collection.selectedItems}
                    >
                      <span>{selected.size} selected</span>
                      <label className={BULK_LABEL}>
                        {adminCopy.collection.setPlatform}
                        <select
                          className={SELECT}
                          value={bulkPlatform}
                          onChange={(event) =>
                            setBulkPlatform(event.target.value)
                          }
                        >
                          <option value="">
                            {adminCopy.collection.unchanged}
                          </option>
                          {PLATFORM_OPTIONS.map(([id, name]) => (
                            <option key={id} value={id}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={BULK_LABEL}>
                        {adminCopy.collection.setFormat}
                        <select
                          className={SELECT}
                          value={bulkFormat}
                          onChange={(event) =>
                            setBulkFormat(event.target.value)
                          }
                        >
                          <option value="">
                            {adminCopy.collection.unchanged}
                          </option>
                          {FORMAT_OPTIONS.map(([format, label]) => (
                            <option key={format} value={format}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Button
                        variant="outline"
                        size="sm"
                        className={PHONE_TARGET}
                        disabled={
                          bulkBusy || (bulkPlatform === '' && bulkFormat === '')
                        }
                        onClick={applyBulkSet}
                      >
                        {adminCopy.collection.apply}
                      </Button>
                      <ShelfConfirm
                        key={[...selected].sort().join(',')}
                        many
                        ids={[...selected]}
                        title={`${selected.size} ${selected.size === 1 ? 'item' : 'items'}`}
                        label={`Delete ${selected.size}`}
                        className={DANGER}
                        armedClassName={ARMED}
                        onConfirm={removeSelected}
                      />
                    </div>
                  )}
                  <table className={`item-table ${ITEM_TABLE}`}>
                    <thead>
                      <tr>
                        <th>
                          <input
                            type="checkbox"
                            aria-label={adminCopy.collection.selectAll}
                            checked={
                              items.length > 0 && selected.size === items.length
                            }
                            onChange={toggleAll}
                          />
                        </th>
                        <th>
                          <span className="visually-hidden">
                            {adminCopy.collection.cover}
                          </span>
                        </th>
                        <th>{adminCopy.collection.type}</th>
                        <th>{adminCopy.collection.title}</th>
                        <th>{adminCopy.collection.platform}</th>
                        <th>{adminCopy.collection.status}</th>
                        <th>{adminCopy.collection.rating}</th>
                        <th>{adminCopy.collection.isPublic}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${item.title}`}
                              checked={selected.has(item.id)}
                              onChange={() => toggleSelected(item.id)}
                            />
                          </td>
                          <td className={`item-cover-cell ${ITEM_COVER_CELL}`}>
                            <CoverImage src={item.cover_url} type={item.type} />
                          </td>
                          <td>{item.type}</td>
                          <td>
                            {/* The row links to the detail view: a wrong match is
                          fixed there, not here. */}
                            <Link to={`/admin/collection/${item.id}`}>
                              {item.title}
                            </Link>
                          </td>
                          <td>{item.platform ?? '—'}</td>
                          <td>
                            <select
                              aria-label={`Status for ${item.title}`}
                              value={item.status}
                              onChange={(event) =>
                                updateStatus(item, event.target.value)
                              }
                            >
                              {statusMoves(item).map((entry) => (
                                <option key={entry.status} value={entry.status}>
                                  {entry.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>{item.rating ?? '—'}</td>
                          <td>
                            <input
                              type="checkbox"
                              checked={item.is_public}
                              aria-label={`Public: ${item.title}`}
                              onChange={(event) =>
                                updateVisibility(item.id, event.target.checked)
                              }
                            />
                          </td>
                          <td>
                            <ShelfConfirm
                              ids={[item.id]}
                              title={item.title}
                              onConfirm={() => removeItem(item)}
                            />
                            <ShelfConfirm
                              mode="redo"
                              ids={[item.id]}
                              title={item.title}
                              onConfirm={() => redoItem(item)}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </AddSection>
    </section>
  )
}
