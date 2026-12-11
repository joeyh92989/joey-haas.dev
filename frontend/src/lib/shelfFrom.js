/**
 * The `from` parameter: the games list's own state, carried on a card's link
 * to a game so the game page can walk the same list (previous / next) and say
 * where it came from ("In: Shooter, by rating").
 *
 * The value is the shelf's query string (`lib/shelfUrl.js`) with the default
 * state left out and `game`, `at`, `show` and `dim` (which changes no list) dropped, so a default list adds
 * nothing and an old link without `from` keeps working.
 */
import { spine } from '../content/spine.js'
import { tagGroupsOf } from '../content/tags.js'
import {
  filterItems,
  searchItems,
  SHELF_SORTS,
  sortItems,
  STATUS_LABEL,
} from './shelf.js'
import { filterByTags } from './tags.js'
import { parseShelfParams, SHELF_PARAMS, writeShelfParams } from './shelfUrl.js'
import { listPath } from './spinePaths.js'

const KEYS = SHELF_PARAMS.filter(
  (key) => !['game', 'at', 'want', 'show', 'dim'].includes(key),
)

/**
 * A list page's walk: `from=list:<slug>`. The value is not the shelf's query
 * string, so it is recognised first and never reaches `parseShelfParams`.
 */
const LIST_FROM = /^list:([a-z0-9]+(?:-[a-z0-9]+)*)$/

/**
 * The slug of the list a `from` value names.
 *
 * @param {unknown} text - A `from` value.
 * @returns {string|null} Null unless it is exactly `list:<slug>`.
 */
export function listSlugOf(text) {
  if (typeof text !== 'string') return null
  return LIST_FROM.exec(text)?.[1] ?? null
}

/** Whether a `from` value walks a list page rather than the Games grid. */
export function isListFrom(text) {
  return listSlugOf(text) !== null
}

/**
 * A `from` value read off the URL, made safe to carry: `list:<slug>` is kept
 * as it is, anything else goes through the shelf's own serialiser
 * (`buildFrom`), so only list keys survive.
 *
 * @param {string|null|undefined} text - The raw `from` query value.
 * @returns {string} '' when there is nothing to carry.
 */
export function sanitizeFrom(text) {
  if (typeof text !== 'string') return ''
  return isListFrom(text) ? text : buildFrom(new URLSearchParams(text))
}

/** The `from` value a link on a list page carries. */
export function listFrom(slug) {
  return `list:${slug}`
}

/**
 * The list state as one URL-safe string, or '' when the list is in its
 * default state (nothing narrowed, default sort).
 *
 * @param {URLSearchParams} searchParams - The shelf's own params; keys the
 *   shelf does not own are ignored, and values it does not know read as
 *   defaults.
 * @returns {string} e.g. `tag=play_style/shooter&sort=rating`.
 */
export function buildFrom(searchParams) {
  const only = new URLSearchParams()
  for (const key of KEYS) {
    for (const value of searchParams.getAll(key)) only.append(key, value)
  }
  const parsed = parseShelfParams(only)
  const written = writeShelfParams(new URLSearchParams(), {
    query: parsed.query ?? '',
    filters: parsed.filters,
    sort: parsed.sort,
    seed: parsed.seed ?? 0,
    dim: false,
    game: null,
    at: null,
  })
  return written.toString().replace(/%2F/gi, '/')
}

/**
 * The state a `from` string describes, through the shelf's own parser.
 *
 * @param {string|null|undefined} text - A `from` value.
 * @returns {ReturnType<typeof parseShelfParams>|{list: string}|null} A list
 *   walk reads as `{list: slug}`. Null when the text is not a string or
 *   carries no key the shelf knows.
 */
export function readFrom(text) {
  if (typeof text !== 'string' || text === '') return null
  const slug = listSlugOf(text)
  if (slug) return { list: slug }
  let params
  try {
    params = new URLSearchParams(text)
  } catch {
    return null
  }
  if (!KEYS.some((key) => params.has(key))) return null
  return parseShelfParams(params)
}

/**
 * A link to a game page, with the list's state appended as `from` when the
 * list is not in its default state.
 *
 * @param {string} path - The item path.
 * @param {URLSearchParams} searchParams - The list's own params.
 * @returns {string}
 */
export function withFrom(path, searchParams) {
  const from = buildFrom(searchParams)
  return from ? `${path}?${new URLSearchParams({ from })}` : path
}

/**
 * The ordered, filtered list a state describes: the same functions the Games
 * grid runs, so a game page can walk the identical order.
 *
 * @param {object[]} items - The games to list (the owned shelf).
 * @param {{query?: string|null, filters?: object, sort?: {value: string,
 *   direction: string}, seed?: number|null}} [state] - As `readFrom` returns.
 * @returns {object[]} A new array.
 */
export function listFromState(items, state = {}) {
  const {
    query = null,
    filters = {},
    sort = { value: 'added', direction: 'desc' },
    seed = null,
  } = state
  return sortItems(
    filterByTags(
      filterItems(searchItems(items, query ?? ''), filters),
      'game',
      filters,
    ),
    sort.value,
    sort.direction,
    seed ?? 0,
  )
}

/**
 * Where the game page's Games crumb leads: the list page for a list walk
 * (labelled with the list's title once it is known; "Lists", to the Lists
 * index, until then),
 * else the Games list with its state.
 *
 * @param {string|null|undefined} from - A safe `from` value (`sanitizeFrom`).
 * @param {string|null} [listTitle] - The walked list's title, when loaded.
 * @returns {{label: string, to: string}}
 */
export function fromCrumb(from, listTitle = null) {
  const slug = listSlugOf(from)
  if (slug) {
    // Until the list's title is known the list may not exist: the Lists index.
    if (!listTitle) return { label: spine.lists.title, to: spine.lists.path }
    return { label: listTitle, to: listPath(slug) }
  }
  const tab = spine.tabs.games
  return { label: tab.label, to: from ? `${tab.to}?${from}` : tab.to }
}

/**
 * The pieces of "In: Shooter, by rating": the filters, the search in curly
 * quotes, then the sort, worded from the chips' and the sort control's own
 * labels. The default sort is left out.
 *
 * @param {ReturnType<typeof readFrom>} state
 * @param {string|null} [listTitle] - For a list walk, the list's title.
 * @returns {string[]|null} Null when nothing narrows or reorders the list
 *   (or a list walk whose title is not loaded yet).
 */
export function describeFrom(state, listTitle = null) {
  if (!state) return null
  if (state.list) return listTitle ? [spine.lists.walkLabel(listTitle)] : null
  const pieces = []
  const { filters = {}, query, sort } = state
  if (filters.status) pieces.push(STATUS_LABEL[filters.status])
  for (const group of tagGroupsOf('game')) {
    const tag = group.tags.find((entry) => entry.key === filters[group.key])
    if (tag) pieces.push(tag.label)
  }
  if (filters.platform) pieces.push(filters.platform)
  if (filters.decade) pieces.push(filters.decade)
  if (filters.studio) pieces.push(`by ${filters.studio}`)
  if (query?.trim()) pieces.push(`“${query.trim()}”`)
  const option = SHELF_SORTS.find((entry) => entry.value === sort?.value)
  if (option && option.value !== 'added') {
    if (option.value === 'random') pieces.push('shuffled')
    else {
      const words = spine.shelf.directions[option.value]
      const reversed = sort.direction !== option.direction
      const flipped = words?.[sort.direction === 'asc' ? 1 : 0]
      pieces.push(
        `by ${option.label.toLowerCase()}${reversed && flipped ? `, ${flipped.toLowerCase()}` : ''}`,
      )
    }
  } else if (option && sort.direction === 'asc') {
    pieces.push('oldest first')
  }
  return pieces.length > 0 ? pieces : null
}
