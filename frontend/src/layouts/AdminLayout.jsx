import { useQueryClient } from '@tanstack/react-query'
import { Suspense, useEffect, useRef, useState } from 'react'
import {
  Link,
  Outlet,
  useLocation,
  useOutletContext,
  useSearchParams,
} from 'react-router'
import AdminShell from '../components/AdminShell.jsx'
import RouteErrorBoundary from '../components/RouteErrorBoundary.jsx'
import { adminCopy } from '../content/adminCopy.js'
import {
  GATE,
  GATE_PANEL,
  GATE_TITLE,
  signInLink,
} from '../components/adminShellClasses.js'
import { WAKING } from '../content/status.js'
import LoadState from '../components/LoadState.jsx'
import { onSessionEnded, rearmSessionEnded } from '../lib/adminQueries.js'
import { apiFetch, loginUrl } from '../lib/api.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useRouteFocus } from '../lib/useRouteFocus.js'

/**
 * Loads the admin rows: Home's figures. Null until loaded, and left null when the request fails, since
 * every page that needs the rows to work loads its own.
 */
async function loadItems() {
  try {
    const response = await apiFetch('/api/items')
    if (!response.ok) return null
    const body = await response.json()
    return Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

/**
 * The closet's untagged count, for the Closet area's badge. Null when the
 * request fails: a missing badge is better than a page that breaks.
 */
async function loadUntagged() {
  try {
    const response = await apiFetch('/api/closet/garments')
    if (!response.ok) return null
    const body = await response.json()
    return typeof body?.counts?.untagged === 'number'
      ? body.counts.untagged
      : null
  } catch {
    return null
  }
}

/**
 * How many pieces Review has flagged, for the Closet area's badge. Null
 * when the request fails, like the untagged count.
 */
async function loadReview() {
  try {
    const response = await apiFetch('/api/closet/review')
    if (!response.ok) return null
    const body = await response.json()
    return typeof body?.tiles?.flagged === 'number' ? body.tiles.flagged : null
  } catch {
    return null
  }
}

/**
 * Intake entries left to check per area (`{shelf, closet}`), for the Add
 * pages' badges. Null when the request fails, like the closet counts.
 */
async function loadIntakeCounts() {
  try {
    const response = await apiFetch('/api/intake/counts')
    if (!response.ok) return null
    const body = await response.json()
    return body && typeof body === 'object' ? body : null
  } catch {
    return null
  }
}

/**
 * Suggestions waiting for a decision, for the Submissions page's badge. Null
 * when the request fails, like the intake counts.
 */
async function loadSubmissionsPending() {
  try {
    const response = await apiFetch('/api/submissions/count')
    if (!response.ok) return null
    const body = await response.json()
    return typeof body?.pending === 'number' ? body.pending : null
  } catch {
    return null
  }
}

/** The Add pages' badges from the counts: nothing where nothing waits. */
function intakeBadges(counts) {
  const badges = {}
  for (const area of ['shelf', 'closet']) {
    const value = counts?.[area]
    if (value) badges[`intake.${area}`] = { value, words: 'to check' }
  }
  return badges
}

/** The pages that reload the rows each time they open. */
const RELOAD_PATHS = ['/admin', '/admin/jobs']

/**
 * Every /admin route. It checks the session once, then renders the routed
 * page inside the admin shell; until then, and for every way that check can
 * go wrong, it renders a plain centred panel with no shell. A failed
 * sign-out stays in the shell (its line is in the account menu), so the
 * page and anything unsaved on it survive.
 *
 * The admin area is deliberately absent from the site navigation. That is
 * not a security control; the server-side session check is. It keeps a
 * personal site from looking like an app with a login wall.
 *
 * Routed pages get the layout's outlet context plus `items`, the admin rows
 * (null until loaded), reloaded each time Home or Jobs is opened, and
 * `setClosetUntagged`, which the Closet page calls with the count it last
 * read, so Home's figure follows an upload or a tagging run, and
 * `closetReview` / `setClosetReview`, the flagged count Review calls with
 * after every read, so the area's badge follows each decision, and
 * `refreshIntakeCounts`, which a sitting calls after it changes what is
 * left to check, so the Add pages' badges follow it, and `refreshItems`,
 * which an add calls so the Shelf count follows it, and
 * `setSubmissionsPending`, which Submissions calls with the pending count it
 * last read, so the page's badge follows each decision.
 */
export default function AdminLayout() {
  const context = useOutletContext()
  const queryClient = useQueryClient()
  const setSiteSignedIn = context?.setSignedIn
  const [status, setStatus] = useState('checking')
  const [email, setEmail] = useState(null)
  const [slow, setSlow] = useState(false)
  const [items, setItems] = useState(null)
  const [closetUntagged, setClosetUntagged] = useState(null)
  const [closetReview, setClosetReview] = useState(null)
  const [intakeCounts, setIntakeCounts] = useState(null)
  const [submissionsPending, setSubmissionsPending] = useState(null)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const signOutBusy = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const itemsLoaded = useRef(false)
  const reviewLoaded = useRef(false)
  const intakeLoaded = useRef(false)
  const signedOutHere = useRef(false)
  const [searchParams] = useSearchParams()
  const { pathname } = useLocation()
  const mainRef = useRouteFocus()
  const denied = searchParams.get('error') === 'access_denied'
  const signedIn = status === 'signed-in'
  // Home and Jobs read the rows for their figures and Recent changes.
  const onDashboard = RELOAD_PATHS.includes(pathname.replace(/\/+$/, ''))
  const inCloset = /^\/admin\/closet(\/|$)/.test(pathname)
  const inAdd = /^\/admin\/(collection|closet)\/add(\/|$)/.test(pathname)
  // The signed-in pages title themselves through AdminPageHeader.
  usePageTitle(signedIn ? null : 'Admin · Joey Haas')

  useEffect(() => {
    // The API sleeps on Render's free tier, so a first request after idle can
    // take ~30 seconds. Without this the page looks broken rather than slow.
    const timer = setTimeout(() => setSlow(true), 3000)

    let live = true
    apiFetch('/api/auth/me')
      .then(async (response) => {
        if (!live) return
        // Only the API saying no means signed out. A 502 while Render
        // deploys is the server, not the session, and must not offer sign-in.
        if (response.status === 401 || response.status === 403) {
          setStatus('signed-out')
          setSiteSignedIn?.(false)
          return
        }
        if (!response.ok) throw new Error(`status ${response.status}`)
        const data = await response.json()
        if (!live) return
        setEmail(data.email)
        setStatus('signed-in')
        setSiteSignedIn?.(true)
      })
      .catch(() => {
        if (live) setStatus('error')
      })
      .finally(() => clearTimeout(timer))

    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [attempt, setSiteSignedIn])

  useEffect(() => {
    // A query on any page got a 401/403: the client has purged its cache, so
    // show the signed-out gate. It renders no queries, so nothing re-asks.
    return onSessionEnded(queryClient, () => {
      signedOutHere.current = true
      setStatus('signed-out')
      setSiteSignedIn?.(false)
    })
  }, [queryClient, setSiteSignedIn])

  useEffect(() => {
    // Signed in again (a re-check): a later session end must be caught too.
    if (signedIn) rearmSessionEnded(queryClient)
  }, [signedIn, queryClient])

  useEffect(() => {
    // The shell, and the control that had focus, have just gone: start the
    // reader on the gate rather than at the top of the document.
    if (status === 'signed-out' && signedOutHere.current) {
      signedOutHere.current = false
      mainRef.current?.focus()
    }
  }, [status, mainRef])

  useEffect(() => {
    // Loaded once on sign-in, and again whenever Home or Jobs opens, so
    // their figures include what was changed on the other pages.
    if (!signedIn || (!onDashboard && itemsLoaded.current)) return
    let live = true
    loadItems().then((rows) => {
      if (!live || !rows) return
      itemsLoaded.current = true
      setItems(rows)
    })
    return () => {
      live = false
    }
  }, [signedIn, onDashboard])

  useEffect(() => {
    // Once per sign-in; the Closet page keeps it current.
    if (!signedIn) return
    let live = true
    loadUntagged().then((count) => {
      if (live && count !== null) setClosetUntagged(count)
    })
    return () => {
      live = false
    }
  }, [signedIn])

  useEffect(() => {
    // On sign-in, and again on the way into the Closet area: a nightly
    // opinion or a season turn changes the count without any page here
    // writing, and one small read is cheaper than a stale badge.
    if (!signedIn || (!inCloset && reviewLoaded.current)) return
    let live = true
    loadReview().then((count) => {
      if (!live || count === null) return
      reviewLoaded.current = true
      setClosetReview(count)
    })
    return () => {
      live = false
    }
  }, [signedIn, inCloset])

  useEffect(() => {
    // On sign-in, and again on the way into an Add page: the nightly reads
    // photos while nobody is looking, so the count can move on its own.
    if (!signedIn || (!inAdd && intakeLoaded.current)) return
    let live = true
    loadIntakeCounts().then((counts) => {
      if (!live || !counts) return
      intakeLoaded.current = true
      setIntakeCounts(counts)
    })
    return () => {
      live = false
    }
  }, [signedIn, inAdd])

  useEffect(() => {
    // Once per sign-in; the Submissions page keeps it current.
    if (!signedIn) return
    let live = true
    loadSubmissionsPending().then((count) => {
      if (live && count !== null) setSubmissionsPending(count)
    })
    return () => {
      live = false
    }
  }, [signedIn])

  /** Reloads the rows Home and the pages read. */
  function refreshItems() {
    loadItems().then((rows) => {
      if (rows) setItems(rows)
    })
  }

  function refreshIntakeCounts() {
    loadIntakeCounts().then((counts) => {
      if (counts) setIntakeCounts(counts)
    })
  }

  async function signOut() {
    // Only claim to be signed out if the server actually cleared the session.
    // Flipping the UI on a failed request would leave a valid 30-day cookie
    // behind while the page says otherwise — worst on a shared machine, where
    // the next visitor would still be authenticated.
    if (signOutBusy.current) return
    signOutBusy.current = true
    setSignOutFailed(false)
    setSigningOut(true)
    try {
      const response = await apiFetch('/api/auth/logout', { method: 'POST' })
      if (!response.ok) {
        setSignOutFailed(true)
        return
      }
    } catch {
      setSignOutFailed(true)
      return
    } finally {
      signOutBusy.current = false
      setSigningOut(false)
    }

    // Nothing cached may outlive the session.
    queryClient.clear()
    setEmail(null)
    setItems(null)
    setClosetUntagged(null)
    setClosetReview(null)
    setIntakeCounts(null)
    setSubmissionsPending(null)
    itemsLoaded.current = false
    reviewLoaded.current = false
    intakeLoaded.current = false
    signedOutHere.current = true
    setStatus('signed-out')
    setSiteSignedIn?.(false)
  }

  function retry() {
    setSlow(false)
    setStatus('checking')
    setAttempt((count) => count + 1)
  }

  if (signedIn) {
    return (
      <AdminShell
        email={email}
        onSignOut={signOut}
        signOutPending={signingOut}
        signOutFailed={signOutFailed}
        pageBadges={{
          ...intakeBadges(intakeCounts),
          ...(submissionsPending
            ? {
                submissions: {
                  value: submissionsPending,
                  words: 'to review',
                },
              }
            : {}),
        }}
        badges={
          closetReview
            ? { closet: { value: closetReview, words: 'to review' } }
            : {}
        }
      >
        {/* Keyed on the path, so an error on one page is not carried to the
            next; the shell stays up either way. */}
        <RouteErrorBoundary key={pathname}>
          <Suspense
            fallback={
              <p className="muted" role="status">
                Loading…
              </p>
            }
          >
            <Outlet
              context={{
                ...context,
                items,
                closetUntagged,
                setClosetUntagged,
                closetReview,
                setClosetReview,
                refreshIntakeCounts,
                refreshItems,
                setSubmissionsPending,
              }}
            />
          </Suspense>
        </RouteErrorBoundary>
      </AdminShell>
    )
  }

  return (
    <main id="main" ref={mainRef} tabIndex={-1} className={GATE}>
      <section className={GATE_PANEL}>
        <h1 className={GATE_TITLE}>Admin</h1>

        {denied && (
          <p className="admin-error" role="alert">
            That account is not authorized for this site.
          </p>
        )}

        {status === 'checking' && (
          <p className="muted" role="status">
            {slow ? WAKING : 'Checking your session…'}
          </p>
        )}

        {status === 'error' && <LoadState failed onRetry={retry} />}

        {status === 'signed-out' && (
          <>
            <p>{adminCopy.gate.signedOut}</p>
            <p>
              <a className={signInLink} href={loginUrl}>
                Sign in with Google
              </a>
            </p>
            <p>
              <Link to="/">{adminCopy.gate.home}</Link>
            </p>
          </>
        )}
      </section>
    </main>
  )
}
