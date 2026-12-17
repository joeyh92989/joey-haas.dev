// @ts-check
import { ADMIN_KEYS } from './adminQueries.js'

/**
 * Marks the shared items read stale and waits for the re-read of every page
 * that shows it. Every admin writer that changes what `GET /api/items`
 * returns calls this with the client it captured while mounted (so it still
 * works after the page is gone), and awaits it before clearing its busy
 * state. Admin only: the public pages never import it.
 *
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {Promise<void>}
 */
export function refreshItems(client) {
  return client.invalidateQueries({ queryKey: ADMIN_KEYS.items })
}
