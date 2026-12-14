// @ts-check
import { apiFetch } from '../../../lib/api.js'

/**
 * Points a shelf row at a different source record, then re-fetches its
 * metadata server-side (#1085: shared by AdminItem and AdminComic).
 *
 * Two requests on purpose. The PATCH stores the link, and the type goes with
 * it: the refresh picks its adapter from the stored type, so a link without
 * it could hand one source's id to another's adapter. The refresh route then
 * fetches cover, creator and snapshot, so the browser never assembles
 * metadata it cannot verify. The route is the caller's: comics use their own,
 * which also replaces the issue snapshot (#950).
 *
 * A refused refresh does not undo the link. Network errors throw, as the
 * pages' own catch expects.
 *
 * @param {string} id
 * @param {{
 *   type: string,
 *   candidate: {external_source: string, external_id: string},
 *   refreshPath: string,
 * }} options
 * @returns {Promise<
 *   | {step: 'link'}
 *   | {step: 'refresh', linked: Record<string, unknown>}
 *   | {step: 'done', refreshed: Response}
 * >} `link`: the link was refused. `refresh`: linked (the PATCH's item, read
 *   here), but the refresh was refused. `done`: the refresh's response, body
 *   unread: AdminItem reads it, AdminComic re-reads the row instead.
 */
export async function relinkRecord(id, { type, candidate, refreshPath }) {
  const linked = await apiFetch(`/api/items/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type,
      external_source: candidate.external_source,
      external_id: candidate.external_id,
    }),
  })
  if (!linked.ok) return { step: 'link' }
  const refreshed = await apiFetch(refreshPath, { method: 'POST' })
  if (!refreshed.ok) return { step: 'refresh', linked: await linked.json() }
  return { step: 'done', refreshed }
}
