import { vi } from 'vitest'

const DISCOVER = '/api/recommendations?kind=discover'

/**
 * Watches a query client for `refreshRecs` runs, still running them. Counts
 * the invalidations of the Discover list key, which `refreshRecs` makes
 * exactly once per call, so `times()` is the number of calls.
 *
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {{times: () => number}}
 */
export function watchRecsInvalidation(client) {
  const spy = vi.spyOn(client, 'invalidateQueries')
  return {
    times: () =>
      spy.mock.calls.filter(([filters]) => filters?.queryKey?.[0] === DISCOVER)
        .length,
  }
}
