import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

// Wave A of the cards-view work (#767): the Games page's Owned / Want list
// tabs, and a game page's record header and Facts rail. The snapshot is the
// fixture one; What's next and the item detail are mocked here.
test.skip(!!process.env.E2E_BASE_URL, 'fixture snapshot only')

const here = import.meta.dirname
const GAME = '11111111-aaaa-4aaa-8aaa-000000000001'
const items = JSON.parse(
  readFileSync(resolve(here, 'fixtures/snapshot/items.json'), 'utf8'),
)
const game = items.find((item) => item.id === GAME)

const NEXT = {
  tonight: { up_next: null, picks: [] },
  wanted: [],
  buy_now: [
    {
      item_id: null,
      title: 'Fixture Quest',
      platform: 'Fixture Console',
      cover_url: null,
      release_date: '2020-01-01',
      igdb_url: 'https://example.com/fixture-quest',
    },
  ],
  preorders: [
    {
      item_id: null,
      title: 'Fixture Sequel',
      platform: 'Fixture Console',
      cover_url: null,
      release_date: '2099-12-10',
      release_precision: 'day',
      igdb_url: null,
    },
  ],
  later: [],
  not_on_cartridge: [],
}

async function mockNext(page) {
  await page.route('**/api/public/next', (route) =>
    route.fulfill({ json: NEXT }),
  )
}

test.describe('Games: Owned and Want list', () => {
  test('the tabs show counts, and Want list shows grouped cards without a number', async ({
    page,
    openRoute,
  }) => {
    await mockNext(page)
    await openRoute('/shelf/games', 'light')
    const tabs = page.getByRole('tablist', { name: 'Shelf view' })
    await expect(tabs.getByRole('tab', { name: /^Owned/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const want = tabs.getByRole('tab', { name: /^Want list/ })
    await expect(want).toBeVisible()
    await want.click()
    await expect(page).toHaveURL(/show=want/)
    await expect(want).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { name: /^Out now/ })).toBeVisible()
    await expect(
      page.getByRole('heading', { name: /^Preorders/ }),
    ).toBeVisible()
    await expect(page.getByText('Fixture Quest')).toBeVisible()
    await expect(page.getByText('Coming Dec 10, 2099')).toBeVisible()
    // A want card carries no catalogue number.
    await expect(page.getByText(/^No\. \d/)).toHaveCount(0)
  })

  test('a played game I no longer own stays in the grid with a word, not on the list', async ({
    page,
    openRoute,
  }) => {
    await mockNext(page)
    const sold = {
      ...game,
      id: '11111111-aaaa-4aaa-8aaa-0000000000ff',
      slug: 'sold-fixture',
      title: 'Sold Fixture',
      status: 'finished',
      wanted: true,
    }
    await page.route('**/snapshot/items.json', (route) =>
      route.fulfill({ json: [...items, sold] }),
    )
    await openRoute('/shelf/games?q=Sold+Fixture', 'light')
    const card = page.locator('.poster-card', { hasText: 'Sold Fixture' })
    await expect(card).toBeVisible()
    await expect(card.getByText('No longer own')).toBeVisible()
    await page.getByRole('tab', { name: /^Want list/ }).click()
    await expect(page.getByText('Sold Fixture')).toHaveCount(0)
  })

  test('an old ?want=1 URL lands on the Want list', async ({
    page,
    openRoute,
  }) => {
    await mockNext(page)
    await openRoute('/shelf/games?want=1', 'light')
    await expect(page).toHaveURL(/show=want/)
    await expect(page).not.toHaveURL(/want=1/)
    await expect(page.getByRole('tab', { name: /^Want list/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(page.getByText('Fixture Quest')).toBeVisible()
  })

  for (const theme of ['light', 'dark']) {
    test(`the Want list has no axe violations (${theme})`, async ({
      page,
      openRoute,
    }) => {
      await mockNext(page)
      await openRoute('/shelf/games?show=want', theme)
      await expect(page.getByText('Fixture Quest')).toBeVisible()
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations).toEqual([])
    })
  }
})

test.describe('Game page: record header and Facts rail', () => {
  for (const theme of ['light', 'dark']) {
    test(`shows the number, status word and Facts (${theme})`, async ({
      page,
      openRoute,
    }) => {
      await page.route(`**/api/public/items/${GAME}`, (route) =>
        route.fulfill({
          json: {
            ...game,
            shelf_number: 7,
            creator: 'Fixture Studio',
            release_date: '2024-05-01',
            release_precision: 'day',
          },
        }),
      )
      await openRoute(`/shelf/${GAME}/`, theme)
      const header = page.locator('.item-record')
      await expect(header).toBeVisible()
      await expect(header).toContainText('No. 007')
      await expect(header.locator('.item-status')).toContainText('Finished')
      const facts = page.getByRole('region', { name: 'Facts' })
      await expect(facts).toBeVisible()
      await expect(facts).toContainText('Fixture Studio')
      await expect(facts).toContainText('Released')
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations).toEqual([])
    })
  }

  test('draws no number when the API gives none', async ({
    page,
    openRoute,
  }) => {
    await page.route(`**/api/public/items/${GAME}`, (route) =>
      route.fulfill({ json: game }),
    )
    await openRoute(`/shelf/${GAME}/`, 'light')
    await expect(page.locator('.item-record')).toBeVisible()
    await expect(page.locator('.item-record')).not.toContainText(/No\. \d/)
    await expect(page.locator('.item-record .item-status')).toContainText(
      'Finished',
    )
  })
})

// Wave B (#768): the game page walks the list it was opened from, its chips
// link back to the shelf, and Activity counts days.
const FROM_LIST = '/shelf/games?tag=play_style/shooter&sort=title&dir=asc'
const PLAY_DAYS = ['2026-11-02', '2026-11-03', '2026-11-09', '2026-11-20']

async function mockDetail(page, extra = {}) {
  await page.route('**/api/public/items/*', (route) => {
    const id = route.request().url().split('/').pop().split('?')[0]
    const row = items.find((item) => item.id === id)
    return row
      ? route.fulfill({ json: { ...row, ...extra } })
      : route.fulfill({ status: 404, json: {} })
  })
}

test.describe('Game page: browsing the list it came from', () => {
  test('previous / next keep the list, the crumb returns to it, a tag chip links to the shelf', async ({
    page,
    openRoute,
  }) => {
    await mockDetail(page)
    await openRoute(FROM_LIST, 'light')
    const cards = page.locator('.poster-card a')
    await expect(cards.first()).toBeVisible()
    const total = await cards.count()
    expect(total).toBeGreaterThan(2)
    await cards.first().click()
    await expect(page).toHaveURL(/from=/)
    await expect(page.getByText(/^In:/)).toContainText('Shooter')
    const nav = page.getByRole('navigation', { name: 'Games in this list' })
    await expect(nav).toContainText(`1 of ${total}`)
    await expect(nav.getByRole('link', { name: /Previous/ })).toHaveCount(0)
    await nav.getByRole('link', { name: /Next/ }).click()
    await expect(nav).toContainText(`2 of ${total}`)
    await expect(page).toHaveURL(/from=/)
    await expect(nav.getByRole('link', { name: /Previous/ })).toBeVisible()
    // A tag chip opens the shelf narrowed to it.
    const chip = page
      .getByRole('region', { name: 'Facts' })
      .getByRole('link')
      .first()
    await chip.click()
    await expect(page).toHaveURL(/\/shelf\/games\?.*(tag|platform)=/)
    await page.goBack()
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Games' })
      .click()
    await expect(page).toHaveURL(/\/shelf\/games\?.*tag=play_style/)
    await expect(page).toHaveURL(/sort=title/)
  })

  test('the sort offers Time to beat', async ({ page, openRoute }) => {
    await openRoute('/shelf/games', 'light')
    const sort = page.getByLabel('Sort')
    await expect(
      sort.locator('option', { hasText: 'Time to beat' }),
    ).toHaveCount(1)
  })

  test('search finds a game by tag', async ({ page, openRoute }) => {
    await openRoute('/shelf/games?q=sci-fi', 'light')
    await expect(page.locator('.poster-card').first()).toBeVisible()
  })

  for (const theme of ['light', 'dark']) {
    test(`Activity counts days, never hours or minutes, and the page is axe clean (${theme})`, async ({
      page,
      openRoute,
    }) => {
      await mockDetail(page, {
        play_days: PLAY_DAYS,
        last_played_on: PLAY_DAYS.at(-1),
      })
      await openRoute(
        `/shelf/${GAME}/?from=${encodeURIComponent('tag=play_style/shooter')}`,
        theme,
      )
      const panel = page.getByRole('region', { name: 'Activity' })
      await expect(panel).toBeVisible()
      await expect(panel).toContainText('Days played')
      await expect(panel).toContainText('4')
      await expect(panel).not.toContainText(/hour|minute/i)
      await expect(panel.locator('.activity-day-on')).toHaveCount(4)
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations).toEqual([])
    })
  }
})

// Wave C (#769): Lists. The API is mocked here; the fixture snapshot's
// lists.json paints the index first, as the build's snapshot does.
const LISTS = [
  {
    slug: 'best-of-fixture',
    title: 'Best of the fixture',
    description: 'An invented list for the test fixture.',
    count: 2,
    covers: [],
  },
  {
    slug: 'comfort',
    title: 'Comfort replays',
    description: null,
    count: 1,
    covers: [],
  },
]

const LIST_PAGE = {
  slug: 'best-of-fixture',
  title: 'Best of the fixture',
  description: 'An invented list for the test fixture.',
  entries: [
    {
      position: 1,
      entry_note: 'The reason this list exists.',
      item: { ...game, creator: 'Fixture Studio', take: null },
    },
    {
      position: 2,
      entry_note: null,
      item: {
        ...game,
        id: '11111111-aaaa-4aaa-8aaa-0000000000aa',
        slug: 'second-fixture',
        title: 'Second Fixture',
        take: 'Still funny, still hard.',
      },
    },
  ],
}

async function mockLists(page) {
  await page.route('**/api/public/lists', (route) =>
    route.fulfill({ json: LISTS }),
  )
  await page.route('**/api/public/lists/best-of-fixture', (route) =>
    route.fulfill({ json: LIST_PAGE }),
  )
  await page.route('**/api/public/lists/nope', (route) =>
    route.fulfill({ status: 404, json: { detail: 'List not found' } }),
  )
}

test.describe('Lists', () => {
  for (const theme of ['light', 'dark']) {
    test(`the index shows each list as a card, and is axe clean (${theme})`, async ({
      page,
      openRoute,
    }) => {
      await mockLists(page)
      await openRoute('/shelf/lists', theme)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Lists' }),
      ).toBeVisible()
      await expect(
        page.getByRole('link', { name: 'Best of the fixture' }),
      ).toHaveAttribute('href', '/shelf/lists/best-of-fixture/')
      await expect(page.getByText('2 games')).toBeVisible()
      await expect(page.getByText('1 game', { exact: true })).toBeVisible()
      await expect(
        page.getByRole('navigation', { name: 'My Shelf sections' }),
      ).toContainText('Lists')
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations).toEqual([])
    })

    test(`a list page ranks its games, with the note or the take (${theme})`, async ({
      page,
      openRoute,
    }) => {
      await mockLists(page)
      await openRoute('/shelf/lists/best-of-fixture/', theme)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Best of the fixture' }),
      ).toBeVisible()
      const rows = page.locator('.ranked-row')
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0)).toContainText('The reason this list exists.')
      await expect(rows.nth(0)).toContainText('2024 · Fixture Studio')
      await expect(rows.nth(1).locator('blockquote')).toContainText(
        'Still funny, still hard.',
      )
      await expect(
        page
          .getByRole('navigation', { name: 'Breadcrumb' })
          .getByRole('link', { name: 'Lists' }),
      ).toHaveAttribute('href', '/shelf/lists')
      // Each game link carries the list, so the game page can walk it.
      await expect(
        rows.nth(0).getByRole('link', { name: 'Lantern Harbor' }),
      ).toHaveAttribute('href', /from=list%3Abest-of-fixture/)
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations).toEqual([])
    })
  }

  test('an unknown list is the not-found page', async ({ page, openRoute }) => {
    await mockLists(page)
    await openRoute('/shelf/lists/nope/', 'light')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Not found' }),
    ).toBeVisible()
  })

  test('the pages do not overflow a phone', async ({ page, openRoute }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await mockLists(page)
    for (const path of ['/shelf/lists', '/shelf/lists/best-of-fixture/']) {
      await openRoute(path, 'light')
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      )
      expect(overflow).toBe(false)
    }
  })
})

const SECOND = '11111111-aaaa-4aaa-8aaa-0000000000aa'

// Mocks the list page and both of its games' detail reads.
async function mockWalk(page, extra = {}) {
  await mockLists(page)
  await page.route('**/api/public/items/*', (route) => {
    const id = route.request().url().split('/').pop().split('?')[0]
    const entry = LIST_PAGE.entries.find(
      (e) => e.item.id === id || e.item.slug === id,
    )
    return entry
      ? route.fulfill({ json: { ...entry.item, ...(extra[id] ?? {}) } })
      : route.fulfill({ status: 404, json: {} })
  })
}

test.describe('Game page: walking a list', () => {
  test('opened from a list page, the game page walks the list in its order', async ({
    page,
    openRoute,
  }) => {
    await mockWalk(page)
    await openRoute('/shelf/lists/best-of-fixture/', 'light')
    await page
      .locator('.ranked-row')
      .nth(0)
      .getByRole('link', { name: 'Lantern Harbor' })
      .click()
    await expect(page).toHaveURL(/from=list%3Abest-of-fixture/)
    await expect(page.getByText(/^In:/)).toContainText('Best of the fixture')
    const nav = page.getByRole('navigation', { name: 'Games in this list' })
    await expect(nav).toContainText('1 of 2')
    await expect(nav.getByRole('link', { name: /Previous/ })).toHaveCount(0)
    await nav.getByRole('link', { name: /Next/ }).click()
    await expect(page).toHaveURL(/from=list%3Abest-of-fixture/)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Second Fixture',
    )
    await expect(nav).toContainText('2 of 2')
    await expect(nav.getByRole('link', { name: /Previous/ })).toBeVisible()
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Best of the fixture' })
      .click()
    await expect(page).toHaveURL(/\/shelf\/lists\/best-of-fixture\/?$/)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Best of the fixture' }),
    ).toBeVisible()
  })

  for (const theme of ['light', 'dark']) {
    test(`a game page shows the take and the lists it is on (${theme})`, async ({
      page,
      openRoute,
    }) => {
      await mockWalk(page, {
        [GAME]: {
          take: 'Short, warm, and over before you want it to be.',
          lists: [
            {
              slug: 'best-of-fixture',
              title: 'Best of the fixture',
              position: 1,
              count: 2,
            },
          ],
        },
      })
      await openRoute(`/shelf/${GAME}/`, theme)
      await expect(
        page.getByText('Short, warm, and over before you want it to be.'),
      ).toBeVisible()
      const panel = page.getByRole('region', { name: 'On these lists' })
      await expect(panel).toContainText('1 of 2')
      await expect(
        panel.getByRole('link', { name: 'Best of the fixture' }),
      ).toHaveAttribute('href', '/shelf/lists/best-of-fixture')
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations).toEqual([])
    })
  }
})

test.describe('Games overview: Finished, by', () => {
  test('a row links to the list filtered the same way', async ({
    page,
    openRoute,
  }) => {
    await mockNext(page)
    await openRoute('/shelf/games', 'light')
    // On a phone the charts sit behind a disclosure.
    await expect(
      page
        .locator('#overview .stat-card')
        .first()
        .or(page.getByRole('button', { name: /Status, ratings/i })),
    ).toBeVisible()
    const charts = page.getByRole('button', { name: /Status, ratings/i })
    if (await charts.isVisible()) await charts.click()
    const card = page.locator('.stat-finished-by')
    await expect(card).toBeVisible()
    await expect(card.getByRole('tab', { name: 'Decade' })).toBeVisible()
    await card.getByRole('tab', { name: 'Decade' }).click()
    await card.getByRole('link', { name: '2020s' }).click()
    await expect(page).toHaveURL(/\/shelf\/games\?.*decade=2020s/)
    await expect(page.locator('.poster-card').first()).toBeVisible()
  })
})
