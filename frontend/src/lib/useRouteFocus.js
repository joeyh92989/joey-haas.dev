import { useEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'
import { TOOLBAR_SELECTOR } from './viewSwitch.js'

/** How many animation frames to wait for the new view's toolbar. */
const TOOLBAR_FRAMES = 120
/** Frames to keep the toolbar in place after it first shows (about a second). */
const SETTLE_FRAMES = 60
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
 * chosen (or the group of view links, where the page has no link to itself).
 *
 * @returns {import('react').RefObject<HTMLElement>} Attach to <main>.
 */
export function useRouteFocus() {
  const mainRef = useRef(null)
  const { pathname, hash, state } = useLocation()
  const navigationType = useNavigationType()
  const previous = useRef(pathname)

  useEffect(() => {
    if (pathname === previous.current) return
    previous.current = pathname
    if (navigationType !== 'PUSH' || hash) return
    if (state?.viewSwitch) return keepPlace(state.viewSwitch)
    window.scrollTo(0, 0)
    const main = mainRef.current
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
    // `state` is read only when the pathname changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, hash, navigationType])

  return mainRef
}

/**
 * Puts the new view's toolbar where the old one was and focuses the view link.
 * Waits frame by frame for the toolbar, since the page may still be loading,
 * then keeps it there for about a second while the page settles (a line above
 * it arriving moves it), and stops at once when the visitor scrolls or presses
 * a key.
 *
 * @param {{toolbarTop: number|null, view?: string}} recorded
 * @returns {() => void} Cancels the watch.
 */
function keepPlace({ toolbarTop, view }) {
  const INPUTS = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  let frame = 0
  let waiting = TOOLBAR_FRAMES
  let settling = SETTLE_FRAMES
  let focused = false
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const type of INPUTS) window.removeEventListener(type, stop)
  }
  const align = (toolbar) => {
    if (typeof toolbarTop !== 'number') return
    const delta = toolbar.getBoundingClientRect().top - toolbarTop
    if (Math.abs(delta) > TOLERANCE) window.scrollBy(0, delta)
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
    if (!toolbar) {
      if (waiting-- > 0) frame = requestAnimationFrame(tick)
      else stop()
      return
    }
    align(toolbar)
    if (!focused) {
      focused = true
      focusLink()
    }
    if (settling-- > 0) frame = requestAnimationFrame(tick)
    else stop()
  }
  for (const type of INPUTS) {
    window.addEventListener(type, stop, { passive: true })
  }
  tick()
  return stop
}
