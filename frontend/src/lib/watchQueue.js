// @ts-check
/**
 * The watching queue's client half (spec: docs/planning/2026-12-17-watching-queue-page-design.md).
 * Thin calls over `apiFetch` to `/api/watching/queue`, plus the pure helpers the
 * page and its tests share. State lives in the page; nothing is cached here.
 */
import { apiFetch, errorMessage } from './api.js'
import { DENVER_DAY_TIME } from './formatDate.js'

/** The slots a week holds, when the API does not say. */
export const SLOTS_TOTAL = 3

/** The longest note the API takes. */
export const QUEUE_NOTE_MAX = 500

/** A save the API refused with a list-form 422 (no sentence to show). */
const SAVE_FAILED = 'Couldn’t save that. Check the fields and try again.'

/** A 409 with no sentence: the entry is no longer open, or nothing fits. */
const CONFLICT = 'That entry has changed. Reload the queue and try again.'

/**
 * @typedef {object} QueueEntry
 * @property {string | number} id
 * @property {number} position
 * @property {'carry' | 'new'} kind
 * @property {'movie' | 'tv'} media_type
 * @property {number} tmdb_id
 * @property {string} title
 * @property {number | null} year
 * @property {string | null} poster_url
 * @property {number} slots_used
 * @property {number} minutes
 * @property {number | null} season
 * @property {number | null} episode
 * @property {number | null} episodes
 * @property {string} reason
 * @property {'open' | 'watched' | 'stopped'} status
 * @property {boolean | null} available
 * @property {string | null} title_id The Film log title, null until there is one.
 * @property {boolean | null} title_public Whether that title is public; null with no title.
 */

/**
 * @typedef {object} Queue
 * @property {string | null} built_at
 * @property {number} slots_total
 * @property {number} slots_used
 * @property {QueueEntry[]} entries
 */

/**
 * Reads a failed answer into words. A list-form 422 has no sentence, so it
 * gets a generic line; any other status keeps the API's own words.
 *
 * @param {Response} response
 */
async function failure(response) {
  const message = await errorMessage(response, {
    conflictFallback: CONFLICT,
  })
  return message.startsWith('The server answered') && response.status === 422
    ? SAVE_FAILED
    : message
}

/**
 * Posts to one entry's action route. A refusal throws an Error carrying the
 * API's sentence and the HTTP `status`.
 *
 * @param {string | number} id
 * @param {string} action
 * @param {object} [body]
 */
async function act(id, action, body) {
  const response = await apiFetch(
    `/api/watching/queue/${encodeURIComponent(String(id))}/${action}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    },
  )
  if (!response.ok) {
    throw Object.assign(new Error(await failure(response)), {
      status: response.status,
    })
  }
}

/**
 * This week's queue.
 *
 * @returns {Promise<Queue>}
 */
export async function fetchQueue() {
  const response = await apiFetch('/api/watching/queue')
  if (!response.ok) throw new Error(await errorMessage(response))
  return response.json()
}

/**
 * Asks the API to re-check where each open entry streams. 200 always: with
 * TMDB unset it says `skipped`. A failed request throws; callers ignore it.
 *
 * @returns {Promise<{ok: boolean, skipped?: string, checked?: number}>}
 */
export async function recheckQueue() {
  const response = await apiFetch('/api/watching/queue/recheck', {
    method: 'POST',
  })
  if (!response.ok) throw new Error(await errorMessage(response))
  return response.json()
}

/**
 * Marks an entry watched (a show: each planned episode).
 *
 * @param {string | number} id
 * @param {{watched_on: string, rating?: number, note?: string}} body From `buildWatchedBody`.
 */
export function markWatched(id, body) {
  return act(id, 'watched', body)
}

/**
 * Marks a film stopped part-way.
 *
 * @param {string | number} id
 * @param {number} minutesIn
 */
export function markStopped(id, minutesIn) {
  return act(id, 'stopped', { minutes_in: minutesIn })
}

/**
 * Swaps an entry for the next best pick. A 409 (nothing fits) throws an
 * Error with `status` 409 and the API's reason.
 *
 * @param {string | number} id
 */
export function swapEntry(id) {
  return act(id, 'swap')
}

/**
 * "Not this week": drops the entry from the queue.
 *
 * @param {string | number} id
 */
export function skipEntry(id) {
  return act(id, 'skip')
}

/**
 * Why Save is off on the Wrap up sheet, or null when it can go.
 *
 * @param {{date: string}} form
 */
export function wrapBlocker(form) {
  return form.date ? null : 'Pick a date.'
}

/**
 * The watched POST body: the date, plus a rating and a trimmed note only
 * when given.
 *
 * @param {{date: string, rating: number | null, note: string}} form
 */
export function buildWatchedBody(form) {
  /** @type {{watched_on: string, rating?: number, note?: string}} */
  const body = { watched_on: form.date }
  if (form.rating) body.rating = form.rating
  const note = form.note.trim()
  if (note) body.note = note
  return body
}

/**
 * Why a "Stopped here" entry cannot be saved, in words, or null. The minutes
 * must be a whole number above zero and short of the runtime when it is known.
 *
 * @param {string} value The field's text.
 * @param {number | null} [runtime]
 */
export function minutesBlocker(value, runtime = null) {
  const minutes = Number(value)
  if (!value.trim() || !Number.isInteger(minutes) || minutes < 1)
    return 'Enter the minutes in, as a whole number.'
  if (runtime && minutes >= runtime)
    return `Enter fewer than ${runtime} minutes.`
  return null
}

/**
 * The words of one entry's season and episodes: "S1E1" for one episode,
 * "S1E1, 2 episodes" for a run, or '' for a film.
 *
 * @param {QueueEntry} entry
 */
export function episodeWords(entry) {
  if (entry.media_type !== 'tv' || !entry.season || !entry.episode) return ''
  const start = `S${entry.season}E${entry.episode}`
  return entry.episodes && entry.episodes > 1
    ? `${start}, ${entry.episodes} episodes`
    : start
}

/** "1 slot", "2 slots". @param {number} n */
export function slotWords(n) {
  return `${n} slot${n === 1 ? '' : 's'}`
}

/**
 * "Built Dec 14, 11:42 PM", in Denver time, or the not-yet line.
 *
 * @param {string | null} builtAt
 */
export function builtWords(builtAt) {
  if (!builtAt) return 'Not built yet'
  const when = new Date(builtAt)
  return Number.isNaN(when.getTime())
    ? 'Not built yet'
    : `Built ${DENVER_DAY_TIME.format(when)}`
}
