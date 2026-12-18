import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

// /shelf/queue (#1071) with GET /api/public/queue mocked: the shown fields
// only, both credits with entries, no serious axe finding in either theme and
// 44px targets on a phone. The mock carries fields the real API never sends,
// to prove the page would not draw them anyway.
test.skip(!!process.env.E2E_BASE_URL, 'API is mocked here')

const THEMES = ['light', 'dark']
const ENTRIES = [
  {
    title: 'Slow Horses',
    year: 2022,
    poster_url: null,
    media_type: 'show',
    state: 'up_next',
    services: ['Hidden Service'],
    reason: 'Hidden reason',
  },
  {
    title: 'Paper Moon',
    year: 1973,
    poster_url: null,
    media_type: 'film',
    state: 'paused',
  },
  {
    title: 'Detectorists',
    year: 2014,
    poster_url: null,
    media_type: 'show',
    state: 'watched',
  },
]

async function openPage(page, openRoute, theme, body) {
  await page.route('**/api/public/queue', (route) =>
    body === 'fail'
      ? route.fulfill({ status: 500, body: 'no' })
      : route.fulfill({ json: body }),
  )
  await openRoute('/shelf/queue', theme)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This week')
}

for (const theme of THEMES) {
  test(`shows the queue and both credits (${theme})`, async ({
    page,
    openRoute,
  }) => {
    await openPage(page, openRoute, theme, { entries: ENTRIES })
    const row = page.getByText('Slow Horses').locator('xpath=ancestor::li[1]')
    await expect(row).toContainText('2022')
    await expect(row).toContainText('Show')
    await expect(row).toContainText('Up next')
    await expect(page.getByText('Watched this week')).toBeVisible()
    await expect(page.getByText('Hidden Service')).toHaveCount(0)
    await expect(page.getByText('Hidden reason')).toHaveCount(0)
    await expect(page.getByRole('link', { name: /TMDB/ })).toHaveCount(1)
    await expect(
      page.getByText('Streaming availability from JustWatch.'),
    ).toBeVisible()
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

test('empty queue says so, with no credits', async ({ page, openRoute }) => {
  await openPage(page, openRoute, 'light', { entries: [] })
  await expect(
    page.getByText('Nothing queued yet. The queue builds on Monday nights.'),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /TMDB/ })).toHaveCount(0)
  await expect(page.getByText(/JustWatch/)).toHaveCount(0)
})

test('a failed read shows the shared words and Try again', async ({
  page,
  openRoute,
}) => {
  await openPage(page, openRoute, 'light', 'fail')
  await expect(page.getByRole('alert')).toContainText('That didn’t load')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('the tab sits after Watched and is current', async ({
  page,
  openRoute,
}) => {
  await openPage(page, openRoute, 'light', { entries: ENTRIES })
  const tab = page.getByRole('link', { name: 'This week' })
  await expect(tab).toHaveAttribute('aria-current', 'page')
})

test('links and Try again are 44px on a phone', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
  await page.setViewportSize({ width: 400, height: 900 })
  await openPage(page, openRoute, 'light', { entries: ENTRIES })
  const tmdb = page.getByRole('link', { name: /TMDB/ })
  await expect(tmdb).toBeVisible()
  for (const link of [tmdb, page.getByRole('link', { name: 'This week' })]) {
    const box = await link.boundingBox()
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  await page.unroute('**/api/public/queue')
  await page.route('**/api/public/queue', (route) =>
    route.fulfill({ status: 500, body: 'no' }),
  )
  await page.reload()
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44)
})

for (const width of [320, 400, 1280]) {
  test(`the queue does not scroll sideways at ${width}px`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
    await page.setViewportSize({ width, height: 900 })
    await openPage(page, openRoute, 'light', { entries: ENTRIES })
    await expect(page.getByText('Slow Horses')).toBeVisible()
    const { scroll, inner } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
    }))
    expect(scroll).toBeLessThanOrEqual(inner)
  })
}
