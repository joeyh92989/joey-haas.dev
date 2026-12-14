// @ts-check
/**
 * The build-time snapshot of the public collection.
 *
 * `scripts/fetch-snapshot.mjs` writes the public API's response bodies,
 * verbatim, to `/snapshot/{name}.json` when the site is built, so the
 * showcase can paint before the free-tier backend wakes. They are static files
 * on the site's own origin, not API calls, which is why pages outside
 * /spine may read them.
 *
 * A missing snapshot is normal (a local build, or a build whose fetch
 * failed), and both Render and Vite answer an unknown path with index.html,
 * so a failed parse is treated exactly like a 404.
 */
import {
  isComicsBody,
  isListsBody,
  isMetaBody,
  isNextBody,
  isPickForMeBody,
  isSiteStatsBody,
  isStatsBody,
  isStatusBody,
} from './snapshotSchema.js'

/** Each snapshot's name and the shape its body must have to be used. */
const SHAPES = {
  items: Array.isArray,
  stats: isStatsBody,
  next: isNextBody,
  status: isStatusBody,
  comics: isComicsBody,
  lists: isListsBody,
  'site-stats': isSiteStatsBody,
  'pick-for-me': isPickForMeBody,
  meta: isMetaBody,
}

/**
 * Whether a body has the shape a snapshot of `name` must have; the live
 * API's answer is held to the same rule.
 *
 * @param {string} name
 * @param {unknown} body
 * @returns {boolean}
 */
export function isValidSnapshot(name, body) {
  return Object.hasOwn(SHAPES, name) && SHAPES[name](body)
}

/**
 * One request per snapshot per page load: Home's playing line and cover strip
 * both read `items`, and `max-age=0` means a second fetch is a second round
 * trip. A body is kept; a failure is not, so a later read can try again.
 */
const reads = new Map()

/** Forgets every cached read. For tests, which swap `fetch` between cases. */
export function resetSnapshotCache() {
  reads.clear()
}

/**
 * Reads one snapshot.
 *
 * @param {string} name One of the SHAPES keys.
 * @returns {Promise<any|null>} The parsed body, or null when it is missing,
 *   unreadable or the wrong shape. Never rejects.
 */
export function readSnapshot(name) {
  if (!Object.hasOwn(SHAPES, name)) return Promise.resolve(null)
  if (reads.has(name)) return reads.get(name)
  const read = fetchSnapshot(name).then((body) => {
    if (body === null && reads.get(name) === read) reads.delete(name)
    return body
  })
  reads.set(name, read)
  return read
}

async function fetchSnapshot(name) {
  const valid = SHAPES[name]
  try {
    const response = await fetch(`/snapshot/${name}.json`)
    if (!response.ok) return null
    const body = await response.json()
    return valid(body) ? body : null
  } catch {
    return null
  }
}
