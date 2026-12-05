import { flushSync } from 'react-dom'

/** The toolbar both views of the shelf draw (`ShelfControls`). */
export const TOOLBAR_SELECTOR = '[data-shelf-toolbar]'

const REDUCED = '(prefers-reduced-motion: reduce)'
/** How long to wait for the new view's toolbar before showing it anyway. */
const READY_MS = 1500

/** The toolbar's distance from the top of the viewport, or null if it is not on the page. */
export function toolbarTop() {
  const toolbar = document.querySelector(TOOLBAR_SELECTOR)
  return toolbar ? toolbar.getBoundingClientRect().top : null
}

/** The page root each view draws (`data-view-page`): cards and spines are one page. */
export const pageOf = (view) => (view === '3d' ? '3d' : 'cards')

/**
 * Resolves once the target view's page root is in the document with its
 * toolbar inside, or after `ms`. React Router wraps navigation in
 * `startTransition`, so the old page is still on screen when `navigate`
 * returns, and both pages draw a toolbar: the page marker tells them apart.
 */
export function pageReady(view, ms = READY_MS) {
  const selector = `[data-view-page="${pageOf(view)}"] ${TOOLBAR_SELECTOR}`
  return new Promise((resolve) => {
    const start = performance.now()
    const check = () => {
      if (document.querySelector(selector)) resolve()
      else if (performance.now() - start > ms) resolve()
      else requestAnimationFrame(check)
    }
    check()
  })
}

const NAMES = {
  cards: 'Games shelf, cards view',
  spines: 'Games shelf, spines view',
  '3d': '3D shelf',
}

/**
 * Says which view the visitor is now on, politely, through one visually hidden
 * live region (the app has no shared announcer). The text is cleared first so
 * the same view announced twice is read twice.
 *
 * @param {string} view - `cards`, `spines` or `3d`.
 */
export function announceView(view) {
  let region = document.getElementById('view-announcer')
  if (!region) {
    region = document.createElement('div')
    region.id = 'view-announcer'
    region.className = 'visually-hidden'
    region.setAttribute('role', 'status')
    region.setAttribute('aria-live', 'polite')
    document.body.append(region)
  }
  region.textContent = ''
  const text = NAMES[view]
  if (text) requestAnimationFrame(() => (region.textContent = text))
}

// A second switch while one runs navigates directly, with no transition.
let running = false

/**
 * The query a view link carries to the other view: everything in the current
 * one, with `view` set for the spines layout and dropped otherwise (3D has no
 * layouts of its own).
 *
 * @param {string} search - `location.search`.
 * @param {{spines?: boolean}} [options]
 * @returns {string} Empty, or starting with `?`.
 */
export function carriedSearch(search, { spines = false } = {}) {
  const params = new URLSearchParams(search)
  params.delete('view')
  if (spines) params.set('view', 'spines')
  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * Switches between the cards and 3D views of the shelf without a jump. Records
 * where the toolbar sits in the viewport and hands it to the next page in the
 * location state (`{ viewSwitch: { toolbarTop, view } }`, read by `useRouteFocus`,
 * which restores it instead of scrolling to the top). Where the browser can,
 * the navigation runs inside `document.startViewTransition` for a cross-fade
 * (the CSS in `base.css` sets its 250 ms); reduced motion and browsers without
 * the API navigate directly.
 *
 * React Router's own `viewTransition` needs a data router, and this app uses
 * the declarative one, hence `flushSync` here, and since the router still commits inside
 * `startTransition` the callback returns `pageReady`: the new page's snapshot is
 * taken when that promise settles.
 *
 * @param {import('react-router').NavigateFunction} navigate
 * @param {string} to - The target path and query.
 * @param {{ load?: () => Promise<unknown>, view?: string }} [options] - `load` fetches the
 *   target's lazy chunk first, so the transition does not fade to a fallback;
 *   `view` names the view chosen (`cards`, `spines`, `3d`), for focus.
 * @returns {Promise<void>}
 */
export async function switchView(navigate, to, { load, view } = {}) {
  const state = { viewSwitch: { toolbarTop: toolbarTop(), view } }
  const go = () => navigate(to, { state })
  const animate =
    !running &&
    typeof document.startViewTransition === 'function' &&
    !window.matchMedia?.(REDUCED).matches
  if (!animate) {
    go()
    return
  }
  running = true
  try {
    await load?.()
  } catch {
    // The route's own Suspense and error handling take over.
  }
  try {
    const transition = document.startViewTransition(() => {
      flushSync(go)
      return pageReady(view)
    })
    // Skipped or interrupted transitions reject these; nothing waits on them.
    transition.ready?.catch(() => {})
    transition.updateCallbackDone?.catch(() => {})
    transition.finished?.catch(() => {}).then(() => (running = false))
    if (!transition.finished) running = false
  } catch {
    running = false
    go()
  }
}

/**
 * An `onClick` for a view link: a plain left click runs `switchView`; a
 * modified click or middle click keeps the browser's own link behaviour.
 *
 * @param {import('react-router').NavigateFunction} navigate
 * @param {string} to
 * @param {{ load?: () => Promise<unknown>, view?: string }} [options]
 * @returns {(event: import('react').MouseEvent) => void}
 */
export function viewLinkClick(navigate, to, options) {
  return (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    event.preventDefault()
    switchView(navigate, to, options)
  }
}
