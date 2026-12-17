import { adminCopy } from '../../../content/adminCopy.js'
import { apiFetch } from '../../../lib/api.js'

/**
 * How the outfit on screen was chosen, for `POST /api/closet/wore`. A photo
 * match wins whatever happened after it, then a swapped piece, then an
 * alternative worn instead. Build around and From the closet plans stay
 * `planned`: the spec records those as the planner's pick, with the lock
 * on the plan, not as a source of their own.
 */
export function sourceOf(plan, lead) {
  if (plan?.match) return 'own'
  if (lead.swapped) return 'swapped'
  if (lead.alt) return 'alternative'
  return 'planned'
}
export const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** The chips' query for `GET /api/closet/today`. */
export function todayPath(choice) {
  if (!choice) return '/api/closet/today'
  const query = new URLSearchParams({
    occasion: choice.occasion,
    bike: String(choice.bike),
  })
  return `/api/closet/today?${query}`
}

/** Whether the piece is in the hamper now; a failed read says no. */
export async function inHamperNow(id) {
  try {
    const response = await apiFetch(`/api/closet/garments/${id}`)
    if (!response.ok) return false
    return Boolean((await response.json()).in_hamper)
  } catch {
    return false
  }
}

/** The answers with Needs wash right after Not today, the first (#831). */
export function withWash(kinds) {
  const wash = { kind: 'needs_wash', label: adminCopy.closetLaundry.needsWash }
  return [kinds[0], wash, ...kinds.slice(1)]
}
