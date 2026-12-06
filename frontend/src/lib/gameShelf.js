/**
 * The games shelf as the game page needs it: the grid's games (read the way
 * the Games page reads them, snapshot first), the neighbours of one game in a
 * `from` list, and which chips of the Facts rail lead to a list that narrows.
 */
import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from './api.js'
import { platformGroup } from './shelf.js'
import { MAX_SHARE, tagChipGroups } from './tags.js'
import { isListFrom, listFromState, listSlugOf, readFrom } from './shelfFrom.js'
import { itemPath } from './spinePaths.js'
import { isValidSnapshot, readSnapshot } from './snapshot.js'
import { READ_DEADLINE_MS, withDeadline } from './waits.js'

const NONE = []

/**
 * The games the grid shows: owned ones, plus played ones I no longer own
 * (an unplayed unowned game belongs to the Want list). The same rule as
 * `useGamesShelf`'s `items`.
 *
 * @param {object[]} rows - Snapshot or live item rows of any type.
 */
export function gridGames(rows) {
  return rows.filter(
    (row) => row.type === 'game' && !(row.wanted && row.status === 'backlog'),
  )
}

// One live read of the shelf per tab session: every game page (Item remounts
// per id) shares it, so Previous and Next never re-download /api/public/items.
// `liveRows` holds the settled answer; `liveRead` the in-flight or settled
// promise. A failed read clears both, so a later mount may retry.
let liveRead = null
let liveRows = null

/** Forgets the tab's shelf read (tests; nothing in the app calls it). */
export function resetGridGames() {
  liveRead = null
  liveRows = null
}

function readLive() {
  if (!liveRead) {
    const read = withDeadline(
      async (signal) => {
        const response = await apiFetch('/api/public/items', { signal })
        return response.ok ? response.json() : null
      },
      { ms: READ_DEADLINE_MS },
    )
      .then((body) => (isValidSnapshot('items', body) ? body : null))
      .catch(() => null)
      .then((rows) => {
        if (rows) liveRows = rows
        else if (liveRead === read) liveRead = null
        return rows
      })
    liveRead = read
  }
  return liveRead
}

/**
 * A light read of the grid's games: no URL state, nothing written back. The
 * snapshot paints first, then the live answer, which is read once per tab and
 * shared by every game page; a page opened after it landed starts from it, so
 * the list never reorders twice.
 *
 * @returns {{items: object[], ready: boolean, failed: boolean}} `ready` once
 *   any answer (snapshot or live) has arrived; `failed` when the live read
 *   failed and no snapshot answered either.
 */
export function useGridGames() {
  const [rows, setRows] = useState(liveRows)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (liveRows) return undefined
    let cancelled = false
    readSnapshot('items').then((body) => {
      if (cancelled || liveRows || !Array.isArray(body)) return
      setRows((current) => current ?? body)
    })
    readLive().then((live) => {
      if (cancelled) return
      if (live) setRows(live)
      else setFailed(true)
    })
    return () => {
      cancelled = true
    }
  }, [])
  const list = Array.isArray(rows) ? rows : NONE
  const items = useMemo(() => gridGames(list), [list])
  return {
    items,
    ready: Array.isArray(rows),
    failed: failed && !Array.isArray(rows),
  }
}

// One read of each list a walk meets, per tab session, shared by every game
// page (Item remounts per id), so Previous and Next never refetch. A failed
// read is forgotten, so a later mount may retry.
const listReads = new Map()
const listBodies = new Map()

/** Forgets the tab's list reads (tests; nothing in the app calls it). */
export function resetListWalks() {
  listReads.clear()
  listBodies.clear()
}

function readList(slug) {
  if (!listReads.has(slug)) {
    const read = withDeadline(
      async (signal) => {
        const response = await apiFetch(
          `/api/public/lists/${encodeURIComponent(slug)}`,
          { signal },
        )
        return response.ok ? response.json() : null
      },
      { ms: READ_DEADLINE_MS },
    )
      .then((body) => (Array.isArray(body?.entries) ? body : null))
      .catch(() => null)
      .then((body) => {
        if (body) listBodies.set(slug, body)
        else if (listReads.get(slug) === read) listReads.delete(slug)
        return body
      })
    listReads.set(slug, read)
  }
  return listReads.get(slug)
}

/**
 * The list a game page was opened from, for `from=list:<slug>`: its title and
 * its games in the list's own order (the public API's entries, positions
 * renumbered over what is public). Read once per tab and shared.
 *
 * @param {string|null|undefined} from - A safe `from` value; any other kind
 *   of `from` (or none) reads nothing.
 * @returns {{items: object[]|null, title: string|null, ready: boolean,
 *   failed: boolean}} `ready` once the list has arrived; `failed` when it
 *   could not be read (a 404 included). `items` is null until then.
 */
export function useListWalk(from) {
  const slug = listSlugOf(from)
  const [state, setState] = useState({ slug: null, body: null, failed: false })
  useEffect(() => {
    if (!slug || listBodies.has(slug)) return undefined
    let cancelled = false
    readList(slug).then((body) => {
      if (!cancelled) setState({ slug, body, failed: !body })
    })
    return () => {
      cancelled = true
    }
  }, [slug])
  const body = slug
    ? (listBodies.get(slug) ?? (state.slug === slug ? state.body : null))
    : null
  const items = useMemo(
    () => (body ? body.entries.map((entry) => entry.item) : null),
    [body],
  )
  return {
    items,
    title: body?.title ?? null,
    ready: !slug || items !== null,
    failed: !!slug && !items && state.slug === slug && state.failed,
  }
}

/**
 * Where a game stands in the list it was opened from.
 *
 * @param {object[]} items - The grid's games.
 * @param {string|null|undefined} from - The `from` value; null or unreadable
 *   walks the whole grid, recently added first.
 * @param {string} id - The current game's id.
 * @param {object[]|null} [listItems] - For `from=list:<slug>`, the list's
 *   games in order (`useListWalk().items`); the list's own order is walked
 *   as it is, never re-sorted. Null while it loads reads as not in the list.
 * @returns {{position: number, total: number, previous: object|null,
 *   next: object|null, from: string}|null} Null when the game is not in the
 *   list.
 */
export function neighboursOf(items, from, id, listItems = null) {
  const list = isListFrom(from)
    ? (listItems ?? [])
    : listFromState(items, readFrom(from) ?? undefined)
  const at = list.findIndex((row) => row.id === id)
  if (at < 0) return null
  return {
    position: at + 1,
    total: list.length,
    previous: list[at - 1] ?? null,
    next: list[at + 1] ?? null,
  }
}

/** A game's page link, keeping the list it was reached from. */
export function pathKeepingFrom(row, from) {
  return from
    ? `${itemPath(row)}?${new URLSearchParams({ from })}`
    : itemPath(row)
}

/**
 * The chips of the Facts rail that may be links: a tag the Games page draws
 * (one matching over half the shelf is hidden there) and a platform the shelf
 * has two or more of (the page draws no Platform row otherwise).
 *
 * @param {object[]} items - The grid's games.
 * @returns {{tags: Set<string>, platforms: Set<string>}} `group/tag` keys and
 *   platform names.
 */
export function linkableChips(items) {
  const tags = new Set()
  for (const group of tagChipGroups('game', items, { maxShare: MAX_SHARE })) {
    for (const option of group.options) {
      if (option.count > 0) tags.add(`${group.key}/${option.value}`)
    }
  }
  const platforms = new Set(
    (platformGroup(items)?.options ?? []).map((option) => option.value),
  )
  return { tags, platforms }
}

/** The Games page link a tag chip opens, or null when it stays text. */
export function tagLink(links, group, tag) {
  return links.tags.has(`${group}/${tag}`)
    ? `/shelf/games?tag=${group}/${tag}`
    : null
}

/** The Games page link a platform chip opens, or null. */
export function platformLink(links, platform) {
  return links.platforms.has(platform)
    ? `/shelf/games?platform=${encodeURIComponent(platform)}`
    : null
}
