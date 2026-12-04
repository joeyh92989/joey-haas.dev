import { Suspense } from 'react'
import NotFound from '../pages/NotFound.jsx'
import { useFlag } from '../lib/flags.js'

/**
 * Renders its children only when the named flag (lib/flags.js) is on. While
 * an 'admin' flag waits for the session check it shows RootLayout's loading
 * line; when off it shows the site's not-found page. Pass a lazy page, so its
 * chunk is requested only once the flag passes.
 */
export default function FlaggedRoute({ flag, children }) {
  const on = useFlag(flag)
  if (on === 'checking') return <Loading />
  if (!on) return <NotFound />
  return <Suspense fallback={<Loading />}>{children}</Suspense>
}

function Loading() {
  return (
    <p className="muted" role="status">
      Loading…
    </p>
  )
}
