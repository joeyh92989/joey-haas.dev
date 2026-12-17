// @ts-check
import { ADMIN_KEYS } from './adminQueries.js'

/**
 * Marks the recommendation reads stale (both lists and the watching list) and
 * waits for the re-read of every page that shows one. Every admin writer that
 * changes a recommendation (a store-list answer, a radar run) calls this with
 * the client it captured while mounted, so it still works after the page is
 * gone. It is what lets the two list reads keep a 30 s window. Admin only:
 * the public pages never import it.
 *
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {Promise<void>}
 */
export async function refreshRecs(client) {
  await Promise.all([
    client.invalidateQueries({ queryKey: ADMIN_KEYS.recsDiscover }),
    client.invalidateQueries({ queryKey: ADMIN_KEYS.recsRadar }),
    client.invalidateQueries({ queryKey: ADMIN_KEYS.recsWatching }),
  ])
}
