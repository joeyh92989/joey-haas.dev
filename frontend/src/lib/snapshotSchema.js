// @ts-check
/**
 * The shapes the build-time snapshot's bodies must have, shared by the build
 * (scripts/fetch-snapshot.mjs, which refuses to write a body of the wrong
 * shape) and the app (src/lib/snapshot.js, which ignores one, and holds the
 * live API's answer to the same rule). Pure: no browser or Node API, so both
 * import this one copy.
 */

/**
 * The live API path for a snapshot whose name is not its path. `stats` is
 * the Games page's figures, so both the snapshot and the live read ask for
 * games only. The nightly compare (.github/workflows/nightly.yml) asks for
 * the same path in shell; change both together.
 */
export const LIVE_PATHS = { stats: '/api/public/stats?type=game' }

/**
 * The live API path for a snapshot: its `LIVE_PATHS` entry, else
 * `/api/public/<name>`.
 *
 * @param {string} name
 * @returns {string}
 */
export function livePath(name) {
  return Object.hasOwn(LIVE_PATHS, name)
    ? LIVE_PATHS[/** @type {keyof typeof LIVE_PATHS} */ (name)]
    : `/api/public/${name}`
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * The stats body: the Games page reads keys of both maps.
 *
 * @type {(body: unknown) => boolean}
 */
export const isStatsBody = (body) =>
  isObject(body) &&
  'total' in body &&
  isObject(body.rating_histogram) &&
  isObject(body.finishes_by_month)

/**
 * What's next's body: Next.jsx reads `.length` on each of these lists, so a
 * body missing one would blank the page. `comics_this_week` is optional, so
 * a snapshot written before comics still paints.
 */
const NEXT_LISTS = [
  'wanted',
  'buy_now',
  'preorders',
  'later',
  'not_on_cartridge',
]
/** @type {(body: unknown) => boolean} */
export const isNextBody = (body) =>
  isObject(body) &&
  isObject(body.tonight) &&
  Array.isArray(body.tonight.picks) &&
  NEXT_LISTS.every((key) => Array.isArray(body[key])) &&
  (body.comics_this_week === undefined || Array.isArray(body.comics_this_week))

/** The status strip's body (spine tour). */
const STATUS_COUNTS = ['titles', 'platforms', 'stores_watched', 'listings']
/** @type {(body: unknown) => boolean} */
export const isStatusBody = (body) =>
  isObject(body) &&
  (body.refreshed_at === null || typeof body.refreshed_at === 'string') &&
  STATUS_COUNTS.every((key) => Number.isInteger(body[key]))

/**
 * The comics shelf's body (/shelf/comics). `reads` and `undated_issues_read`
 * are optional, so a snapshot written before dated reads still paints; when
 * present they are an array and a non-negative integer.
 *
 * @type {(body: unknown) => boolean}
 */
export const isComicsBody = (body) =>
  isObject(body) &&
  Array.isArray(body.series) &&
  isObject(body.stats) &&
  isObject(body.this_week) &&
  Array.isArray(body.this_week.weeks) &&
  Array.isArray(body.this_week.later) &&
  (body.reads === undefined || Array.isArray(body.reads)) &&
  (body.undated_issues_read === undefined ||
    (Number.isInteger(body.undated_issues_read) &&
      body.undated_issues_read >= 0))

/**
 * The lists index (/shelf/lists): public lists with their count and covers.
 *
 * @type {(body: unknown) => boolean}
 */
export const isListsBody = (body) =>
  Array.isArray(body) &&
  body.every(
    (row) =>
      isObject(row) &&
      typeof row.slug === 'string' &&
      typeof row.title === 'string' &&
      Number.isInteger(row.count) &&
      Array.isArray(row.covers),
  )

/**
 * The /stats page's body: both ranges with the figures the tiles show and
 * the lists the page draws.
 */
const SUMMARY_LISTS = ['series', 'pages', 'referrers', 'devices']
/** @type {(body: unknown) => boolean} */
const isSummary = (body) =>
  isObject(body) &&
  Number.isInteger(body.views) &&
  Number.isInteger(body.visitors) &&
  SUMMARY_LISTS.every((key) => Array.isArray(body[key]))
/** @type {(body: unknown) => boolean} */
export const isSiteStatsBody = (body) =>
  isObject(body) && isSummary(body.thirty) && isSummary(body.all)

/**
 * Pick for me's table (Pick for me spec): the games it names and every
 * combination's list.
 *
 * @type {(body: unknown) => boolean}
 */
export const isPickForMeBody = (body) =>
  isObject(body) &&
  isObject(body.games) &&
  isObject(body.combos) &&
  Object.values(body.combos).every(Array.isArray)

/**
 * The issue and volume pages' list (comic issue pages spec, comics
 * book-first #335): one row per public series. Only the prerender reads it,
 * for link-preview heads. `volumes` is optional so a build against an API from
 * before it shipped still passes; when present it is an array.
 *
 * @type {(body: unknown) => boolean}
 */
export const isComicIssuesBody = (body) =>
  Array.isArray(body) &&
  body.every(
    (row) =>
      isObject(row) &&
      typeof row.item_id === 'string' &&
      typeof row.series_title === 'string' &&
      Array.isArray(row.issues) &&
      (row.volumes === undefined || Array.isArray(row.volumes)),
  )

/**
 * When the snapshot was fetched, for the Dashboard's jobs panel. Written by
 * scripts/fetch-snapshot.mjs beside the others, not fetched from the API.
 *
 * @type {(body: unknown) => boolean}
 */
export const isMetaBody = (body) =>
  isObject(body) &&
  typeof body.fetched_at === 'string' &&
  !Number.isNaN(Date.parse(body.fetched_at))
