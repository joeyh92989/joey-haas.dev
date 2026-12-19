import { test, expect } from './fixtures.js'
import { kitchen } from '../src/content/kitchen.js'
import { NOT_FOUND_PATH, routePaths, sampleRecipe } from './routes.js'

const THEMES = ['light', 'dark']

for (const path of routePaths()) {
  for (const theme of THEMES) {
    test(`${path} renders (${theme})`, async ({
      page,
      openRoute,
    }, testInfo) => {
      const { response, errors } = await openRoute(path, theme)
      expect(response.status()).toBeLessThan(400)
      await expect(page.locator('h1').first()).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      if (testInfo.project.name === 'phone') {
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        )
        expect(overflow).toBeLessThanOrEqual(1)
      }
      expect(errors).toEqual([])
    })
  }
}

// A recipe page renders its recipe, not the Not found page an unknown slug
// gets (which would pass the h1 check above).
for (const theme of THEMES) {
  test(`a recipe page renders its recipe (${theme})`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(!kitchen.enabled, 'Kitchen is hidden (#1262)')
    const recipe = sampleRecipe()
    const { response, errors } = await openRoute(recipe.path, theme)
    expect(response.status()).toBeLessThan(400)
    await expect(
      page.getByRole('heading', { level: 1, name: recipe.title }),
    ).toBeVisible()
    await expect(page).toHaveTitle(`${recipe.title} · Kitchen · Joey Haas`)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    if (testInfo.project.name === 'phone') {
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(1)
    }
    expect(errors).toEqual([])
  })
}

// An unknown path may come back as 404 (or as the SPA shell, per host); what
// matters is that the NotFound page's own heading renders.
for (const theme of THEMES) {
  test(`unknown path shows the NotFound page heading (${theme})`, async ({
    page,
    openRoute,
  }, testInfo) => {
    const { errors } = await openRoute(NOT_FOUND_PATH, theme)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Not found' }),
    ).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    if (testInfo.project.name === 'phone') {
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(1)
    }
    expect(errors).toEqual([])
  })
}

// #719: the 3D shelf is public. Headless Chromium may or may not give it
// WebGL and the e2e server has no items, so the body may be the fallback or
// a loading line; what matters is the page heading, not Not found.
test('/shelf/3d renders for a public visitor', async ({ page, openRoute }) => {
  const { errors } = await openRoute('/shelf/3d')
  await expect(
    page.getByRole('heading', { level: 1, name: '3D shelf' }),
  ).toBeVisible()
  expect(errors).toEqual([])
})

// #180: the 30-day chart shares the column on a phone instead of scrolling
// in its own box. The page-level check above cannot see that box.
test('/stats chart does not scroll sideways on a phone', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout only')
  const series = Array.from({ length: 30 }, (_, index) => ({
    day: `2026-10-${String(index + 1).padStart(2, '0')}`,
    views: index + 1,
  }))
  const summary = {
    start: '2026-10-01',
    end: '2026-10-30',
    views: 465,
    visitors: 120,
    views_per_visitor: 3.9,
    best_day: { day: '2026-10-30', views: 30 },
    series,
    pages: [],
    referrers: [],
    referrers_other: 0,
    devices: [],
    live_since: '2026-09-01',
  }
  const body = JSON.stringify({ thirty: summary, all: summary })
  const answer = (route) =>
    route.fulfill({ contentType: 'application/json', body })
  await page.route('**/api/public/site-stats', answer)
  await page.route('**/snapshot/site-stats.json', answer)
  await openRoute('/stats')
  const box = page.locator('.site-stats-days')
  await expect(box).toBeVisible()
  const { scrollWidth, clientWidth } = await box.evaluate((node) => ({
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)
})

// Kitchen is hidden behind `kitchen.enabled` (#1262): its URL is the Not found
// page, which says so in the heading and stays out of search.
test('a hidden Kitchen answers with the Not found page', async ({
  page,
  openRoute,
}) => {
  test.skip(kitchen.enabled, 'Kitchen is live')
  await openRoute('/kitchen', 'dark')
  await expect(
    page.getByRole('heading', { level: 1, name: /not found/i }),
  ).toBeVisible()
  await expect(page).toHaveTitle('Not found · Joey Haas')
})
