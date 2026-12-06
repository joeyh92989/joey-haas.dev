import { tagGroupsOf } from '../content/tags.js'
import { STATUS_ORDER } from './shelf.js'

/** The sorts the toolbar offers, as the `sort` param spells them. */
const SORT_VALUES = [
  'added',
  'finished',
  'rating',
  'year',
  'ttb',
  'title',
  'random',
]
const DEFAULT_SORT = { value: 'added', direction: 'desc' }

/**
 * The params the games shelf owns. `game` (the picked game's slug) and `at`
 * (the 3D zoom target) are set by the 3D page and only carried by the cards.
 * `want` is no longer written: `?want=1` (and `want=true`) from an older link
 * is read as `show=want`, and the next write drops it. `show=want` is the
 * Want list tab; owned is the default and is left out.
 */
export const SHELF_PARAMS = [
  'q',
  'status',
  'platform',
  'decade',
  'studio',
  'tag',
  'want',
  'show',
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
 *   game: string|null, at: string|null, show: 'owned'|'want'}}
 *   `query`, `seed`, `dim`, `game` and `at` are null when the URL does not
 *   set them; `show` is 'owned' unless it says 'want'.
 */
export function parseShelfParams(params) {
  const filters = {}
  const status = params.get('status')
  if (STATUS_ORDER.includes(status)) filters.status = status
  const platform = params.get('platform')
  if (platform) filters.platform = platform
  const decade = params.get('decade')
  if (/^\d{3}0s$/.test(decade ?? '')) filters.decade = decade
  const studio = params.get('studio')
  if (studio) filters.studio = studio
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
  const want =
    params.get('show') === 'want' || ['1', 'true'].includes(params.get('want'))
  return {
    query: params.get('q'),
    filters,
    sort,
    seed: params.has('seed') && Number.isFinite(seed) ? seed : null,
    dim: dim === '1' ? true : dim === '0' ? false : null,
    game: params.get('game') || null,
    at: params.get('at') || null,
    show: want ? 'want' : 'owned',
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
 *   at: string|null, show?: 'owned'|'want'}} state
 * @returns {URLSearchParams}
 */
export function writeShelfParams(current, state) {
  const next = new URLSearchParams(current)
  for (const key of SHELF_PARAMS) next.delete(key)
  const {
    query,
    filters,
    sort,
    seed,
    dim,
    dimPref = false,
    game,
    at,
    show = 'owned',
  } = state
  if (query !== '') next.set('q', query)
  if (filters.status) next.set('status', filters.status)
  if (filters.platform) next.set('platform', filters.platform)
  if (filters.decade) next.set('decade', filters.decade)
  if (filters.studio) next.set('studio', filters.studio)
  for (const group of tagGroupsOf('game')) {
    if (filters[group.key])
      next.append('tag', `${group.key}/${filters[group.key]}`)
  }
  if (show === 'want') next.set('show', 'want')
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
