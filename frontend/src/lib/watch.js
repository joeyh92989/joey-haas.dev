// @ts-check
/**
 * The film log's client half (spec: docs/planning/2026-12-14-watch-log-page-design.md).
 * Thin calls over `apiFetch` to `/api/watch`, plus the pure helpers the page
 * and its tests share. State lives in the page; nothing is cached here.
 */
import { apiFetch, errorMessage } from './api.js'
import { DAY } from './formatDate.js'

/** The places a film can be watched, as [value, label]. */
export const WHERE_OPTIONS = [
  ['disc', 'Disc'],
  ['prime', 'Prime'],
  ['hbo_max', 'HBO Max'],
  ['disney_plus', 'Disney+'],
  ['other', 'Other'],
]

/** The three ways a film goes in the log, as [mode, label]. */
export const MODE_OPTIONS = [
  ['watched', 'Watched'],
  ['stopped', 'Stopped'],
  ['seen_before', 'Seen before'],
]

/** The ratings, 1 to 10. */
export const RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/** The longest note the API takes. */
export const NOTE_MAX = 500

/** A save the API refused with a list-form 422 (no sentence to show). */
const SAVE_FAILED = 'Couldn’t save that. Check the fields and try again.'

/** @param {string | null | undefined} where */
export function whereLabel(where) {
  return WHERE_OPTIONS.find(([value]) => value === where)?.[1] ?? ''
}

/**
 * Why Save is off, in words, or null when it can go. Watched needs a date;
 * stopped needs the minutes; seen before needs a rating (it is all that is saved).
 *
 * @param {{mode: string, date?: string, minutes?: string, rating?: number | null}} form
 */
export function saveBlocker(form) {
  if (form.mode === 'watched' && !form.date) return 'Pick a date.'
  if (form.mode === 'stopped' && !(Number(form.minutes) > 0))
    return 'Enter the minutes in.'
  if (form.mode === 'seen_before' && !form.rating) return 'Pick a rating.'
  return null
}

/**
 * The POST body for a picked film and the form: only the fields the mode
 * takes (watched: a date; stopped: minutes, no date; seen before: rating
 * alone). `is_public` goes when the choice differs from how the form opened,
 * or always when that state was unknown (no `initialPublic`), so a log never
 * flips a title the user left alone, and an unknown one is set as shown.
 *
 * @param {{tmdb_id: number, title: string, year: number | null, poster_url: string | null}} film
 * @param {{mode: string, date?: string, where?: string, minutes?: string, rating?: number | null, note?: string, isPublic?: boolean, initialPublic?: boolean}} form
 */
export function buildLogBody(film, form) {
  const body = {
    tmdb_id: film.tmdb_id,
    title: film.title,
    year: film.year,
    poster_url: film.poster_url,
    mode: form.mode,
  }
  if (
    form.isPublic !== undefined &&
    (form.initialPublic === undefined || form.isPublic !== form.initialPublic)
  )
    body.is_public = form.isPublic
  if (form.mode === 'seen_before') return { ...body, rating: form.rating }
  body.where = form.where
  if (form.mode === 'watched') body.watched_on = form.date
  else body.minutes_in = Number(form.minutes)
  if (form.rating) body.rating = form.rating
  const note = (form.note ?? '').trim()
  if (note) body.note = note
  return body
}

/**
 * When an entry happened: "Dec 12", or "stopped at 47 min".
 *
 * @param {{watched_on: string | null, minutes_in: number | null}} entry
 */
export function entryWhen(entry) {
  if (entry.minutes_in != null) return `stopped at ${entry.minutes_in} min`
  return entry.watched_on ? DAY.format(new Date(entry.watched_on)) : ''
}

/**
 * The film search. 200 always carries a state (`ok`, `not_configured`,
 * `failed`) and a reason; only a failed request throws.
 *
 * @param {string} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<{state: string, reason: string | null, results: any[]}>}
 */
export async function searchFilms(query, signal) {
  const response = await apiFetch(
    `/api/watch/search?query=${encodeURIComponent(query)}`,
    { signal },
  )
  if (!response.ok) throw new Error(await errorMessage(response))
  return response.json()
}

/**
 * The recent log, newest first.
 *
 * @param {number} [limit]
 */
export async function fetchLog(limit = 25) {
  const response = await apiFetch(`/api/watch/log?limit=${limit}`)
  if (!response.ok) throw new Error(await errorMessage(response))
  return (await response.json()).entries
}

/**
 * Logs a film. A 422 with a sentence is shown as is; a list-form 422 gets
 * a generic line.
 *
 * @param {object} body From `buildLogBody`.
 * @returns {Promise<{entry: any | null, title: any, created: boolean}>}
 */
export async function logWatch(body) {
  const response = await apiFetch('/api/watch/log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(await saveError(response))
  return response.json()
}

/**
 * Deletes a watch row. A run-linked watch is refused with a sentence.
 *
 * @param {string} id
 */
export async function deleteWatch(id) {
  const response = await apiFetch(`/api/watch/log/${id}`, { method: 'DELETE' })
  if (!response.ok) throw new Error(await saveError(response))
}

/**
 * Makes a film public or private. It is the title's flag, so every watch of
 * the film follows.
 *
 * @param {string} titleId  The title's UUID.
 * @param {boolean} isPublic
 * @returns {Promise<{id: string, title: string, is_public: boolean, hidden_by_item: boolean}>}
 */
export async function setTitlePublic(titleId, isPublic) {
  const response = await apiFetch(`/api/watch/titles/${titleId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_public: isPublic }),
  })
  if (!response.ok) throw new Error(await errorMessage(response))
  return response.json()
}

/** Which titles the rate page lists, as [kind, label]. */
export const RATE_KINDS = [
  ['all', 'All'],
  ['movie', 'Films'],
  ['tv', 'Shows'],
  ['disc', 'My discs'],
]

/**
 * One page of titles still to rate (`/api/watching/rate`). Stored rows only.
 *
 * @param {string} kind  One of `RATE_KINDS`.
 * @param {number} page  Zero-based.
 * @param {AbortSignal} [signal]
 * @returns {Promise<{cards: any[], has_more: boolean, pool_empty: boolean}>}
 */
export async function fetchRateList(kind, page, signal) {
  const response = await apiFetch(
    `/api/watching/rate?kind=${encodeURIComponent(kind)}&page=${page}`,
    { signal },
  )
  if (!response.ok) throw new Error(await errorMessage(response))
  return response.json()
}

/** The key a card goes by: a film and a show can share a TMDB id.
 *
 * @param {{media_type: string, tmdb_id: number}} card
 */
export function cardKey(card) {
  return `${card.media_type}-${card.tmdb_id}`
}

/**
 * Rates a title seen before the log, or clears its rating (`rating: null`).
 * A refusal with a sentence is shown as is.
 *
 * @param {{media_type: string, tmdb_id: number, title: string, year: number | null, poster_url: string | null}} card
 * @param {number | null} rating
 */
export async function rateTitle(card, rating) {
  const response = await apiFetch('/api/watching/rate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      media_type: card.media_type,
      tmdb_id: card.tmdb_id,
      title: card.title,
      year: card.year,
      poster_url: card.poster_url,
      rating,
    }),
  })
  if (!response.ok) throw new Error(await saveError(response))
  return response.json()
}

/** @param {Response} response */
async function saveError(response) {
  const message = await errorMessage(response)
  // errorMessage reads a list-form 422's first `msg`; with none it falls to
  // the status line, which is no help on a form.
  return message.startsWith('The server answered') && response.status === 422
    ? SAVE_FAILED
    : message
}

/**
 * The movie discs for one shelf view (`unwatched`, `upgrade` or
 * `on_service`), with the counts of all three views.
 *
 * @param {string} view
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>}
 */
export async function fetchDiscs(view, signal) {
  const response = await apiFetch(
    `/api/watching/discs?view=${encodeURIComponent(view)}`,
    { signal },
  )
  if (!response.ok) throw new Error(await errorMessage(response))
  return response.json()
}
