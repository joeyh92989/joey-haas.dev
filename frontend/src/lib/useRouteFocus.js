import { useEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'
import { TOOLBAR_SELECTOR, announceView } from './viewSwitch.js'

/** How long the toolbar is kept in place once it shows, in ms. */
const SETTLE_MS = 1000
/** How long to wait for the toolbar before behaving as an ordinary push, in ms. */
const TOOLBAR_MS = 2000
const TOLERANCE = 1

/**
 * What a full page load does for free and a client-side route change does
 * not: start the new page at the top, and move focus into it so a screen
 * reader announces it and the next Tab starts in the content rather than
 * back in the masthead.
 *
 * Acts only when a link or navigate() pushes a new pathname. Not on the
 * first render (the browser has just loaded the page), not on a REPLACE
 * (the /collection redirects, which finish that same load), not on
 * back/forward (the browser restores the scroll it remembers), not on a
 * #fragment link, and not when only the query string changes.
 *
 * One push is kept in place instead: a switch between the shelf's cards and
 * 3D views (`location.state.viewSwitch`, set by `lib/viewSwitch.js`). It does
 * not scroll to the top or move focus to the heading. It scrolls so the
 * toolbar sits at the viewport offset it had on the other view, as soon as the
 * new page has drawn one, and focuses the view link for the view that was
 * chosen (the 3D page names itself with a hidden `aria-current` item) and
 * announces the view. If the toolbar never comes it falls back to the
 * ordinary push.
 *
 * @returns {import('react').RefObject<HTMLElement>} Attach to <main>.
 */
export function useRouteFocus() {
  const mainRef = useRef(null)
  const { pathname, hash, state } = useLocation()
  const navigationType = useNavigationType()
  const previous = useRef(pathname)
  // The view-switch watch outlives the effect run that started it: a replace
  // the shelf writes to the URL changes `navigationType` and must not end it.
  const watch = useRef(null)
  useEffect(() => () => watch.current?.(), [])

  useEffect(() => {
    if (pathname === previous.current) return
    previous.current = pathname
    if (navigationType !== 'PUSH' || hash) return
    const main = mainRef.current
    watch.current?.()
    watch.current = null
    if (state?.viewSwitch) watch.current = keepPlace(state.viewSwitch, main)
    else startAtTop(main)
    // `state` is read only when the pathname changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, hash, navigationType])

  return mainRef
}

/** What an ordinary push does: the top of the page, focus in its heading. */
function startAtTop(main) {
  window.scrollTo(0, 0)
  if (!main) return
  // The page's own heading names it best; <main> is the fallback, as on a
  // lazy admin page whose chunk is still loading.
  const heading = main.querySelector('h1')
  if (heading) {
    if (!heading.hasAttribute('tabindex')) {
      heading.setAttribute('tabindex', '-1')
    }
    heading.focus({ preventScroll: true })
  } else {
    main.focus({ preventScroll: true })
  }
}

/**
 * Puts the new view's toolbar where the old one was, focuses the current view
 * link and announces the view. Waits for the toolbar (the page may still be
 * loading); if it never comes, behaves as an ordinary push. Then keeps the
 * toolbar in place for about a second while the page settles (a line above it
 * arriving moves it), and stops at once when the visitor scrolls (the wheel, a
 * touch, a key, a dragged scrollbar) or presses a key.
 *
 * @param {{toolbarTop: number|null, view?: string}} recorded
 * @param {HTMLElement|null} main
 * @returns {() => void} Cancels the watch.
 */
function keepPlace({ toolbarTop, view }, main) {
  const INPUTS = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  let frame = 0
  let began = performance.now()
  let found = false
  let focused = false
  // Where the page was left by this hook; a scroll anywhere else is the visitor's.
  let ours = window.scrollY
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const type of INPUTS) window.removeEventListener(type, stop)
    window.removeEventListener('scroll', onScroll)
  }
  function onScroll() {
    if (Math.abs(window.scrollY - ours) > TOLERANCE) stop()
  }
  const align = (toolbar) => {
    if (typeof toolbarTop !== 'number') return
    const delta = toolbar.getBoundingClientRect().top - toolbarTop
    if (Math.abs(delta) <= TOLERANCE) return
    window.scrollBy(0, delta)
    ours = window.scrollY
  }
  const focusLink = () => {
    const target =
      (view && document.querySelector(`[data-view="${view}"]`)) ||
      document.querySelector('[data-view-group]')
    if (!target) return
    if (!target.matches('a, button') && !target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1')
    }
    target.focus({ preventScroll: true })
  }
  const tick = () => {
    const toolbar = document.querySelector(TOOLBAR_SELECTOR)
    const now = performance.now()
    if (!toolbar) {
      if (now - began < TOOLBAR_MS) frame = requestAnimationFrame(tick)
      else {
        stop()
        startAtTop(main)
      }
      return
    }
    if (!found) {
      found = true
      began = now
    }
    align(toolbar)
    if (!focused) {
      focused = true
      focusLink()
      announceView(view)
    }
    if (now - began < SETTLE_MS) frame = requestAnimationFrame(tick)
    else stop()
  }
  for (const type of INPUTS) {
    window.addEventListener(type, stop, { passive: true })
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  tick()
  return stop
}
