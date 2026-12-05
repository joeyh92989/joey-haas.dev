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

/** Resolves once the toolbar is in the page, or after `ms`. */
function toolbarReady(ms = READY_MS) {
  return new Promise((resolve) => {
    const start = performance.now()
    const check = () => {
      if (document.querySelector(TOOLBAR_SELECTOR)) resolve()
      else if (performance.now() - start > ms) resolve()
      else requestAnimationFrame(check)
    }
    check()
  })
}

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
 * the declarative one, hence `flushSync` here: the transition's snapshot of
 * the new page is taken when the callback's promise settles.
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
    typeof document.startViewTransition === 'function' &&
    !window.matchMedia?.(REDUCED).matches
  if (!animate) {
    go()
    return
  }
  try {
    await load?.()
  } catch {
    // The route's own Suspense and error handling take over.
  }
  document.startViewTransition(async () => {
    flushSync(go)
    await toolbarReady()
  })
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
