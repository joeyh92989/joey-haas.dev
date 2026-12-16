import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { createAdminQueryClient } from '../lib/adminQueries.js'

/**
 * Renders `ui` inside a `QueryClientProvider` with the admin client from the
 * factory, but with no retries and no garbage collection, so a test sees one
 * request and keeps its cache. Returns `render`'s result plus the `client`.
 * `queryDefaults` replaces more of the defaults (`retryDelay`, say).
 *
 * @param {import('react').ReactElement} ui
 * @param {NonNullable<import('@tanstack/react-query').DefaultOptions['queries']>} [queryDefaults]
 */
export function renderWithAdminClient(ui, queryDefaults = {}) {
  const client = createAdminQueryClient({
    retry: false,
    gcTime: Infinity,
    ...queryDefaults,
  })
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return { ...render(ui, { wrapper }), client }
}
