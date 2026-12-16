/**
 * The laundry's helpers (#831): the routes' calls, the words after them and a
 * refusal in the route's own words. No React.
 */
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch, errorMessage } from './api.js'
import { ADMIN_KEYS, readCached } from './adminQueries.js'
import { denverDay } from './formatDate.js'
import { inHamper, shortDate } from './closet.js'

const copy = adminCopy.closetLaundry

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/**
 * A refused laundry write in the route's words. `errorMessage` names every
 * 409 for the catalogue lock; the laundry's 409s say a piece is not in the
 * closet, or that the undo is gone, and the route words them.
 */
export function laundryRefusal(response) {
  return errorMessage(response, { conflictFallback: copy.changedElsewhere })
}

/** `POST` (in) or `DELETE` (out) `/garments/{id}/hamper`. */
export function setHamper(id, inHamper, { signal } = {}) {
  return apiFetch(`/api/closet/garments/${id}/hamper`, {
    method: inHamper ? 'POST' : 'DELETE',
    signal,
  })
}

/** `POST /api/closet/laundry`: wash the whole hamper. */
export function doLaundry({ signal } = {}) {
  return apiFetch('/api/closet/laundry', { method: 'POST', signal })
}

/** `POST /api/closet/laundry/undo` with the answer's `ids` and `token`. */
export function undoLaundry({ ids, token }, { signal } = {}) {
  return apiFetch('/api/closet/laundry/undo', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ ids, token }),
    signal,
  })
}

/** The toast's words after a laundry run. */
export function washedWords(ids) {
  return ids.length ? copy.washed(ids.length) : copy.nothingToWash
}

/** The toast's words after Undo: what was put back, and what was left. */
export function undoneWords({ restored, skipped }) {
  const back = copy.putBack(restored.length)
  return skipped > 0 ? `${back}. ${copy.putBackSkipped(skipped)}` : back
}

/** The garment page's line: where the piece stands on laundry. */
export function hamperLine(garment) {
  if (garment.in_hamper_since) {
    const day = denverDay(garment.in_hamper_since)
    return day ? copy.inHamperSince(shortDate(day)) : copy.inHamper
  }
  // Derived from the wears (#832): in the wash with no time it went in.
  if (garment.in_hamper) return copy.inHamper
  return garment.last_washed_on
    ? copy.lastWashed(shortDate(garment.last_washed_on))
    : copy.notInHamper
}

/** Whether the route takes this piece: only a piece in the closet has laundry. */
export function hasLaundry(garment) {
  return garment.status === 'active' || garment.status === 'packed'
}

/**
 * The ids of the pieces in the hamper, for Week's hint on a day built around
 * one. A quiet read: any failure is an empty set, since the hint is a bonus
 * and the page must not draw an error for it.
 *
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {Promise<Set<string>>}
 */
export async function loadHamperIds(client) {
  try {
    const body = await readCached(client, ADMIN_KEYS.closetGarments)
    return new Set(
      (body.garments ?? []).filter(inHamper).map((garment) => garment.id),
    )
  } catch {
    return new Set()
  }
}

/**
 * After a write that changes garments: the garments read and the badge's
 * counts are read again. The garments are awaited, so the caller clears its
 * busy state on fresh data; the counts are not, so a slow counts read never
 * holds a navigation (#1080).
 *
 * @param {import('@tanstack/react-query').QueryClient} client
 */
export async function refreshGarments(client) {
  client.invalidateQueries({ queryKey: ADMIN_KEYS.closetCounts })
  await client.invalidateQueries({ queryKey: ADMIN_KEYS.closetGarments })
}
