// @ts-check
/**
 * The This week page's rows: entries from /api/public/queue into
 * the five shown fields. Pure. Anything else on an entry is dropped here, so
 * the page cannot draw a field the API was never meant to send.
 */
import { watchedQueue } from '../content/watchedQueue.js'

/**
 * @typedef {{key: string, title: string, year: number|null,
 *   poster: string|null, kind: string|null, state: 'up_next'|'watched'|'paused'|null,
 *   stateLabel: string|null}} QueueRow
 */

/**
 * @param {unknown} url
 * @returns {string|null} An http(s) URL, or null.
 */
function posterUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null
}

/**
 * The shown rows of an answer's `entries`, in the order sent. An entry with
 * no title is skipped; an unknown media type or state leaves its word out.
 *
 * @param {unknown[]} entries
 * @returns {QueueRow[]}
 */
export function queueRows(entries) {
  /** @type {QueueRow[]} */
  const rows = []
  entries.forEach((raw, i) => {
    const e = /** @type {Record<string, unknown>|null} */ (
      raw && typeof raw === 'object' ? raw : null
    )
    if (!e || typeof e.title !== 'string' || !e.title.trim()) return
    const kinds = /** @type {Record<string, string>} */ (watchedQueue.kinds)
    const states = /** @type {Record<string, string>} */ (watchedQueue.states)
    const media = typeof e.media_type === 'string' ? e.media_type : ''
    const state = typeof e.state === 'string' ? e.state : ''
    rows.push({
      key: `${i}-${e.title}`,
      title: e.title,
      year: typeof e.year === 'number' && e.year > 0 ? e.year : null,
      poster: posterUrl(e.poster_url),
      kind: Object.hasOwn(kinds, media) ? kinds[media] : null,
      state: /** @type {QueueRow['state']} */ (
        Object.hasOwn(states, state) ? state : null
      ),
      stateLabel: Object.hasOwn(states, state) ? states[state] : null,
    })
  })
  return rows
}
