import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import AccountMenu from './AccountMenu.jsx'
import NavSheet from './NavSheet.jsx'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import { useRouteFocus } from '../lib/useRouteFocus.js'
import { ADMIN_AREAS, areaFor, currentPage, segmentsFor } from './adminAreas.js'
import { adminCopy } from '../content/adminCopy.js'
import { cx } from '../lib/cx.js'
import {
  APP,
  APP_DESKTOP,
  APP_DESKTOP_NARROW,
  APP_PHONE,
  AREA_ICON,
  AREA_LABEL,
  BADGE_PAGE,
  BADGE_RAIL,
  BADGE_SEGMENT,
  BADGE_TAB,
  MAIN,
  MAIN_DESKTOP,
  MAIN_PHONE,
  PHONE_TOP,
  RAIL,
  RAIL_COL,
  RAIL_NAV,
  SIDE,
  SIDE_COL,
  SIDE_KICKER,
  SIDE_LIST,
  SIDE_SMALL,
  SIDE_TITLE,
  SUBNAV,
  TAB_LABEL,
  TABS,
  pageLink,
  railLink,
  segmentLink,
  tabLink,
} from './adminShellClasses.js'

/** Below this width the rail and page list give way to tabs and segments. */
export const PHONE_QUERY = '(max-width: 900px)'

/**
 * An area's pending count as a warn badge, read out as part of the area's
 * name ("Closet, 9 to review"). Nothing when there is nothing pending.
 */
function AreaBadge({ badge, className }) {
  if (!badge?.value) return null
  return (
    <>
      <span className={className} aria-hidden="true">
        {badge.value > 99 ? '99+' : badge.value}
      </span>
      <span className="visually-hidden">{`, ${badge.value} ${badge.words}`}</span>
    </>
  )
}

/**
 * A page's pending count (the Add page's entries left to check), drawn
 * like an area's badge and read out as part of the page's name.
 */
function PageBadge({ page, badges, className }) {
  return page.badge ? (
    <AreaBadge badge={badges[page.badge]} className={className} />
  ) : null
}

/**
 * A page link marked current by the shell, not by NavLink's own matching:
 * NavLink without `end` would also mark a parent page (Closet) on its
 * child's path (/admin/closet/profile). Only the longest match is current.
 */
function PageLink({ page, current, className, children, onClick }) {
  return (
    <Link
      to={page.to}
      className={className}
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
    >
      {children}
    </Link>
  )
}

/**
 * One link per area, landing on its home. The rail (desktop) and the tab
 * bar (phone) differ only in their class and layout.
 */
function AreaLinks({ current, badges, labelClass, badgeClass, className }) {
  return ADMIN_AREAS.map((area) => {
    const active = area.key === current.key
    return (
      <Link
        key={area.key}
        to={area.home}
        className={className}
        aria-current={active ? 'true' : undefined}
      >
        <span className={AREA_ICON} aria-hidden="true">
          {area.icon}
        </span>
        <span className={labelClass}>{area.label}</span>
        <AreaBadge badge={badges[area.key]} className={badgeClass} />
      </Link>
    )
  })
}

/** The desktop's first column: the account menu and the areas. */
function AreaRail({ current, badges, account }) {
  return (
    <div className={cx('admin-rail', RAIL_COL)}>
      <div className={cx('admin-rail-stick', RAIL)}>
        <AccountMenu variant="rail" {...account} />
        <nav aria-label={adminCopy.shell.areas} className={RAIL_NAV}>
          <AreaLinks
            current={current}
            badges={badges}
            labelClass={AREA_LABEL}
            badgeClass={BADGE_RAIL}
            className={railLink}
          />
        </nav>
      </div>
    </div>
  )
}

/** Splits a page list into runs sharing a kicker; one unnamed run if none. */
function runs(pages) {
  const out = []
  for (const page of pages) {
    const last = out[out.length - 1]
    if (last && last.group === page.group) last.pages.push(page)
    else out.push({ group: page.group, pages: [page] })
  }
  return out
}

/** The desktop's second column: the current area's pages. */
function AreaPages({ area, pathname, pageBadges }) {
  const here = currentPage(area.pages, pathname)
  return (
    <aside className={cx('admin-side', SIDE_COL)}>
      <div className={SIDE}>
        <p className={SIDE_TITLE}>
          {area.label}
          <small className={SIDE_SMALL}>{area.description}</small>
        </p>
        <nav aria-label={`${area.label} pages`} className="admin-side-nav">
          {runs(area.pages).map((run) => (
            <div key={run.group ?? 'pages'}>
              {run.group && (
                <p
                  className={cx('kicker', SIDE_KICKER)}
                  id={`admin-group-${run.group}`}
                >
                  {run.group}
                </p>
              )}
              <ul
                className={SIDE_LIST}
                aria-labelledby={
                  run.group ? `admin-group-${run.group}` : undefined
                }
              >
                {run.pages.map((page) => (
                  <li key={page.to}>
                    <PageLink
                      page={page}
                      current={page === here}
                      className={pageLink}
                    >
                      {page.label}
                      <PageBadge
                        page={page}
                        badges={pageBadges}
                        className={BADGE_PAGE}
                      />
                    </PageLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
    </aside>
  )
}

/**
 * A segment's sheet: the same NavSheet the site's MobileNavSheet is, so
 * focus is trapped and the page behind is inert. Escape, the Close
 * button, a click on the backdrop and following a link all close it through
 * `onClose`, and focus goes back to the segment.
 */
function TabSheet({ label, pages, open, onClose, returnFocusRef }) {
  return (
    <NavSheet
      open={open}
      onClose={onClose}
      label={label}
      navLabel={label}
      className="admin-sheet"
      returnFocusRef={returnFocusRef}
    >
      {pages.map((page) => (
        <NavLink key={page.to} to={page.to} onClick={onClose}>
          {page.label}
        </NavLink>
      ))}
    </NavSheet>
  )
}

/**
 * The phone's segmented control: the current area's pages, or, for Shelf,
 * a few pages and sheets of the rest. A sheet segment is current when the
 * page is one of its own.
 */
function AreaSubnav({
  area,
  pathname,
  pageBadges,
  sheet,
  onOpen,
  onClose,
  account,
}) {
  const segments = segmentsFor(area)
  const here = currentPage(
    segments.flatMap((segment) => segment.sheet ?? [segment]),
    pathname,
  )
  // One stable ref per sheet segment, so focus can go back to it.
  const refs = useRef({})
  const refFor = (label) => (refs.current[label] ??= { current: null })
  // The segments scroll sideways when they do not fit (the Closet has six):
  // bring the current one into view by moving the strip alone. scrollIntoView
  // would scroll the window too, against the browser's restored position.
  const navRef = useRef(null)
  useEffect(() => {
    const strip = navRef.current
    const current = strip?.querySelector('[aria-current]')
    if (!strip || !current || strip.scrollWidth <= strip.clientWidth) return
    // Both share an offsetParent, so the difference is the offset in the strip.
    const left = current.offsetLeft - strip.offsetLeft
    const right = left + current.offsetWidth
    if (left < strip.scrollLeft) strip.scrollLeft = left
    else if (right > strip.scrollLeft + strip.clientWidth)
      strip.scrollLeft = right - strip.clientWidth
  }, [here?.to])
  return (
    <>
      <div className={cx('admin-phone-top', PHONE_TOP)}>
        <AccountMenu variant="pill" {...account} />
        <nav
          ref={navRef}
          aria-label={`${area.label} pages`}
          className={cx('admin-subnav', SUBNAV)}
        >
          {segments.map((segment) => {
            if (!segment.sheet) {
              return (
                <PageLink
                  key={segment.to}
                  page={segment}
                  current={here?.to === segment.to}
                  className={segmentLink}
                >
                  {segment.label}
                  <PageBadge
                    page={segment}
                    badges={pageBadges}
                    className={BADGE_SEGMENT}
                  />
                </PageLink>
              )
            }
            const current = segment.sheet.some((page) => page.to === here?.to)
            return (
              <button
                key={segment.label}
                type="button"
                ref={refFor(segment.label)}
                className={segmentLink}
                aria-current={current ? 'true' : undefined}
                aria-haspopup="dialog"
                aria-expanded={sheet === segment.label}
                onClick={() => onOpen(segment.label)}
              >
                {segment.label}
              </button>
            )
          })}
        </nav>
      </div>
      {segments
        .filter((segment) => segment.sheet)
        .map((segment) => (
          <TabSheet
            key={segment.label}
            label={segment.label}
            pages={segment.sheet}
            open={sheet === segment.label}
            onClose={onClose}
            returnFocusRef={refFor(segment.label)}
          />
        ))}
    </>
  )
}

/**
 * The admin frame, organised by area (`adminAreas.js`). On a desktop: the
 * area rail, the current area's page list, and the routed page in <main>.
 * On a phone: the page in <main> under the area's segmented control, and a
 * tab bar of areas fixed at the foot. It replaces the public masthead and
 * footer on every /admin route once signed in.
 *
 * @param {object} props
 * @param {string|null} props.email The signed-in account.
 * @param {Record<string, {value: number, words: string}>} [props.badges]
 *   Pending counts per area key, e.g. `{ closet: { value: 9, words: 'to review' } }`.
 * @param {Record<string, {value: number, words: string}>} [props.pageBadges]
 *   Pending counts per page `badge` key, e.g.
 *   `{ 'intake.shelf': { value: 7, words: 'to check' } }`.
 * @param {() => void} props.onSignOut Signs out; the layout owns the result.
 * @param {boolean} [props.signOutPending] A sign-out is in flight.
 * @param {boolean} [props.signOutFailed] The last sign-out failed.
 * @param {import('react').ReactNode} props.children The routed page.
 */
export default function AdminShell({
  email,
  badges = {},
  pageBadges = {},
  onSignOut,
  signOutPending = false,
  signOutFailed = false,
  children,
}) {
  const phone = useMediaQuery(PHONE_QUERY)
  const mainRef = useRouteFocus()
  const { pathname } = useLocation()
  const area = areaFor(pathname)
  // Home has one page, already marked in the rail: no list beside it.
  const lonePage = area.pages.length < 2
  const account = {
    email,
    onSignOut,
    pending: signOutPending,
    failed: signOutFailed,
  }
  const [sheet, setSheet] = useState(null)
  // A sheet belongs to the phone layout and to one area: crossing the
  // breakpoint or changing area closes it, or it would open again by itself
  // on the way back.
  const scope = `${phone}:${area.key}`
  const [sheetScope, setSheetScope] = useState(scope)
  if (sheetScope !== scope) {
    setSheetScope(scope)
    setSheet(null)
  }

  return (
    <div
      className={cx(
        APP,
        phone
          ? cx('admin-app-phone', APP_PHONE)
          : lonePage
            ? APP_DESKTOP_NARROW
            : APP_DESKTOP,
      )}
    >
      {!phone && <AreaRail current={area} badges={badges} account={account} />}
      {!phone && !lonePage && (
        <AreaPages area={area} pathname={pathname} pageBadges={pageBadges} />
      )}

      <main
        id="main"
        ref={mainRef}
        tabIndex={-1}
        className={cx('admin-main', MAIN, phone ? MAIN_PHONE : MAIN_DESKTOP)}
      >
        {phone && (
          <AreaSubnav
            area={area}
            pathname={pathname}
            pageBadges={pageBadges}
            sheet={sheet}
            onOpen={setSheet}
            onClose={() => setSheet(null)}
            account={account}
          />
        )}
        {children}
      </main>

      {phone && (
        <nav
          aria-label={adminCopy.shell.areas}
          className={cx('admin-tabs', TABS)}
        >
          <AreaLinks
            current={area}
            badges={badges}
            labelClass={TAB_LABEL}
            badgeClass={BADGE_TAB}
            className={tabLink}
          />
        </nav>
      )}
    </div>
  )
}
