// @ts-check
/**
 * The Trips pages' calls and pure helpers (#847): one function per route of
 * `backend/closet/trips_routes.py`, and the day list the form builds. Days are
 * ISO strings moved by UTC math, so no browser zone shifts one; "today" is the
 * caller's (`ownerDay()` in `formatDate.js`, the owner's Denver day).
 *
 * Reads return the body and throw `Error('HTTP n')` on a failure, so a page
 * wraps them in `withDeadline`. Writes never throw on a refusal: they return
 * `{ok, status, trip?, detail?}`, where `trip` is the full trip the server
 * sent back and `detail` the string the server refused with.
 */
import { apiFetch } from './api.js'

const BASE = '/api/closet/trips'
const DAY_MS = 24 * 3600 * 1000
const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** The most days a trip holds (`MAX_DAYS` in the backend). */
const MAX_DAYS = 31

/**
 * @typedef {{signal?: AbortSignal}} Options
 * @typedef {{day: string, occasion: string, low: number, high: number, wet?: boolean, snow?: boolean}} TripDay
 * @typedef {{ok: boolean, status: number, trip?: any, detail?: string}} WriteResult
 */

/**
 * @param {string} path
 * @param {Options} [options]
 */
async function read(path, { signal } = {}) {
  const response = await apiFetch(path, { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/**
 * @param {string} path
 * @param {string} method
 * @param {object} [payload] Sent as JSON when given.
 * @param {Options} [options]
 * @returns {Promise<WriteResult>}
 */
async function write(path, method, payload, { signal } = {}) {
  let response
  try {
    response = await apiFetch(path, {
      method,
      signal,
      ...(payload === undefined
        ? {}
        : { headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    })
  } catch (error) {
    if (/** @type {Error} */ (error)?.name === 'AbortError') throw error
    return { ok: false, status: 0 }
  }
  /** @type {WriteResult} */
  const out = { ok: response.ok, status: response.status }
  if (response.status === 204) return out
  let body
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (response.ok) {
    if (body) out.trip = body
  } else {
    const detail = detailOf(body?.detail)
    if (detail) out.detail = detail
  }
  return out
}

/**
 * The server's refusal as one line: a string as sent, or the first item of a
 * validation list ("field: message"). Undefined when there is nothing to read.
 *
 * @param {unknown} detail
 * @returns {string|undefined}
 */
function detailOf(detail) {
  if (typeof detail === 'string') return detail
  if (!Array.isArray(detail)) return undefined
  const item = detail.find((entry) => typeof entry?.msg === 'string')
  if (!item) return undefined
  const field = Array.isArray(item.loc)
    ? item.loc.filter((part) => part !== 'body').join('.')
    : ''
  return field ? `${field}: ${item.msg}` : item.msg
}

/** The path of one trip, its id URI-encoded. */
const one = (/** @type {string} */ id) => `${BASE}/${encodeURIComponent(id)}`

/** `GET /api/closet/trips`: every trip, as summaries. */
export const list = (/** @type {Options} */ options) => read(BASE, options)

/** `GET /api/closet/trips/{id}`: one trip with its packing list and day plans. */
export const get = (/** @type {string} */ id, /** @type {Options} */ options) =>
  read(one(id), options)

/**
 * `GET /api/closet/trips/{id}/pool`: the pieces a swap may choose for a day
 * and slot.
 */
export const pool = (
  /** @type {string} */ id,
  /** @type {string} */ day,
  /** @type {string} */ slot,
  /** @type {Options} */ options,
) =>
  read(
    `${one(id)}/pool?day=${encodeURIComponent(day)}&slot=${encodeURIComponent(slot)}`,
    options,
  )

/** `POST /api/closet/trips`. */
export const create = (
  /** @type {object} */ fields,
  /** @type {Options} */ options,
) => write(BASE, 'POST', fields, options)

/** `PATCH /api/closet/trips/{id}`: only the fields given change. */
export const update = (
  /** @type {string} */ id,
  /** @type {object} */ fields,
  /** @type {Options} */ options,
) => write(one(id), 'PATCH', fields, options)

/** `DELETE /api/closet/trips/{id}`. */
export const remove = (
  /** @type {string} */ id,
  /** @type {Options} */ options,
) => write(one(id), 'DELETE', undefined, options)

/** `POST /api/closet/trips/{id}/plan`: plan or re-plan. */
export const plan = (
  /** @type {string} */ id,
  /** @type {Options} */ options,
) => write(`${one(id)}/plan`, 'POST', undefined, options)

/** `PUT /api/closet/trips/{id}/swaps`: a null `garmentId` clears the swap. */
export const setSwap = (
  /** @type {string} */ id,
  /** @type {string} */ day,
  /** @type {string} */ slot,
  /** @type {string|null} */ garmentId,
  /** @type {Options} */ options,
) =>
  write(
    `${one(id)}/swaps`,
    'PUT',
    { day, slot, garment_id: garmentId },
    options,
  )

/** `PUT /api/closet/trips/{id}/checked`: tick or untick a packed piece. */
export const setChecked = (
  /** @type {string} */ id,
  /** @type {string} */ garmentId,
  /** @type {boolean} */ checked,
  /** @type {Options} */ options,
) =>
  write(
    `${one(id)}/checked`,
    'PUT',
    { garment_id: garmentId, checked },
    options,
  )

/**
 * The form's day list for a date range: one entry per date, at most 31. A date
 * the previous list already holds keeps that entry (the owner's edits); a new
 * date copies `dayOne`. Empty for a missing or reversed range.
 *
 * @param {string} start 'YYYY-MM-DD'.
 * @param {string} end 'YYYY-MM-DD'.
 * @param {TripDay[]} prev The days the form held.
 * @param {{occasion: string, low: number, high: number, wet?: boolean, snow?: boolean}} dayOne
 * @returns {TripDay[]}
 */
export function buildDays(start, end, prev, dayOne) {
  const from = Date.parse(`${start}T00:00:00Z`)
  const to = Date.parse(`${end}T00:00:00Z`)
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return []
  const count = Math.min(Math.round((to - from) / DAY_MS) + 1, MAX_DAYS)
  const held = new Map(prev.map((entry) => [entry.day, entry]))
  return Array.from({ length: count }, (_, n) => {
    const day = new Date(from + n * DAY_MS).toISOString().slice(0, 10)
    return held.get(day) ?? { ...dayOne, day }
  }).map(({ day, occasion, low, high, wet, snow }) => ({
    day,
    occasion,
    low,
    high,
    wet: Boolean(wet),
    snow: Boolean(snow),
  }))
}

/**
 * Where a trip's plan stands, as a key (the page's words live in adminCopy).
 *
 * @param {{planned: boolean, stale: boolean}} trip
 * @returns {'notPlanned'|'planned'|'stale'}
 */
export function tripStatus(trip) {
  if (!trip.planned) return 'notPlanned'
  return trip.stale ? 'stale' : 'planned'
}

/**
 * Upcoming trips (ending today or later, so one in progress counts), soonest
 * first, and past trips, latest first.
 *
 * @template {{starts_on: string, ends_on: string}} T
 * @param {T[]} trips
 * @param {string} today The owner's day, 'YYYY-MM-DD'.
 * @returns {{upcoming: T[], past: T[]}}
 */
export function groupByUpcoming(trips, today) {
  const upcoming = trips
    .filter((trip) => trip.ends_on >= today)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
  const past = trips
    .filter((trip) => trip.ends_on < today)
    .sort((a, b) => b.ends_on.localeCompare(a.ends_on))
  return { upcoming, past }
}
