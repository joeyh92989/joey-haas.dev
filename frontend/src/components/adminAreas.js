/**
 * The admin, organised as areas. Each area has a home page (where its phone
 * tab lands), a one-line description shown at the top of its page list, and
 * its pages in list order. Every page keeps the URL it had before areas.
 *
 * A page is `{ to, label, end?, also?, group?, badge? }`:
 * - `end`: matches only its exact path (an index route).
 * - `also`: more path prefixes the page owns (Games owns `/admin/collection`,
 *   the item edit pages, which have not moved).
 * - `group`: a kicker heading the run of pages that share it (Shelf only).
 * - `badge`: the key of a pending count the layout loads (`intake.shelf`,
 *   `intake.closet`: entries left to check; `submissions`: suggestions
 *   waiting for a decision), shown beside the page and
 *   read out as part of its name.
 *
 * `subnav` is the phone's segmented control for the area. An entry is a page
 * (`{ to, label }`) or a sheet of pages (`{ label, sheet: [to, ...] }`).
 * Without one, the area's own pages are the segments.
 *
 * Keep in step with App.jsx's admin routes; `adminAreas.test.js` pins them.
 * `ADMIN_ROUTES` in `scripts/prerender-lib.mjs` is derived from this list
 * (plus its own unlisted Insights route), so it needs no hand edit.
 */
export const ADMIN_AREAS = [
  {
    key: 'home',
    label: 'Home',
    icon: '⌂',
    home: '/admin',
    description: 'everything, one card each',
    pages: [{ to: '/admin', label: 'Home', end: true }],
  },
  {
    key: 'shelf',
    label: 'Shelf',
    icon: '▦',
    home: '/admin/shelf/games',
    description: 'what I own, play and read',
    pages: [
      {
        to: '/admin/shelf/games',
        label: 'Games',
        group: 'Shelf',
        also: ['/admin/collection'],
      },
      { to: '/admin/shelf/comics', label: 'Comics', group: 'Shelf' },
      { to: '/admin/lists', label: 'Lists', group: 'Shelf' },
      {
        to: '/admin/collection/add',
        label: 'Add',
        group: 'Shelf',
        badge: 'intake.shelf',
      },
      { to: '/admin/play-next', label: 'Play next', group: 'Recommend' },
      { to: '/admin/discover', label: 'Discover', group: 'Recommend' },
      { to: '/admin/radar', label: 'Radar', group: 'Recommend' },
      { to: '/admin/pull-list', label: 'Pull list', group: 'Recommend' },
      { to: '/admin/catalogue', label: 'Sources', group: 'Data' },
      { to: '/admin/store-list', label: 'Store list', group: 'Data' },
    ],
    subnav: [
      { to: '/admin/shelf/games', label: 'Games' },
      { to: '/admin/shelf/comics', label: 'Comics' },
      { to: '/admin/collection/add', label: 'Add' },
      {
        label: 'More',
        sheet: [
          '/admin/lists',
          '/admin/play-next',
          '/admin/discover',
          '/admin/radar',
          '/admin/pull-list',
          '/admin/catalogue',
          '/admin/store-list',
        ],
      },
    ],
  },
  {
    key: 'watching',
    label: 'Watching',
    icon: '▷',
    home: '/admin/watching/queue',
    description: 'the weekly queue and the films I log',
    pages: [
      { to: '/admin/watching/queue', label: 'Queue' },
      { to: '/admin/watching/log', label: 'Film log' },
      { to: '/admin/watching/discs', label: 'Disc views' },
      { to: '/admin/watching/rate', label: 'Rate a few' },
    ],
  },
  {
    key: 'closet',
    label: 'Closet',
    icon: '◫',
    home: '/admin/closet/today',
    description: 'what to wear, what to keep',
    pages: [
      { to: '/admin/closet/today', label: 'Today' },
      { to: '/admin/closet/week', label: 'Week' },
      { to: '/admin/closet', label: 'Closet' },
      { to: '/admin/closet/add', label: 'Add', badge: 'intake.closet' },
      {
        to: '/admin/closet/review',
        label: 'Review',
        also: ['/admin/closet/insights'],
      },
      { to: '/admin/closet/profile', label: 'Profile' },
      { to: '/admin/closet/history', label: 'History' },
      { to: '/admin/closet/looks', label: 'Looks' },
      {
        to: '/admin/closet/trips',
        label: 'Trips',
        also: ['/admin/closet/trips/new'],
      },
    ],
    subnav: [
      { to: '/admin/closet/today', label: 'Today' },
      { to: '/admin/closet/week', label: 'Week' },
      { to: '/admin/closet', label: 'Closet' },
      { to: '/admin/closet/add', label: 'Add' },
      { to: '/admin/closet/review', label: 'Review' },
      {
        label: 'More',
        sheet: [
          '/admin/closet/profile',
          '/admin/closet/history',
          '/admin/closet/looks',
          '/admin/closet/trips',
        ],
      },
    ],
  },
  {
    key: 'site',
    label: 'Site & jobs',
    icon: '◇',
    home: '/admin/analytics',
    description: 'traffic and nightly jobs',
    pages: [
      { to: '/admin/analytics', label: 'Analytics' },
      { to: '/admin/jobs', label: 'Jobs' },
      {
        to: '/admin/site/submissions',
        label: 'Submissions',
        badge: 'submissions',
      },
    ],
  },
]

/**
 * How much of `pathname` the page owns: the length of the longest of its
 * paths (`to`, then `also`) that is the path or, unless `end`, a parent of
 * it. -1 when it owns none.
 */
function matchLength(page, pathname) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  let best = -1
  for (const owned of [page.to, ...(page.also ?? [])]) {
    if (path === owned || (!page.end && path.startsWith(`${owned}/`)))
      best = Math.max(best, owned.length)
  }
  return best
}

/** Whether `pathname` is the page or, unless `end`, nested under it. */
function onPage(page, pathname) {
  return matchLength(page, pathname) >= 0
}

/**
 * The one page of `pages` that `pathname` is on: the longest match, so
 * /admin/closet/profile is Profile, not Closet as well, while
 * /admin/closet/12 (a garment, under no page of its own) stays Closet.
 */
export function currentPage(pages, pathname) {
  let best = null
  let bestLength = -1
  for (const page of pages) {
    const length = page?.to ? matchLength(page, pathname) : -1
    if (length > bestLength) {
      best = page
      bestLength = length
    }
  }
  return best
}

/**
 * The page `pathname` is on within `area`, the longest match among its
 * pages (/admin/collection/add is Add, not Games).
 */
export function pageFor(area, pathname) {
  return currentPage(area.pages, pathname)
}

/**
 * The area a pathname belongs to: the one page-owning area (each page is in
 * exactly one, so a page is never current in two places), or Home for anything else under /admin, such as a
 * mistyped URL, so the shell always has an area to show.
 */
export function areaFor(pathname) {
  return (
    ADMIN_AREAS.find((area) =>
      area.pages.some((page) => onPage(page, pathname)),
    ) ?? ADMIN_AREAS[0]
  )
}

/** A page by its path, from any area. */
function pageAt(to) {
  for (const area of ADMIN_AREAS) {
    const page = area.pages.find((p) => p.to === to)
    if (page) return page
  }
  return null
}

/**
 * The phone segments for an area, sheets resolved to their pages and a
 * page segment carrying its page's fields (its badge).
 */
export function segmentsFor(area) {
  if (!area.subnav) return area.pages.map((page) => ({ ...page }))
  return area.subnav.map((entry) =>
    entry.sheet
      ? { label: entry.label, sheet: entry.sheet.map((to) => pageAt(to)) }
      : { ...pageAt(entry.to), ...entry },
  )
}
