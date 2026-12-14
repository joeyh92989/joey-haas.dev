import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Outlet, useLocation } from 'react-router'
import RouteErrorBoundary from '../components/RouteErrorBoundary.jsx'
import SiteFooter from '../components/SiteFooter.jsx'
import SiteMast from '../components/SiteMast.jsx'
import { spineMeta as spine } from '../content/spineMeta.js'
import { moreItems } from '../lib/navMore.js'
import { apiFetch } from '../lib/api.js'
import { isSearchShortcut } from '../lib/searchKeys.js'
import { useAnalyticsBeacon } from '../lib/useAnalyticsBeacon.js'
import { useRouteFocus } from '../lib/useRouteFocus.js'

const STORAGE_KEY = 'theme'

// The dialog and its Base UI field load on first use, so the entry chunk skips
// them (#529). The chunk is fetched on idle and when the Search button is
// pointed at or focused, so it is usually there by the first press. A failed
// fetch must not take the page with it: `SearchBoundary` catches it and
// `resetSearchChunk` makes the next open fetch again.
let searchLoad
function loadSearch() {
  searchLoad ??= import('../components/SearchDialog.jsx').catch((error) => {
    searchLoad = undefined
    throw error
  })
  return searchLoad
}
let SearchDialog = lazy(loadSearch)

/** Starts the fetch early; a failure is left for the open to report. */
function preloadSearch() {
  loadSearch().catch(() => {})
}

function resetSearchChunk() {
  SearchDialog = lazy(loadSearch)
}

/** Renders nothing for a search that failed to load, and tells the layout. */
class SearchBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    this.props.onFail()
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

/**
 * Routes that break out of the 45rem reading column: the tracker's shelves
 * and item pages are grids of covers, not prose. /daily is a shelf tab, so it shares the shelf's frame
 * (the puzzle keeps its own narrower column). Each entry matches itself and
 * anything nested under it.
 */
const WIDE_ROUTES = ['/shelf', '/daily']

/**
 * Routes that bring their own frame: the admin shell replaces the masthead
 * and footer, and lays out its own pages.
 */
const SHELL_ROUTES = ['/admin']

/**
 * Routes laid out on the site's full 75rem measure rather than the reading
 * column: pages of cards and columns, not running prose. Matched exactly,
 * since '/' would otherwise match everything.
 */
const CONTENT_ROUTES = ['/', '/about', '/projects']

/**
 * Whether a pathname is one of the routes or nested under one.
 *
 * @param {string[]} routes Route prefixes.
 * @param {string} pathname The current location's pathname.
 * @returns {boolean} True for a listed route or a route nested under one.
 */
function isUnder(routes, pathname) {
  return routes.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  )
}

/**
 * Whether a pathname gets the wide layout.
 *
 * @param {string} pathname The current location's pathname.
 * @returns {boolean} True for a wide route or a route nested under one.
 */
function isWideRoute(pathname) {
  return isUnder(WIDE_ROUTES, pathname)
}

/**
 * The nav, in order.
 *
 * @returns {{to: string, label: string, end?: boolean, also?: string[]}[]}
 */
function navItems() {
  return [
    { to: '/', label: 'Home', end: true },
    { to: '/about', label: 'About' },
    { to: '/projects', label: 'Projects' },
    { to: spine.path, label: spine.name, also: [spine.tabs.daily.to] },
  ]
}

/**
 * Reads the persisted theme, falling back to dark.
 *
 * Dark is the brand default and is deliberately not derived from
 * prefers-color-scheme: a visitor's OS setting says nothing about which of
 * these two palettes the site should greet them with. Storage access is
 * guarded because it throws outright in some private-browsing modes.
 *
 * Keep the accepted values in step with the pre-paint script in index.html,
 * which performs the same check before this bundle loads.
 *
 * @returns {'dark' | 'light'} The theme to render on first paint.
 */
function readStoredTheme() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'dark'
  } catch {
    return 'dark'
  }
}

/**
 * Site chrome shared by every route: the masthead, the routed page and the
 * footer. The masthead is the same everywhere; only the page's width
 * changes with the route. The admin routes keep the theme and the outlet
 * context but render none of the chrome: AdminLayout brings the shell.
 */
export default function RootLayout() {
  const [theme, setTheme] = useState(readStoredTheme)
  // null until the session check answers: the beacon waits for it.
  const [signedIn, setSignedIn] = useState(null)
  // Set once AdminLayout has told us the session's state: a slower mount-time
  // check must not overwrite it (a cold API can answer a sign-out late).
  const told = useRef(false)
  // Whether the session is known: the check answered, or AdminLayout told us.
  const checked = useRef(false)
  const tellSignedIn = useCallback((value) => {
    told.current = true
    checked.current = true
    setSignedIn(value)
  }, [])
  const { pathname } = useLocation()
  const mainRef = useRouteFocus()
  const [searchOpen, setSearchOpen] = useState(false)
  // Once opened it stays mounted, closed, so it keeps its own state and exit.
  const [searchUsed, setSearchUsed] = useState(false)
  if (searchOpen && !searchUsed) setSearchUsed(true)
  // Any route change closes search (Back, a link behind the dialog), so it
  // never stays open over a page it was not opened on, or reopens later.
  const [searchPath, setSearchPath] = useState(pathname)
  if (searchPath !== pathname) {
    setSearchPath(pathname)
    if (searchOpen) setSearchOpen(false)
  }
  const shell = isUnder(SHELL_ROUTES, pathname)
  useAnalyticsBeacon(pathname, signedIn)

  useEffect(() => {
    // The admin shell has no masthead, and search is out of scope there.
    if (shell) return
    function handleKeyDown(event) {
      if (!isSearchShortcut(event, document.activeElement)) return
      event.preventDefault()
      setSearchOpen(true)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [shell])

  useEffect(() => {
    if (shell) return
    const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 2000))
    const cancel = window.cancelIdleCallback ?? clearTimeout
    const handle = idle(preloadSearch)
    return () => cancel(handle)
  }, [shell])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    // The admin shell's own AdminLayout asks /api/auth/me and tells us, so a
    // cold /admin load sends one request, not two. Leaving the shell untold
    // runs this check then.
    if (shell || checked.current) return
    // Fails quietly on purpose. This runs on every public page, and the
    // free-tier API is asleep most of the time; a footer that reported an
    // error because a session check timed out would be worse than a footer
    // that simply offers sign-in.
    let cancelled = false
    // quiet=1: a signed-out answer is 200 {signed_in: false}, not a 401 the
    // browser would log as a console error on every public page. An older API
    // ignores the parameter and answers 401, which reads as signed out too.
    apiFetch('/api/auth/me?quiet=1')
      .then(async (response) => {
        if (!response.ok) return false
        const body = await response.json().catch(() => null)
        return body?.signed_in !== false
      })
      .then((signedIn) => {
        if (cancelled) return
        checked.current = true
        if (!told.current) setSignedIn(signedIn)
      })
      .catch(() => {
        if (cancelled) return
        checked.current = true
        if (!told.current) setSignedIn(false)
      })
    return () => {
      cancelled = true
    }
  }, [shell])

  /**
   * Flips the theme and records the choice.
   *
   * Persisting here rather than in an effect keeps the stored value a record of
   * what the visitor actually chose: writing on mount would pin every first-time
   * visitor to today's default, so a future change of default would never reach
   * anyone who had merely visited.
   */
  function toggleTheme() {
    setTheme((current) => {
      const next = current === 'dark' ? 'light' : 'dark'
      try {
        localStorage.setItem(STORAGE_KEY, next)
      } catch {
        // A theme that cannot be persisted still applies for this visit.
      }
      return next
    })
  }

  // setSignedIn lets AdminLayout tell the public pages when its own session
  // check or sign-out changes the answer (#646).
  // `session` tells 'checking' from 'out', which `signedIn` cannot (feature
  // flags need it; lib/flags.js).
  const session = signedIn === null ? 'checking' : signedIn ? 'in' : 'out'
  const context = {
    signedIn: Boolean(signedIn),
    session,
    setSignedIn: tellSignedIn,
  }

  if (shell) {
    return (
      <div className="site site-admin">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {/* Not keyed on the path: AdminLayout stays mounted across admin
            pages, so its session check runs once, and keys its own. */}
        <RouteErrorBoundary>
          <Suspense
            fallback={
              <p className="muted" role="status">
                Loading…
              </p>
            }
          >
            <Outlet context={context} />
          </Suspense>
        </RouteErrorBoundary>
      </div>
    )
  }

  const wide = isWideRoute(pathname)
  // Render serves the prerendered pages at /about/ as well as /about.
  const path = pathname.replace(/\/+$/, '') || '/'
  const pageClass = wide
    ? 'page page-wide'
    : CONTENT_ROUTES.includes(path)
      ? 'page page-content'
      : 'page'

  return (
    <div className="site [&:has([data-route-loading])_.site-footer]:invisible">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SiteMast
        theme={theme}
        onToggleTheme={toggleTheme}
        items={navItems()}
        more={moreItems()}
        onOpenSearch={() => setSearchOpen(true)}
        onPreloadSearch={preloadSearch}
        searchOpen={searchOpen}
      />
      {searchUsed && (
        <SearchBoundary
          onFail={() => {
            resetSearchChunk()
            setSearchOpen(false)
            setSearchUsed(false)
          }}
        >
          <Suspense fallback={null}>
            <SearchDialog
              open={searchOpen}
              onClose={() => setSearchOpen(false)}
            />
          </Suspense>
        </SearchBoundary>
      )}

      <main id="main" ref={mainRef} tabIndex={-1} className={pageClass}>
        <RouteErrorBoundary key={pathname}>
          {/* Lazy pages (admin, the shelf, Daily, Stats) wait here. While the
              fallback shows, the footer is hidden (the `.site` rule above):
              with a one-line fallback it painted in view and jumped down when
              the chunk landed, and a hidden node is not a layout shift, so no
              per-route height is needed (#928, #978). */}
          <Suspense
            fallback={
              <p className="muted" role="status" data-route-loading>
                Loading…
              </p>
            }
          >
            {/* Routed pages read the session from here rather than each asking
                /api/auth/me again against a backend that may be asleep. */}
            <Outlet context={context} />
          </Suspense>
        </RouteErrorBoundary>
      </main>

      <SiteFooter signedIn={Boolean(signedIn)} />
    </div>
  )
}
