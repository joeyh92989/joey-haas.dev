// @ts-check
/**
 * Saved looks (#836): one function per route of `backend/closet/looks_routes.py`
 * (and the apply route beside swap), plus the pure helpers the Looks page and
 * its sheets share. "Today" always comes from the server's week read, never
 * the browser's clock.
 *
 * Reads return the body and throw `Error('HTTP n')` on a failure. Writes
 * never throw on a refusal: they resolve `{ok, status, detail?, ...}`, where
 * `detail` is the string the server refused with.
 */
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch } from './api.js'
import { OCCASION_LABELS, shortDate } from './closet.js'
import { addDays, loadWeek } from './closetWeek.js'

const copy = adminCopy.closetLooks
const BASE = '/api/closet/looks'
const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** The longest a look's name can be (`MAX_NAME` in the backend). */
export const MAX_LOOK_NAME = 80
/** The slots a look needs (`CORE_SLOTS` in the backend). */
const CORE_SLOTS = ['top', 'bottom', 'shoes']
/** The most weeks the day list reads: today to today + 14 spans three. */
const MAX_WEEKS = 4

/**
 * @typedef {{slot: string, id: string, name?: string|null, status?: string,
 *   image?: string|null, primary_hex?: string|null, available?: boolean,
 *   in_wash?: boolean}} LookPiece
 * @typedef {{id: string, name: string, occasion: string|null, bike: boolean,
 *   last_applied_on?: string|null, garments: LookPiece[],
 *   available: boolean}} Look
 */

/**
 * `GET /api/closet/looks`: every look, newest first.
 *
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<Look[]>}
 */
export async function loadLooks({ signal } = {}) {
  const response = await apiFetch(BASE, { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/**
 * One write: the body is read for the look on success and the detail on a
 * refusal; a failed request is status 0.
 *
 * @param {string} path
 * @param {string} method
 * @param {object} [payload]
 * @returns {Promise<{ok: boolean, status: number, body?: any, detail?: string}>}
 */
async function send(path, method, payload) {
  let response
  try {
    response = await apiFetch(path, {
      method,
      ...(payload === undefined
        ? {}
        : { headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    })
  } catch {
    return { ok: false, status: 0 }
  }
  /** @type {{ok: boolean, status: number, body?: any, detail?: string}} */
  const out = { ok: response.ok, status: response.status }
  if (response.status === 204) return out
  let body = null
  try {
    body = await response.json()
  } catch {
    // An answer with no body: nothing to read.
  }
  if (response.ok) {
    if (body) out.body = body
  } else if (typeof body?.detail === 'string') {
    out.detail = body.detail
  }
  return out
}

/**
 * `POST /api/closet/looks`.
 *
 * @param {{name: string, occasion?: string|null, bike?: boolean,
 *   garments: {slot: string, id: string}[]}} look
 */
export async function createLook(look) {
  const { body, ...rest } = await send(BASE, 'POST', look)
  return body ? { ...rest, look: body } : rest
}

/**
 * `PATCH /api/closet/looks/{id}`: any of `name`, `occasion` (null clears it)
 * and `bike`.
 *
 * @param {string} id
 * @param {{name?: string, occasion?: string|null, bike?: boolean}} fields
 */
export async function updateLook(id, fields) {
  const { body, ...rest } = await send(`${BASE}/${id}`, 'PATCH', fields)
  return body ? { ...rest, look: body } : rest
}

/**
 * `DELETE /api/closet/looks/{id}`. `missing` is the 404, which the page
 * treats as done.
 *
 * @param {string} id
 */
export async function deleteLook(id) {
  const { ok, status, detail } = await send(`${BASE}/${id}`, 'DELETE')
  return { ok, status, detail, missing: status === 404 }
}

/**
 * `POST /api/closet/plans/{day}/look`: put a look on a planned day and pin it.
 * `busy` is the 409 while the planner runs, `missing` the 404 for a day with
 * no plan, `lookGone` the 404 for a look that was deleted, and `moved`
 * the later days the follow-on check planned again.
 *
 * @param {string} day 'YYYY-MM-DD'
 * @param {string} lookId
 */
export async function applyLook(day, lookId) {
  const { body, ...rest } = await send(
    `/api/closet/plans/${day}/look`,
    'POST',
    {
      look_id: lookId,
    },
  )
  return {
    ...rest,
    busy: rest.status === 409 && rest.detail !== 'That outfit was worn',
    lookGone: rest.status === 404 && rest.detail === 'No such look',
    missing: rest.status === 404 && rest.detail !== 'No such look',
    moved: Array.isArray(body?.moved) ? body.moved : [],
  }
}

/**
 * The pieces as a look is saved: slot and id only.
 *
 * @param {{slot: string, id: string}[]} tiles
 */
export function lookGarments(tiles) {
  return tiles.map((tile) => ({ slot: tile.slot, id: tile.id }))
}

/**
 * The core slots an outfit lacks. A look needs a top, bottom and shoes.
 *
 * @param {{slot: string}[]} tiles
 * @returns {string[]}
 */
export function missingCore(tiles) {
  const have = new Set(tiles.map((tile) => tile.slot))
  return CORE_SLOTS.filter((slot) => !have.has(slot))
}

/** What a missing core slot is called in a sentence. */
const NEEDS = { top: 'a top', bottom: 'a bottom', shoes: 'shoes' }

/**
 * Why an outfit cannot be saved as a look yet, or null when it can: a core
 * slot is empty, or a piece is only a photo the closet does not hold.
 *
 * @param {{slot: string, transient?: boolean}[]} tiles
 * @returns {string|null}
 */
export function saveBlock(tiles) {
  if (tiles.some((tile) => tile.transient)) return copy.savePhoto
  const lacking = missingCore(tiles)
  if (lacking.length === 0) return null
  return copy.saveNeeds(
    joined(lacking.map((slot) => /** @type {any} */ (NEEDS)[slot])),
  )
}

/**
 * The tiles for a recorded outfit (`{slot, id}` only): each is the tile the
 * page already holds for that piece, else a bare one named for its slot.
 *
 * @param {{slot: string, id: string}[]} recorded
 * @param {{slot: string, id: string, name?: string}[][]} pools Tiles the page
 *   has (the lead, the alternatives).
 */
export function knownTiles(recorded, pools) {
  const all = pools.flat()
  return recorded.map((piece) => {
    const known = all.find((tile) => tile.id === piece.id)
    if (known) return known
    const words =
      /** @type {Record<string, string>} */ (NEEDS)[piece.slot] ?? piece.slot
    return {
      slot: piece.slot,
      id: piece.id,
      name: words.charAt(0).toUpperCase() + words.slice(1),
      image: null,
      primary_hex: null,
    }
  })
}

/**
 * Why a piece is out, as one word or phrase, or null when it is available.
 *
 * @param {LookPiece} piece
 * @returns {string|null}
 */
export function statusWord(piece) {
  if (piece.available !== false) return null
  const words = /** @type {Record<string, string>} */ (copy.status)
  return piece.status && piece.status in words && piece.status !== 'active'
    ? words[piece.status]
    : copy.status.moved
}

/** The key into `copy.why` for a piece that is out. */
function whyKey(/** @type {LookPiece} */ piece) {
  return piece.status && piece.status in copy.why && piece.status !== 'active'
    ? piece.status
    : 'moved'
}

/**
 * The pieces of a look that are out.
 *
 * @param {Pick<Look, 'garments'>} look
 */
export function unavailable(look) {
  return look.garments.filter((piece) => piece.available === false)
}

/** "a", "a and b", "a, b and c". */
function joined(/** @type {string[]} */ items) {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

/**
 * Why a look cannot be applied, naming each piece and its state; '' when it
 * can be.
 *
 * @param {Pick<Look, 'garments'|'available'>} look
 */
export function unavailableReason(look) {
  const out = unavailable(look)
  const whys = /** @type {Record<string, string>} */ (copy.why)
  const parts = out.map((piece) => `${piece.name} (${whys[whyKey(piece)]})`)
  const lacking = missingCore(look.garments)
  if (out.length === 0 && lacking.length === 0) return ''
  const lost = lacking.length
    ? [`it has ${joined(lacking.map((slot) => `no ${slot}`))}`]
    : []
  return copy.cannotApply([...parts, ...lost].join(', '))
}

/**
 * "Office, by bike", or "Any occasion".
 *
 * @param {{occasion: string|null, bike: boolean}} entry
 */
export function occasionWords(entry) {
  const label = entry.occasion
    ? /** @type {Record<string, string>} */ (
        OCCASION_LABELS[entry.occasion] ?? entry.occasion
      )
    : copy.anyOccasion
  return `${label}${entry.bike ? copy.bikeSuffix : ''}`
}

/**
 * "3 pieces · applied Dec 8".
 *
 * @param {Pick<Look, 'garments'|'last_applied_on'>} look
 */
export function lookMeta(look) {
  const when = look.last_applied_on
    ? copy.appliedOn(shortDate(look.last_applied_on))
    : copy.notApplied
  return `${copy.pieces(look.garments.length)} · ${when}`
}

/**
 * A name to start from when saving a day: its occasion and bike.
 *
 * @param {{occasion: string, bike: boolean}} entry
 */
export function defaultName(entry) {
  return occasionWords(entry)
}

/**
 * The days an apply can pick from, in order: today to `until` (the route's
 * window, the Week's `edit_until`). A worn day and a day with no plan are
 * listed with the reason they are off.
 *
 * @param {{days: {day: string, occasion: string, bike: boolean,
 *   state: string|null, plan: object|null}[]}[]} weeks
 * @param {string} today
 * @param {string} until
 * @returns {{day: string, today: boolean, occasion: string, bike: boolean,
 *   state: 'projected'|'pinned'|'worn'|'none', disabled: string|null}[]}
 */
export function applyDays(weeks, today, until) {
  const seen = new Set()
  const out = []
  for (const week of weeks) {
    for (const entry of week.days) {
      if (entry.day < today || entry.day > until || seen.has(entry.day))
        continue
      seen.add(entry.day)
      const state =
        entry.state === 'worn'
          ? 'worn'
          : !entry.plan
            ? 'none'
            : entry.state === 'pinned'
              ? 'pinned'
              : 'projected'
      out.push({
        day: entry.day,
        today: entry.day === today,
        occasion: entry.occasion,
        bike: entry.bike,
        state: /** @type {'projected'|'pinned'|'worn'|'none'} */ (state),
        disabled:
          state === 'worn'
            ? copy.sheet.worn
            : state === 'none'
              ? copy.sheet.notPlanned
              : null,
      })
    }
  }
  return out
}

/**
 * Read the weeks that cover today to `edit_until` and list their days for the
 * apply sheet.
 *
 * @param {{signal?: AbortSignal}} [options]
 * @throws When a week cannot be read.
 */
export async function loadApplyDays({ signal } = {}) {
  /** @type {any[]} */
  const weeks = []
  let at = null
  for (let i = 0; i < MAX_WEEKS; i += 1) {
    const read = await loadWeek(at, { signal })
    if (!read.ok) throw new Error(`HTTP ${read.status}`)
    const body = /** @type {any} */ (read.body)
    weeks.push(body)
    const last = body.days.at(-1)?.day
    if (!last || last >= body.edit_until) break
    at = addDays(last, 1)
  }
  const first = weeks[0]
  return applyDays(weeks, first.today, first.edit_until)
}
