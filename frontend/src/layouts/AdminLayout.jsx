import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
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
import {
  ADMIN_KEYS,
  onSessionEnded,
  readQuery,
  rearmSessionEnded,
} from '../lib/adminQueries.js'
import { apiFetch, loginUrl } from '../lib/api.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useRouteFocus } from '../lib/useRouteFocus.js'

/** The Add pages' badges from the counts: nothing where nothing waits. */
function intakeBadges(counts) {
  const badges = {}
  for (const area of ['shelf', 'closet']) {
    const value = counts?.[area]
    if (value) badges[`intake.${area}`] = { value, words: 'to check' }
  }
  return badges
}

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
 * The badges come from three small reads through the admin query client,
 * each made once on sign-in: the closet counts (the Closet area's badge,
 * the flagged figure; read again on the way into the Closet area), the
 * intake counts (the Add pages' badges; read again on the way into an Add
 * page) and the pending submissions count. A read that fails shows no badge.
 * The layout reads no rows: Home and Jobs read the shelf rows themselves.
 *
 * Routed pages get the layout's outlet context plus five callbacks that
 * update or re-read the layout's own badges (they touch only the matching key,
 * so a page calling one from an effect does not retrigger itself):
 * `setClosetUntagged` and `setClosetReview`, which the Closet and Review
 * pages call with the figure they just read (the cached counts take it),
 * `refreshIntakeCounts`, which a sitting calls
 * after it changes what is left to check, `refreshItems`, which an add calls
 * so the shelf rows are read again where something shows them, and
 * `setSubmissionsPending`, which Submissions calls after each decision with
 * the pending figure it read (the cached count takes it).
 */
export default function AdminLayout() {
  const context = useOutletContext()
  const queryClient = useQueryClient()
  const setSiteSignedIn = context?.setSignedIn
  const [status, setStatus] = useState('checking')
  const [email, setEmail] = useState(null)
  const [slow, setSlow] = useState(false)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const signOutBusy = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const signedOutHere = useRef(false)
  const [searchParams] = useSearchParams()
  const { pathname } = useLocation()
  const mainRef = useRouteFocus()
  const denied = searchParams.get('error') === 'access_denied'
  const signedIn = status === 'signed-in'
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

  // Once on sign-in. A failed read leaves the data undefined: no badge.
  const closetCounts = useQuery({
    ...readQuery(ADMIN_KEYS.closetCounts),
    enabled: signedIn,
  }).data
  const intakeCounts = useQuery({
    ...readQuery(ADMIN_KEYS.intakeCounts),
    enabled: signedIn,
  }).data
  const submissionsCount = useQuery({
    ...readQuery(ADMIN_KEYS.submissionsCount),
    enabled: signedIn,
  }).data
  const closetReview =
    typeof closetCounts?.flagged === 'number' ? closetCounts.flagged : null
  const submissionsPending =
    typeof submissionsCount?.pending === 'number'
      ? submissionsCount.pending
      : null

  // Read again on the way into the Closet area (a nightly opinion or a season
  // turn changes the count without any page here writing) and into an Add
  // page (the nightly reads photos while nobody is looking), not on leaving.
  // The first render is not a way in: the query's own mount read covers it.
  const wasInCloset = useRef(inCloset)
  const wasInAdd = useRef(inAdd)
  useEffect(() => {
    const entered = inCloset && !wasInCloset.current
    wasInCloset.current = inCloset
    if (signedIn && entered) {
      queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.closetCounts })
    }
  }, [inCloset, signedIn, queryClient])
  useEffect(() => {
    const entered = inAdd && !wasInAdd.current
    wasInAdd.current = inAdd
    if (signedIn && entered) {
      queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.intakeCounts })
    }
  }, [inAdd, signedIn, queryClient])

  // The pages' callbacks: each re-reads only the layout's matching key (or,
  // for the rows, the shelf rows where a page shows them).
  /**
   * A closet page read `value` of `field` and says so: the cached counts take
   * it, so the badge follows at once with no second request. With no cached
   * counts the layout's own read is in flight or pending, so there is nothing
   * to update. A non-number (a bare call) re-reads the counts.
   * @param {'flagged'|'untagged'} field
   */
  const closetCountsChanged = useCallback(
    (field) => (value) => {
      if (typeof value !== 'number') {
        queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.closetCounts })
        return
      }
      queryClient.setQueryData(ADMIN_KEYS.closetCounts, (old) =>
        old ? { ...old, [field]: value } : old,
      )
    },
    [queryClient],
  )
  const setClosetUntagged = useMemo(
    () => closetCountsChanged('untagged'),
    [closetCountsChanged],
  )
  const setClosetReview = useMemo(
    () => closetCountsChanged('flagged'),
    [closetCountsChanged],
  )
  const refreshItems = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.items }),
    [queryClient],
  )
  const refreshIntakeCounts = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.intakeCounts }),
    [queryClient],
  )
  // Submissions passes the pending figure it just read: take it, no re-read.
  const refreshSubmissions = useCallback(
    (value) => {
      if (typeof value === 'number') {
        queryClient.setQueryData(ADMIN_KEYS.submissionsCount, {
          pending: value,
        })
        return
      }
      queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.submissionsCount })
    },
    [queryClient],
  )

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
                setClosetUntagged,
                setClosetReview,
                refreshIntakeCounts,
                refreshItems,
                setSubmissionsPending: refreshSubmissions,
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
