import { vi } from 'vitest'

const isItems = (filters) => filters?.queryKey?.[0] === '/api/items'

/**
 * Watches a query client for invalidations of the shared items read
 * (`ADMIN_KEYS.items`), still running them. `hold()` makes the next ones wait
 * until the returned `release()` is called, so a test can check that a writer
 * keeps its busy state until the re-read is done.
 *
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {{times: () => number, hold: () => () => void}}
 */
export function watchItemsInvalidation(client) {
  const real = client.invalidateQueries.bind(client)
  let gate = null
  const spy = vi
    .spyOn(client, 'invalidateQueries')
    .mockImplementation((filters, options) => {
      const run = real(filters, options)
      return isItems(filters) && gate ? gate.then(() => run) : run
    })
  return {
    times: () => spy.mock.calls.filter(([filters]) => isItems(filters)).length,
    hold() {
      let open
      gate = new Promise((resolve) => {
        open = resolve
      })
      return () => {
        gate = null
        open()
      }
    },
  }
}
