import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { tagMoreLabels } from '../content/tags.js'
import { spine } from '../content/spine.js'
import { catalogueNumbers } from './catalogue.js'
import {
  countBy,
  decadeGroup,
  NO_FILTER,
  platformGroup,
  readShelfPref,
  sortItems,
  studioGroup,
  STATUS_LABEL,
  STATUS_ORDER,
} from './shelf.js'
import { MAX_SHARE, hasTagFilter, noTags, tagChipGroups } from './tags.js'
import { listFromState } from './shelfFrom.js'
import { parseShelfParams, writeShelfParams } from './shelfUrl.js'
import { useSnapshotThenLive } from './useSnapshotThenLive.js'

const copy = spine.shelf
const DIM_PREF = 'shelf.public.dim'
const NO_ITEMS = []
const NO_TOGGLES = []
const NO_GAME_FILTER = { ...NO_FILTER, ...noTags('game') }
// More play styles than a row holds: the commonest show, the rest open.
const TAG_LIMITS = { play_style: 8 }

// A game I no longer own that I never played: a want, not part of the grid.
const isWant = (item) => item.wanted && item.status === 'backlog'

/**
 * The games shelf's data and pipeline, shared by every view of it: the
 * snapshot-then-live read, the games, their catalogue numbers, the search,
 * filter and sort state, the filter chips and the visible list.
 *
 * `ownedOnly` (the 3D page) leaves the sold games out of `items` too, and
 * ignores the Owned / Want list tab: `show` stays 'owned' and never reaches the
 * URL, since the 3D page has no Want list.
 *
 * Call it before any early return: it computes everything unconditionally,
 * and with no items yet everything is empty.
 *
 * The state lives in the URL too (`lib/shelfUrl.js`): read on mount, written
 * back with replace so it adds no history, so a link or a switch to the other
 * view of the shelf keeps the filters, sort, shuffle seed and search. A new
 * `?q=` while mounted (the site search's no-match link) replaces the query.
 *
 * @returns {object} `itemsRead`, `statsRead`, `stats`, `failed`, `liveItems`,
 *   `retry`; `items` (the grid's games: owned, plus played games I no longer
 *   own), `ownedItems` (only what I own, for the 3D bookcase) and
 *   `wantedItems` (games marked wanted and unplayed: the Want list's); `show`/`setShow` (the Owned or
 *   Want list tab, `?show=want`); `numbers` (id to catalogue number, over
 *   every game); `query`/`setQuery`, `filters`/`setFilters`, `sort`/`setSort`,
 *   `seed`/`setSeed`, `dim`/`setDim` (Dim finished),
 *   `search` (the URL query the view links carry, built from this state), `game`/`setGame` (the picked game's slug) and `at`/`setAt` (the 3D zoom
 *   target); `groups` and `toggles` (filter chips); `visible`,
 *   `ordered` (all games in the current sort order and seed, ignoring the
 *   query and filters), `filtered`, `pagingKey`; `reset()` (filters and query to defaults).
 */
export function useGamesShelf({ ownedOnly = false } = {}) {
  const itemsRead = useSnapshotThenLive('items')
  const statsRead = useSnapshotThenLive('stats')
  const allItems = itemsRead.data ?? NO_ITEMS
  const games = useMemo(
    () => allItems.filter((item) => item.type === 'game'),
    [allItems],
  )
  // A game I no longer own (`wanted`: owned_format none) is one of two things.
  // Played (status not backlog) it stays in the Owned grid, marked "No longer
  // own", since it is still part of my history. Unplayed it is a want, and
  // belongs to the Want list. The 3D bookcase holds only what I own.
  const ownedItems = useMemo(
    () => games.filter((item) => !item.wanted),
    [games],
  )
  const items = useMemo(
    () => (ownedOnly ? ownedItems : games.filter((item) => !isWant(item))),
    [ownedOnly, ownedItems, games],
  )
  const wantedItems = useMemo(() => games.filter(isWant), [games])
  const stats = statsRead.data
  const failed = itemsRead.failed
  const liveItems = itemsRead.live
  const retry = () => {
    itemsRead.retry()
    if (statsRead.failed) statsRead.retry()
  }
  const [searchParams, setSearchParams] = useSearchParams()
  // Read once: the URL seeds the state, and the effects below keep the two in
  // step: state to URL with replace, and a URL this hook did not write (a link
  // to another filter or to the bare page, Back and Forward) back to state.
  const [fromUrl] = useState(() => parseShelfParams(searchParams))
  const [filters, setFilters] = useState(() => ({
    ...NO_GAME_FILTER,
    ...fromUrl.filters,
  }))
  const [query, setQuery] = useState(() => fromUrl.query ?? '')
  const [sort, setSort] = useState(fromUrl.sort)
  const [seed, setSeed] = useState(() => fromUrl.seed ?? Date.now())
  const [dim, setDim] = useState(
    () => fromUrl.dim ?? readShelfPref(DIM_PREF, false),
  )
  // The picked game's slug and the 3D zoom target: set by the 3D page,
  // carried by the cards.
  const [game, setGame] = useState(fromUrl.game)
  const [at, setAt] = useState(fromUrl.at)
  // Which tab of the page: 'owned' (the default) or 'want'.
  const [shownTab, setShow] = useState(fromUrl.show)
  const show = ownedOnly ? 'owned' : shownTab

  const state = { query, filters, sort, seed, dim, game, at, show }
  const urlText = searchParams.toString()
  // The last URL seen, and the URLs this hook has written that the router has
  // not delivered yet. Location updates arrive in order but later than the
  // keystrokes that caused them, so an arrival that matches a pending write is
  // ours and must not reset the state; any other arrival is an outside change.
  const seen = useRef(urlText)
  const pending = useRef([])

  useEffect(() => {
    if (urlText === seen.current) return
    seen.current = urlText
    const mine = pending.current.indexOf(urlText)
    if (mine >= 0) {
      pending.current.splice(0, mine + 1)
      return
    }
    pending.current = []
    const read = parseShelfParams(new URLSearchParams(urlText))
    // Adopting the outside URL is the point of this effect.
    /* eslint-disable react-hooks/set-state-in-effect */
    setQuery(read.query ?? '')
    setFilters({ ...NO_GAME_FILTER, ...read.filters })
    setSort(read.sort)
    if (read.seed !== null) setSeed(read.seed)
    setDim(read.dim ?? readShelfPref(DIM_PREF, false))
    setGame(read.game)
    setAt(read.at)
    setShow(read.show)
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [urlText])

  // The stored preference changes only with a choice of `dim`, so it is read
  // again then, not on every render.
  const dimPref = useMemo(
    () => readShelfPref(DIM_PREF, false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dim],
  )
  const carried = writeShelfParams(searchParams, { ...state, dimPref })
  useEffect(() => {
    // The newest URL this hook has asked for, or the one on screen.
    const intended = pending.current.at(-1) ?? seen.current
    if (carried.toString() === intended) return
    pending.current.push(carried.toString())
    setSearchParams(carried, { replace: true })
    // Only the state triggers a write; the URL is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filters, sort, seed, dim, game, at, show])

  // Numbered over every game, wanted ones included, so filtering never
  // renumbers a card and the number matches the item page's `shelf_number`.
  const numbers = useMemo(() => catalogueNumbers(games), [games])
  const groups = useMemo(() => {
    const statusCounts = countBy(items, 'status')
    const built = [
      {
        key: 'status',
        label: copy.groupStatus,
        options: STATUS_ORDER.map((status) => ({
          value: status,
          label: STATUS_LABEL[status],
          count: statusCounts[status] ?? 0,
        })),
      },
    ]
    // Curated tags, not IGDB's raw genres: a chip that matches more than half
    // the shelf narrows nothing, so it is left out (lib/tags.js).
    built.push(
      ...tagChipGroups('game', items, {
        maxShare: MAX_SHARE,
        limit: TAG_LIMITS,
        selected: filters,
        moreLabel: tagMoreLabels,
      }),
    )
    const platforms = platformGroup(items)
    if (platforms) built.push(platforms)
    const decades = decadeGroup(items)
    if (decades) built.push(decades)
    const studios = studioGroup(items)
    if (studios) built.push(studios)
    return built
  }, [items, filters])
  // Every game in the current order, no search or filter: the 3D shelf lays
  // out all of them and dims the ones `visible` leaves out.
  const ordered = useMemo(
    () => sortItems(items, sort.value, sort.direction, seed),
    [items, sort, seed],
  )
  const visible = useMemo(
    () => listFromState(items, { query, filters, sort, seed }),
    [items, query, filters, sort, seed],
  )
  const filtered =
    query.trim() !== '' ||
    Object.keys(NO_FILTER).some((key) => filters[key] !== NO_FILTER[key]) ||
    hasTagFilter('game', filters)
  const pagingKey = JSON.stringify([filters, query.trim(), sort, seed])

  function reset() {
    setFilters(NO_GAME_FILTER)
    setQuery('')
  }

  return {
    itemsRead,
    statsRead,
    stats,
    failed,
    liveItems,
    retry,
    items,
    ownedItems,
    wantedItems,
    show,
    setShow,
    numbers,
    query,
    setQuery,
    filters,
    setFilters,
    sort,
    setSort,
    seed,
    setSeed,
    dim,
    setDim,
    search: carried.toString() ? `?${carried}` : '',
    game,
    setGame,
    at,
    setAt,
    groups,
    toggles: NO_TOGGLES,
    visible,
    ordered,
    filtered,
    pagingKey,
    reset,
  }
}
