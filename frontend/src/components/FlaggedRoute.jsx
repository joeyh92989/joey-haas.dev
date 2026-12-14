import { Suspense } from 'react'
import { useFlag } from '../lib/flags.js'

/**
 * Renders its children only when the named flag (lib/flags.js) is on. While
 * an 'admin' flag waits for the session check it shows RootLayout's loading
 * line; when off it shows `fallback`, which the route passes in (the site's
 * NotFound page; a component may not import a page). Pass a lazy page as the
 * children, so its chunk is requested only once the flag passes.
 */
export default function FlaggedRoute({ flag, fallback = null, children }) {
  const on = useFlag(flag)
  if (on === 'checking') return <Loading />
  if (!on) return fallback
  return <Suspense fallback={<Loading />}>{children}</Suspense>
}

function Loading() {
  return (
    <p className="muted" role="status">
      Loading…
    </p>
  )
}
