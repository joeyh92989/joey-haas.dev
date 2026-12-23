// @ts-check
/**
 * The owner's edits to a comic series, shared by the series page, the issue
 * page and the admin comic page.
 *
 * `setMark` is the one write for owned and read (a POST to the mark route).
 * `toggleSkip` reads the stored row (`GET /api/items/{id}`, the owner's own
 * ranges), edits the text with `lib/comics.js` and PATCHes it. Validation is
 * the server's: a refusal throws an Error whose message is the API's
 * `detail`.
 */
import { apiFetch, errorMessage } from './api.js'
import { compactRanges, expandRanges } from './comics.js'
import { setStatus } from './statusMoves.js'

const path = (id) => `/api/items/${encodeURIComponent(id)}`

async function stored(id) {
  const response = await apiFetch(path(id))
  if (!response.ok) throw new Error(await errorMessage(response))
  return response.json()
}

async function patch(id, changes) {
  const response = await apiFetch(path(id), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  })
  if (!response.ok) {
    throw new Error(
      await errorMessage(response, {
        conflictFallback: 'Couldn’t save that change.',
      }),
    )
  }
}

/**
 * Sets one book to missing, owned or read: the one write behind every tap on
 * a cover (the series page, the issue page, the admin page). The marks on the
 * issue rows are the record; the server keeps the range text and `read_to`
 * in step. `to` marks every issue from `n` through it (a whole edition).
 *
 * @param {string} id - The series' item id.
 * @param {number} n
 * @param {'missing'|'owned'|'read'} state
 * @param {number} [to]
 * @param {{read_on?: string|null,
 *   restore?: {number: number, read_on: string|null}[]}} [dates] - Left out,
 *   an issue that becomes read is dated today.
 * @returns {Promise<object>} The series' comic state after the write, with
 *   what it did: `cleared`, `dated`, `newly_read`, `newly_owned`,
 *   `unskipped`.
 */
export async function setMark(id, n, state, to, dates) {
  const response = await apiFetch(
    `/api/comics/${encodeURIComponent(id)}/issues/${n}/mark`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, ...(to ? { to } : {}), ...dates }),
    },
  )
  // A 409 here is the route's own (an edition-held book can't go missing).
  if (!response.ok)
    throw new Error(await errorMessage(response, { ownConflicts: true }))
  return response.json()
}

/**
 * The date fields of an Undo: never today, and every date the mark cleared
 * handed back.
 *
 * @param {{number: number, read_on: string}[]} [cleared]
 */
export const undoDates = (cleared = []) => ({
  read_on: null,
  restore: cleared,
})

/**
 * The date fields of "Read earlier": takes away exactly the dates a mark
 * saved.
 *
 * @param {number[]} dated
 */
export const earlierDates = (dated) => ({
  read_on: null,
  restore: dated.map((number) => ({ number, read_on: null })),
})

/**
 * Numbers as `[from, to]` runs of neighbours, for one mark call each.
 *
 * @param {number[]} numbers
 * @returns {[number, number][]}
 */
export function numberRuns(numbers) {
  /** @type {[number, number][]} */
  const runs = []
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const last = runs.at(-1)
    if (last && n === last[1] + 1) last[1] = n
    else runs.push([n, n])
  }
  return runs
}

/**
 * Puts back what a first tap moved on the series itself (a Want that became
 * owned, To read): `previous` is the mark route's answer, only the fields
 * that changed.
 *
 * @param {string} id
 * @param {{owned_format?: string, status?: string}} previous
 */
export async function restoreSeries(id, previous) {
  if (previous.owned_format)
    await patch(id, { owned_format: previous.owned_format })
  if (previous.status) {
    const response = await setStatus(id, previous.status)
    if (!response.ok) throw new Error(await errorMessage(response))
  }
}

/** Skips or un-skips one issue (private; the API refuses a held one). */
export async function toggleSkip(id, n) {
  const row = await stored(id)
  const numbers = new Set(expandRanges(row.issues_skipped))
  if (numbers.has(n)) numbers.delete(n)
  else numbers.add(n)
  await patch(id, { issues_skipped: compactRanges(numbers) })
}

/** Skips one issue, leaving a skip already there: safe to send again. */
export async function skipIssue(id, n) {
  const row = await stored(id)
  const numbers = new Set(expandRanges(row.issues_skipped))
  if (numbers.has(n)) return
  numbers.add(n)
  await patch(id, { issues_skipped: compactRanges(numbers) })
}
