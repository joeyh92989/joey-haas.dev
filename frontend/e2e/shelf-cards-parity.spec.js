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

// Wave B (#767): the game page walks the list it was opened from, its chips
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
