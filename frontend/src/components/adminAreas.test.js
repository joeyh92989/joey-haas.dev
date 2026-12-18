import { describe, expect, it } from 'vitest'
import {
  ADMIN_AREAS,
  areaFor,
  currentPage,
  pageFor,
  segmentsFor,
} from './adminAreas.js'
import appSource from '../App.jsx?raw'

/**
 * The fixed admin paths in App.jsx, read the way prerender-lib's test does.
 * The old list path is a redirect (AdminListRedirect), not a page.
 */
function appAdminPaths() {
  const admin = appSource.match(/^( *)<Route path="admin"[\s\S]*?^\1<\/Route>/m)
  const block = admin[0].slice(admin[0].indexOf('\n'))
  const children = [
    ...block.matchAll(
      /<Route path="([^":*]+)"(?! element=\{<AdminListRedirect)/g,
    ),
  ].map(([, route]) => `/admin/${route}`)
  return block.includes('<Route index') ? ['/admin', ...children] : children
}

const owned = (area) => area.pages

describe('ADMIN_AREAS', () => {
  it('lists the areas in their fixed order', () => {
    expect(ADMIN_AREAS.map((area) => area.label)).toEqual([
      'Home',
      'Shelf',
      'Watching',
      'Closet',
      'Site & jobs',
    ])
  })

  it('puts every fixed admin route in App.jsx in exactly one area', () => {
    const paths = appAdminPaths()
    for (const path of paths) {
      const homes = ADMIN_AREAS.filter((area) =>
        owned(area).some((page) =>
          [page.to, ...(page.also ?? [])].includes(path),
        ),
      )
      expect(
        homes.map((area) => area.key),
        path,
      ).toHaveLength(1)
    }
  })

  it('routes every page it lists', () => {
    const paths = new Set(appAdminPaths())
    for (const area of ADMIN_AREAS) {
      for (const page of area.pages) expect(paths, page.to).toContain(page.to)
    }
  })

  it('lands each area on one of its own pages', () => {
    for (const area of ADMIN_AREAS) {
      expect(
        owned(area).map((page) => page.to),
        area.key,
      ).toContain(area.home)
    }
  })

  it('resolves every phone segment and sheet to a page', () => {
    for (const area of ADMIN_AREAS) {
      for (const segment of segmentsFor(area)) {
        if (segment.sheet) {
          for (const page of segment.sheet) expect(page).not.toBeNull()
        } else {
          expect(segment.to).toBeTruthy()
        }
      }
    }
  })

  it('keeps every Shelf page in one of its three groups, in runs', () => {
    const shelf = ADMIN_AREAS.find((area) => area.key === 'shelf')
    const runs = shelf.pages
      .map((page) => page.group)
      .filter((group, i, all) => group !== all[i - 1])
    expect(runs).toEqual(['Shelf', 'Recommend', 'Data'])
  })
})

describe('Badged pages', () => {
  it("badge each area's Add page and Submissions with their counts", () => {
    const badged = ADMIN_AREAS.flatMap((area) =>
      area.pages.filter((page) => page.badge).map((page) => [area.key, page]),
    )
    expect(badged.map(([key, page]) => [key, page.to, page.badge])).toEqual([
      ['shelf', '/admin/collection/add', 'intake.shelf'],
      ['closet', '/admin/closet/add', 'intake.closet'],
      ['site', '/admin/site/submissions', 'submissions'],
    ])
  })

  it('no longer lists Import photos', () => {
    const paths = ADMIN_AREAS.flatMap((area) => area.pages.map((p) => p.to))
    expect(paths).not.toContain('/admin/import')
  })

  it("puts Games, Comics and Add first in the Shelf's phone segments", () => {
    const shelf = ADMIN_AREAS.find((area) => area.key === 'shelf')
    expect(segmentsFor(shelf).map((segment) => segment.label)).toEqual([
      'Games',
      'Comics',
      'Add',
      'More',
    ])
  })
})

describe('Jobs', () => {
  it('is listed in exactly one area, and Home does not list it', () => {
    const lists = ADMIN_AREAS.filter((area) =>
      area.pages.some((page) => page.to === '/admin/jobs'),
    )
    expect(lists.map((area) => area.key)).toEqual(['site'])
  })
})

describe('areaFor', () => {
  it.each([
    ['/admin', 'home', 'Home'],
    ['/admin/', 'home', 'Home'],
    ['/admin/jobs', 'site', 'Jobs'],
    ['/admin/analytics', 'site', 'Analytics'],
    ['/admin/shelf/games', 'shelf', 'Games'],
    ['/admin/shelf/comics', 'shelf', 'Comics'],
    // The old list path and the item edit pages, which have not moved.
    ['/admin/collection', 'shelf', 'Games'],
    ['/admin/collection/42', 'shelf', 'Games'],
    ['/admin/shelf/comics/42', 'shelf', 'Comics'],
    ['/admin/collection/add', 'shelf', 'Add'],
    ['/admin/collection/add/abc', 'shelf', 'Add'],
    ['/admin/closet/add', 'closet', 'Add'],
    ['/admin/closet/add/abc', 'closet', 'Add'],
    ['/admin/play-next', 'shelf', 'Play next'],
    ['/admin/discover', 'shelf', 'Discover'],
    ['/admin/radar', 'shelf', 'Radar'],
    ['/admin/pull-list', 'shelf', 'Pull list'],
    ['/admin/catalogue', 'shelf', 'Sources'],
    ['/admin/store-list', 'shelf', 'Store list'],
    ['/admin/analytics', 'site', 'Analytics'],
    ['/admin/watching/queue', 'watching', 'Queue'],
    ['/admin/watching/log', 'watching', 'Film log'],
  ])('puts %s in %s on %s', (path, key, label) => {
    const area = areaFor(path)
    expect(area.key).toBe(key)
    expect(pageFor(area, path).label).toBe(label)
  })

  it('falls back to Home for an unknown admin path, with no page', () => {
    const area = areaFor('/admin/nowhere')
    expect(area.key).toBe('home')
    expect(pageFor(area, '/admin/nowhere')).toBeNull()
  })

  it('does not take /admin/collectionx for the collection', () => {
    expect(areaFor('/admin/collectionx').key).toBe('home')
  })
})

describe('currentPage', () => {
  const closet = ADMIN_AREAS.find((area) => area.key === 'closet')

  it('is the longest matching page', () => {
    expect(currentPage(closet.pages, '/admin/closet/profile').label).toBe(
      'Profile',
    )
    expect(currentPage(closet.pages, '/admin/closet/12').label).toBe('Closet')
    expect(currentPage(closet.pages, '/admin/closet/').label).toBe('Closet')
    expect(currentPage(closet.pages, '/admin/closet/today').label).toBe('Today')
    // Insights is reached from Review and has no page of its own.
    expect(currentPage(closet.pages, '/admin/closet/insights').label).toBe(
      'Review',
    )
    expect(currentPage(closet.pages, '/admin/closet/week').label).toBe('Week')
    expect(currentPage(closet.pages, '/admin/closet/review').label).toBe(
      'Review',
    )
    expect(currentPage(closet.pages, '/admin/closet/add').label).toBe('Add')
    expect(closet.pages.map((page) => page.label)).toEqual([
      'Today',
      'Week',
      'Closet',
      'Add',
      'Review',
      'Profile',
      'History',
      'Looks',
      'Trips',
    ])
    expect(currentPage(closet.pages, '/admin/closet/history').label).toBe(
      'History',
    )
    expect(currentPage(closet.pages, '/admin/closet/looks').label).toBe('Looks')
    // Plan a trip is reached from Trips and the Week header.
    expect(currentPage(closet.pages, '/admin/closet/trips/new').label).toBe(
      'Trips',
    )
    expect(currentPage(closet.pages, '/admin/closet/trips/5').label).toBe(
      'Trips',
    )
    expect(closet.home).toBe('/admin/closet/today')
    expect(areaFor('/admin/closet/profile').key).toBe('closet')
  })

  it('is null off every page', () => {
    expect(currentPage(closet.pages, '/admin/jobs')).toBeNull()
  })
})
