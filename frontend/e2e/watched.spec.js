import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

// /shelf/watched (#1063) with GET /api/public/watched mocked: films by year and
// month under a Jump to index, the shown fields only, the TMDB credit once,
// and no serious axe finding in either theme. The mock carries two fields the
// real API never sends, to prove the page would not draw them anyway.
test.skip(!!process.env.E2E_BASE_URL, 'API is mocked here')

const THEMES = ['light', 'dark']
const ENTRIES = [
  {
    title: 'Die Hard',
    year: 1988,
    poster_url: null,
    rating: 9,
    watched_on: '2026-12-12',
    where_watched: 'Hidden Service',
    note: 'Hidden note',
  },
  {
    title: 'Frankenstein',
    year: 2025,
    poster_url: null,
    rating: 7,
    watched_on: '2026-12-06',
  },
  {
    title: 'The Holdovers',
    year: 2023,
    poster_url: null,
    rating: 9,
    watched_on: '2026-11-28',
  },
  {
    title: 'Knives Out',
    year: 2019,
    poster_url: null,
    rating: 8,
    watched_on: '2025-12-27',
  },
]

async function openPage(page, openRoute, theme, body) {
  await page.route('**/api/public/watched', (route) =>
    body === 'fail'
      ? route.fulfill({ status: 500, body: 'no' })
      : route.fulfill({ json: body }),
  )
  await openRoute('/shelf/watched', theme)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watched')
}

for (const theme of THEMES) {
  test(`shows the diary by year and month (${theme})`, async ({
    page,
    openRoute,
  }) => {
    await openPage(page, openRoute, theme, { entries: ENTRIES })
    await expect(
      page.getByRole('heading', { level: 3, name: /^December 2026/ }),
    ).toBeVisible()
    const row = page.getByText('Die Hard').locator('xpath=ancestor::li[1]')
    await expect(row.locator('time')).toHaveAttribute('datetime', '2026-12-12')
    await expect(row.getByRole('img', { name: '9 out of 10' })).toBeVisible()
    await expect(page.getByText('Hidden Service')).toHaveCount(0)
    await expect(page.getByText('Hidden note')).toHaveCount(0)
    await expect(page.getByRole('link', { name: /TMDB/ })).toHaveCount(1)
  })

  test(`the index jumps to a month (${theme})`, async ({ page, openRoute }) => {
    await openPage(page, openRoute, theme, { entries: ENTRIES })
    const nav = page.getByRole('navigation', { name: 'Jump to' })
    await nav.getByRole('link', { name: /^2025/ }).click()
    await expect(page).toHaveURL(/#watched-2025$/)
    await expect(
      page.getByRole('heading', { level: 2, name: /^2025/ }),
    ).toBeInViewport()
  })

  test(`has no serious a11y violations (${theme})`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
    await openPage(page, openRoute, theme, { entries: ENTRIES })
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze()
    const serious = results.violations.filter((v) =>
      ['serious', 'critical'].includes(v.impact),
    )
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' '))}`),
    ).toEqual([])
  })
}

test('empty diary says so, with no credit', async ({ page, openRoute }) => {
  await openPage(page, openRoute, 'light', { entries: [] })
  await expect(page.getByText('No films logged yet.')).toBeVisible()
  await expect(page.getByRole('link', { name: /TMDB/ })).toHaveCount(0)
})

test('a failed read shows the shared words and Try again', async ({
  page,
  openRoute,
}) => {
  await openPage(page, openRoute, 'light', 'fail')
  await expect(page.getByRole('alert')).toContainText('That didn’t load')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

for (const width of [320, 400, 1280]) {
  test(`the diary does not scroll sideways at ${width}px`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
    await page.setViewportSize({ width, height: 900 })
    await openPage(page, openRoute, 'light', { entries: ENTRIES })
    await expect(page.getByText('Die Hard')).toBeVisible()
    const { scroll, inner } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
    }))
    expect(scroll).toBeLessThanOrEqual(inner)
  })
}
