import { QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createAdminQueryClient } from '../lib/adminQueries.js'

/**
 * The admin route's parent (#1076): one query client for the admin session,
 * provided to everything below it. Loaded lazily by App.jsx, so the query
 * library stays out of the entry chunk and every public chunk.
 *
 * @param {{children: import('react').ReactNode}} props
 */
export default function AdminQueryRoot({ children }) {
  const [client] = useState(() => createAdminQueryClient())
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
