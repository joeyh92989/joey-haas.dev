/**
 * API helpers for the authenticated parts of the site.
 *
 * Every call sends credentials so the session cookie set by api.joey-haas.dev
 * is included. That works because the site and the API share a registrable
 * domain, which makes the request same-site.
 */
export const API_URL = import.meta.env.VITE_API_URL || ''

/**
 * Fetches an API path with the session cookie attached. `options` are
 * `fetch`'s, so a caller can pass a `signal` to cancel the request.
 */
export function apiFetch(path, options = {}) {
  return fetch(`${API_URL}${path}`, { ...options, credentials: 'include' })
}

/** Full-page navigation target that starts the Google sign-in flow. */
export const loginUrl = `${API_URL}/api/auth/login`

/**
 * A failed response's error in words: the API's `detail` when it sent one,
 * else the status. A 409 from the catalogue means another refresh holds the
 * lock, which is worth saying plainly; a caller whose 409s mean something
 * else (intake's sittings) passes `ownConflicts` to read the detail instead.
 * A caller whose 409s are the route's own refusal ("not in the closet",
 * "already answered") passes `conflictFallback`: a 409 then reads the API's
 * string `detail`, else those words (#1077); it wins over `ownConflicts`.
 * Other statuses read as usual.
 *
 * @param {Response} response
 * @param {{ownConflicts?: boolean, conflictFallback?: string}} [options]
 */
export async function errorMessage(
  response,
  { ownConflicts = false, conflictFallback } = {},
) {
  if (response.status === 409 && conflictFallback !== undefined) {
    try {
      const body = await response.json()
      if (typeof body?.detail === 'string') return body.detail
    } catch {
      // Not JSON; the caller's words.
    }
    return conflictFallback
  }
  if (response.status === 409 && !ownConflicts) {
    return 'A refresh is already running'
  }
  try {
    const body = await response.json()
    if (typeof body.detail === 'string') return body.detail
    // FastAPI's validation errors: a list, each with a readable `msg`.
    if (Array.isArray(body.detail) && typeof body.detail[0]?.msg === 'string') {
      return body.detail[0].msg
    }
  } catch {
    // Not JSON; the status says enough.
  }
  return `The server answered ${response.status}`
}
