import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

// Games and comics together on /now, the year page and the Library Card
// (#1303, #1304, #1305). Each test serves its own snapshot bodies with
// page.route, so the four states need no extra builds. All titles are invented.
test.skip(!!process.env.E2E_BASE_URL, 'fixture snapshot only')

const YEAR = 2025
const THEMES = ['light', 'dark']
const STATES = ['games', 'both', 'comics', 'nothing']
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
// Ends in one word of 60+ characters, which wraps only if it may break inside.
const LONG_TITLE = `The Extraordinarily Protracted Chronicle of the Lighthouse Keeper’s Overlong Apprenticeship ${'Antidisestablishment'.repeat(4)}`

const comicsFixture = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, 'fixtures/snapshot/comics.json'),
    'utf8',
  ),
)

function game(n, title, extra) {
  return {
    type: 'game',
    id: `11111111-aaaa-4aaa-8aaa-0000000000${String(n).padStart(2, '0')}`,
    title,
    platform: 'Fixture Console',
    platforms: ['Fixture Console'],
    status: 'owned',
    rating: null,
    favorite: false,
    wanted: false,
    year: 2024,
    genres: ['Adventure'],
    cover_url: null,
    tags: [],
    ...extra,
  }
}

const games = (title = 'Lantern Harbor') => [
  game(1, title, {
    status: 'finished',
    rating: 8,
    finished_at: `${YEAR}-03-14`,
    finishes: [`${YEAR}-03-14`],
    times_completed: 1,
  }),
  game(2, 'Copper Orchard', { status: 'active' }),
]

const reads = (title = 'Paper Moons') => [
  {
    kind: 'issues',
    item_id: '22222222-bbbb-4bbb-8bbb-000000000002',
    item_slug: null,
    title,
    numbers: [1, 2, 4],
    volume_slug: null,
    label: null,
    cover_url: null,
    read_on: `${YEAR}-11-01`,
  },
  {
    kind: 'book',
    item_id: '33333333-bbbb-4bbb-8bbb-000000000003',
    item_slug: null,
    title: 'Lantern Tales',
    numbers: [],
    volume_slug: 'vol-1',
    label: 'Lantern Tales, Book One',
    cover_url: null,
    read_on: `${YEAR}-04-20`,
  },
]

/**
 * Serves the items, next and comics snapshots of one state: `games`, `comics`,
 * `both` or `nothing`. `title` renames the first game and the first series.
 */
async function serve(page, state, title) {
  const hasGames = state === 'games' || state === 'both'
  const hasComics = state === 'comics' || state === 'both'
  const bodies = {
    items: hasGames ? games(title) : [],
    next: {
      tonight: {
        picks: [],
        up_next: null,
        read_next: hasComics
          ? [
              {
                item_id: '22222222-bbbb-4bbb-8bbb-000000000002',
                item_slug: null,
                title: title ?? 'Paper Moons',
                cover_url: null,
              },
            ]
          : [],
      },
      wanted: [],
      buy_now: [],
      preorders: [],
      later: [],
      not_on_cartridge: [],
    },
    comics: {
      ...comicsFixture,
      reads: hasComics ? reads(title) : [],
      undated_issues_read: hasComics ? 1 : 0,
    },
  }
  for (const [name, body] of Object.entries(bodies)) {
    await page.route(`**/snapshot/${name}.json`, (route) =>
      route.fulfill({ json: body }),
    )
  }
}

const h2 = (page) => page.locator('main h2')

async function openYear(page, openRoute, theme) {
  const opened = await openRoute(`/shelf/year/${YEAR}/`, theme)
  await expect(
    page.getByRole('heading', { level: 1, name: `${YEAR} in review` }),
  ).toBeVisible()
  return opened
}

const NOW_HEADINGS = {
  games: ['Games'],
  both: ['Games', 'Comics'],
  comics: ['Comics'],
  nothing: [],
}

for (const state of STATES) {
  test(`/now with ${state === 'both' ? 'games and comics' : state}`, async ({
    page,
    openRoute,
  }) => {
    await serve(page, state)
    const { errors } = await openRoute('/now')
    const main = page.locator('main')
    await expect(main.getByText('Loading…')).toHaveCount(0)
    const covers = {
      games: 'games only',
      both: 'games and comics',
      comics: 'comics',
      nothing: 'games and comics',
    }[state]
    await expect(main).toContainText(`and it covers ${covers}.`)
    await expect(h2(page)).toHaveText(NOW_HEADINGS[state])
    const hasComics = state === 'both' || state === 'comics'
    for (const name of ['Read next', 'Recently read']) {
      await expect(main.getByRole('heading', { level: 3, name })).toHaveCount(
        hasComics ? 1 : 0,
      )
    }
    await expect(
      main.getByText(
        '1 issue I read before I started saving dates isn’t listed.',
      ),
    ).toHaveCount(hasComics ? 1 : 0)
    await expect(main.getByText('Nothing here yet.')).toHaveCount(
      state === 'nothing' ? 1 : 0,
    )
    await expect(page.getByRole('tablist')).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

const GAME_H2 = ['Highlights', 'By month', 'Finishes']
const COMIC_H2 = ['By month', 'Read']

for (const state of STATES) {
  test(`the year page with ${state === 'both' ? 'games and comics' : state}`, async ({
    page,
    openRoute,
  }) => {
    await serve(page, state)
    const { errors } = await openYear(page, openRoute)
    const empty = page.getByText(`Nothing finished or read in ${YEAR} yet.`)
    const save = page.getByRole('button', { name: 'Save card' })
    // Genres add a heading of their own; these are the ones each type owns.
    const headings = h2(page)
      .filter({ visible: true })
      .filter({ hasNotText: 'Most played genres' })
    if (state === 'nothing') {
      await expect(empty).toBeVisible()
      await expect(headings).toHaveCount(0)
      await expect(save).toHaveCount(0)
    } else {
      await expect(save).toBeVisible()
      await expect(headings).toHaveText(state === 'comics' ? COMIC_H2 : GAME_H2)
      await expect(empty).toHaveCount(0)
    }
    await expect(page.getByRole('tablist')).toHaveCount(
      state === 'both' ? 1 : 0,
    )
    if (state === 'both') {
      await expect(page.getByRole('tab')).toHaveText([/^Games 1/, /^Comics 2/])
      await page.getByRole('tab', { name: /^Comics/ }).click()
      await expect(headings).toHaveText(COMIC_H2)
    }
    expect(errors).toEqual([])
  })
}

test('the year tabs work from the keyboard', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keyboard')
  await serve(page, 'both')
  await openYear(page, openRoute)
  const gamesTab = page.getByRole('tab', { name: /^Games/ })
  const comicsTab = page.getByRole('tab', { name: /^Comics/ })
  await gamesTab.focus()
  for (const [key, tab] of [
    ['ArrowRight', comicsTab],
    ['ArrowLeft', gamesTab],
    ['End', comicsTab],
    ['Home', gamesTab],
  ]) {
    await page.keyboard.press(key)
    await expect(tab, key).toBeFocused()
    await expect(tab, key).toHaveAttribute('aria-selected', 'true')
    // The panel being left stays, inert, until its transition ends.
    await expect(
      page.locator('[role="tabpanel"]:not([inert])'),
      key,
    ).toHaveAttribute('aria-labelledby', await tab.getAttribute('id'))
  }
})

async function seriousViolations(page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze()
  return violations
    .filter((v) => ['serious', 'critical'].includes(v.impact))
    .map((v) => `${v.id}: ${v.nodes.map((node) => node.target.join(' '))}`)
}

for (const theme of THEMES) {
  test(`/now with comics has no serious a11y violations (${theme})`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await serve(page, 'both')
    await openRoute('/now', theme)
    await expect(
      page.getByRole('heading', { name: 'Recently read' }),
    ).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
  })

  test(`both year tabs have no serious a11y violations (${theme})`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await serve(page, 'both')
    await openYear(page, openRoute, theme)
    for (const name of [/^Games/, /^Comics/]) {
      const tab = page.getByRole('tab', { name })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      // The panel that was left is gone before the audit.
      await expect(page.getByRole('tabpanel')).toHaveCount(1)
      expect(await seriousViolations(page), String(name)).toEqual([])
    }
  })
}

/** No element past the right edge, and no sideways scroll. */
async function expectNoSidewaysScroll(page, where) {
  const { scroll, inner, wide } = await page.evaluate(() => {
    const inner = window.innerWidth
    // What a scroller or a clipping box holds does not widen the page.
    const clipped = (el) => {
      for (let up = el.parentElement; up; up = up.parentElement) {
        if (getComputedStyle(up).overflowX !== 'visible') return true
      }
      return false
    }
    const wide = [...document.querySelectorAll('main *')]
      .filter(
        (el) => el.getBoundingClientRect().right > inner + 0.5 && !clipped(el),
      )
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute('class')}`)
    return { scroll: document.documentElement.scrollWidth, inner, wide }
  })
  expect(wide, where).toEqual([])
  expect(scroll, where).toBeLessThanOrEqual(inner)
}

test('nothing scrolls sideways at 320px with a very long title', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
  await page.setViewportSize({ width: 320, height: 800 })
  await serve(page, 'both', LONG_TITLE)
  await openRoute('/now')
  await expect(
    page.getByRole('link', { name: LONG_TITLE }).first(),
  ).toBeVisible()
  await expectNoSidewaysScroll(page, '/now')
  await openYear(page, openRoute)
  for (const name of [/^Games/, /^Comics/]) {
    await page.getByRole('tab', { name }).click()
    await expect(
      page
        .locator('[role="tabpanel"]:not([inert])')
        .getByRole('link', { name: new RegExp(LONG_TITLE) })
        .first(),
    ).toBeVisible()
    await expectNoSidewaysScroll(page, String(name))
  }
})

test('/now asks the API for nothing but the session and the beacon', async ({
  page,
  openRoute,
}) => {
  const asked = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/')) asked.push(pathname)
  })
  await serve(page, 'both')
  await openRoute('/now')
  await expect(
    page.getByRole('heading', { name: 'Recently read' }),
  ).toBeVisible()
  await page.waitForLoadState('networkidle')
  // The session check is there, so the listener is known to see API requests.
  expect(asked).toContain('/api/auth/me')
  expect(
    asked.filter((path) => !['/api/auth/me', '/api/track'].includes(path)),
  ).toEqual([])
})

for (const [state, name] of [
  ['comics', 'comics-only'],
  ['both', 'two-type'],
]) {
  test(`a ${name} year saves its card as a PNG`, async ({
    page,
    openRoute,
  }) => {
    await serve(page, state)
    await openYear(page, openRoute)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Save card' }).click(),
    ])
    expect(download.suggestedFilename()).toBe(
      `${YEAR}-in-review-library-card.png`,
    )
    const bytes = readFileSync(await download.path())
    expect(bytes.subarray(0, 8).equals(PNG)).toBe(true)
    await expect(page.locator('.save-card-live')).toHaveText('Card saved.')
  })
}
