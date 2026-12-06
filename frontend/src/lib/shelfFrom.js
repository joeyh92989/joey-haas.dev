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

const KEYS = SHELF_PARAMS.filter(
  (key) => !['game', 'at', 'want', 'show', 'dim'].includes(key),
)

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
 * @returns {ReturnType<typeof parseShelfParams>|null} Null when the text is
 *   not a string or carries no key the shelf knows.
 */
export function readFrom(text) {
  if (typeof text !== 'string' || text === '') return null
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
 * The pieces of "In: Shooter, by rating": the filters, the search in curly
 * quotes, then the sort, worded from the chips' and the sort control's own
 * labels. The default sort is left out.
 *
 * @param {ReturnType<typeof readFrom>} state
 * @returns {string[]|null} Null when nothing narrows or reorders the list.
 */
export function describeFrom(state) {
  if (!state) return null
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
