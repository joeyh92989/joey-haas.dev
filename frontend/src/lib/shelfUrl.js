import { tagGroupsOf } from '../content/tags.js'
import { STATUS_ORDER } from './shelf.js'

/** The sorts the toolbar offers, as the `sort` param spells them. */
const SORT_VALUES = ['added', 'finished', 'rating', 'year', 'title', 'random']
const DEFAULT_SORT = { value: 'added', direction: 'desc' }

/**
 * The params the games shelf owns. `game` (the picked game's slug) and `at`
 * (the 3D zoom target) are set by the 3D page and only carried by the cards.
 */
export const SHELF_PARAMS = [
  'q',
  'status',
  'platform',
  'tag',
  'want',
  'sort',
  'dir',
  'seed',
  'dim',
  'game',
  'at',
]

/**
 * What the URL says about the shelf's state. Anything missing or not a value
 * the shelf knows reads as the default, so a hand-edited link never breaks it.
 *
 * @param {URLSearchParams} params
 * @returns {{query: string|null, filters: object, sort: {value: string,
 *   direction: 'asc'|'desc'}, seed: number|null, dim: boolean|null,
 *   game: string|null, at: string|null}}
 *   `query`, `seed`, `dim`, `game` and `at` are null when the URL does not
 *   set them.
 */
export function parseShelfParams(params) {
  const filters = {}
  const status = params.get('status')
  if (STATUS_ORDER.includes(status)) filters.status = status
  const platform = params.get('platform')
  if (platform) filters.platform = platform
  if (params.get('want') === '1') filters.wanted = true
  const groups = tagGroupsOf('game')
  for (const entry of params.getAll('tag')) {
    const [group, tag] = entry.split('/')
    const known = groups.find((g) => g.key === group)
    if (known?.tags.some((t) => t.key === tag)) filters[group] = tag
  }
  const asked = params.get('sort') ?? DEFAULT_SORT.value
  const sort = {
    value: SORT_VALUES.includes(asked) ? asked : DEFAULT_SORT.value,
    direction: params.get('dir') === 'asc' ? 'asc' : 'desc',
  }
  const seed = Number(params.get('seed'))
  const dim = params.get('dim')
  return {
    query: params.get('q'),
    filters,
    sort,
    seed: params.has('seed') && Number.isFinite(seed) ? seed : null,
    dim: dim === '1' ? true : dim === '0' ? false : null,
    game: params.get('game') || null,
    at: params.get('at') || null,
  }
}

/**
 * Writes the shelf's state into a copy of `current`, leaving every other
 * param (`view`, `game`, `at`, `quality`, ...) as it was. A default value is
 * left out; `seed` only matters to the Random sort.
 *
 * @param {URLSearchParams} current
 * @param {{query: string, filters: object, sort: {value: string,
 *   direction: string}, seed: number, dim: boolean, dimPref?: boolean,
 *   game: string|null,
 *   at: string|null}} state
 * @returns {URLSearchParams}
 */
export function writeShelfParams(current, state) {
  const next = new URLSearchParams(current)
  for (const key of SHELF_PARAMS) next.delete(key)
  const { query, filters, sort, seed, dim, dimPref = false, game, at } = state
  if (query !== '') next.set('q', query)
  if (filters.status) next.set('status', filters.status)
  if (filters.platform) next.set('platform', filters.platform)
  for (const group of tagGroupsOf('game')) {
    if (filters[group.key])
      next.append('tag', `${group.key}/${filters[group.key]}`)
  }
  if (filters.wanted) next.set('want', '1')
  if (sort.value !== DEFAULT_SORT.value) next.set('sort', sort.value)
  if (sort.direction === 'asc') next.set('dir', 'asc')
  if (sort.value === 'random') next.set('seed', String(seed))
  // Dim finished rides in the URL only where it differs from the visitor's
  // stored preference, so `dim=0` survives where the preference is on.
  if (dim !== dimPref) next.set('dim', dim ? '1' : '0')
  if (game) next.set('game', game)
  if (at) next.set('at', at)
  return next
}
