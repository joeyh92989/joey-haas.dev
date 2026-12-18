import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { spine } from '../content/spine.js'
import { hasComics, hasGames, hasLists } from '../lib/snapshotPresence.js'
import { SPINE_TAB, SPINE_TAB_BADGE, SPINE_TABS } from './sharedClasses.js'

/**
 * Games · Comics · Lists · Watched · This week · What's next · Year in review · Taste Match · Tour ·
 * Daily game,
 * under the My Shelf name on each page (Spine Next spec, C13; Daily from the
 * daily puzzle spec, the one tab outside /shelf). Links, not ARIA tabs: each is its own
 * page with its own URL. Year in review stays current on every year's page.
 * A tab's optional `badge` is read as part of its name; none carries one now.
 * A type's tab is left out while the build's snapshot holds no public row of
 * that type (#125, shelf split).
 *
 * @param {object} props
 * @param {boolean} [props.games] Whether to show the Games tab; defaults to
 *   the build-time answer.
 * @param {boolean} [props.comics] Whether to show the Comics tab; defaults to
 *   the build-time answer.
 * @param {boolean} [props.lists] Whether to show the Lists tab; defaults to
 *   the build-time answer.
 */
export default function SpineTabs({
  games = hasGames,
  comics = hasComics,
  lists = hasLists,
}) {
  const { how } = spine.tabs
  const nav = useRef(null)
  const { pathname } = useLocation()
  const on3d = pathname.replace(/\/$/, '') === '/shelf/3d'
  // Fade the left edge once the row is scrolled (#652).
  const [scrolled, setScrolled] = useState(false)
  // On a phone the row scrolls sideways; keep the current tab fully in view,
  // clear of the edge fade. This moves only the row's own scrollLeft:
  // scrollIntoView would also scroll the page. A row that does not overflow
  // has nothing to scroll, and jsdom has no layout, so it is skipped there.
  useEffect(() => {
    const row = nav.current
    const tab = row?.querySelector('a.active')
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return
    const fade = parseFloat(getComputedStyle(row).paddingRight) || 0
    const rowBox = row.getBoundingClientRect()
    const tabBox = tab.getBoundingClientRect()
    const start = tabBox.left - rowBox.left + row.scrollLeft
    const end = start + tabBox.width
    if (start < row.scrollLeft) row.scrollLeft = start
    else if (end > row.scrollLeft + row.clientWidth - fade) {
      row.scrollLeft = end - row.clientWidth + fade
    }
  }, [pathname])
  useEffect(() => {
    const row = nav.current
    if (!row) return undefined
    const update = () => setScrolled(row.scrollLeft > 0)
    update()
    row.addEventListener('scroll', update, { passive: true })
    return () => row.removeEventListener('scroll', update)
  }, [pathname])
  return (
    <nav
      ref={nav}
      data-scrolled={scrolled || undefined}
      className={`spine-tabs ${SPINE_TABS}`}
      aria-label={`${spine.name} sections`}
    >
      {games && on3d && (
        // The 3D shelf is a view of Games (#794): the tab reads as current.
        <Link
          className={`active ${SPINE_TAB}`}
          to={spine.tabs.games.to}
          aria-current="page"
        >
          {spine.tabs.games.label}
        </Link>
      )}
      {games && !on3d && (
        <NavLink className={SPINE_TAB} to={spine.tabs.games.to}>
          {spine.tabs.games.label}
        </NavLink>
      )}
      {comics && (
        <NavLink className={SPINE_TAB} to={spine.tabs.comics.to}>
          {spine.tabs.comics.label}
        </NavLink>
      )}
      {lists && (
        <NavLink className={SPINE_TAB} to={spine.tabs.lists.to}>
          {spine.tabs.lists.label}
        </NavLink>
      )}
      <NavLink className={SPINE_TAB} to={spine.tabs.watched.to}>
        {spine.tabs.watched.label}
      </NavLink>
      <NavLink className={SPINE_TAB} to={spine.tabs.queue.to}>
        {spine.tabs.queue.label}
      </NavLink>
      <NavLink className={SPINE_TAB} to={spine.tabs.next.to}>
        {spine.tabs.next.label}
      </NavLink>
      <NavLink className={SPINE_TAB} to={spine.tabs.year.to}>
        {spine.tabs.year.label}
      </NavLink>
      {games && (
        <NavLink className={SPINE_TAB} to={spine.tabs.taste.to}>
          {spine.tabs.taste.label}
        </NavLink>
      )}
      <NavLink className={SPINE_TAB} to={how.to}>
        {how.label}
        {how.badge && (
          <span className={`spine-tab-badge ${SPINE_TAB_BADGE}`}>
            {' '}
            {how.badge}
          </span>
        )}
      </NavLink>
      <NavLink className={SPINE_TAB} to={spine.tabs.daily.to}>
        {spine.tabs.daily.label}
      </NavLink>
    </nav>
  )
}
