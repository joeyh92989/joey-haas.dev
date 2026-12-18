import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

// The admin Rate a few page (#1072), with mocked answers and no backend: rate
// a card, undo it, skip one, 44px scale buttons on a phone, no sideways
// scroll, axe in both themes.
test.skip(!!process.env.E2E_BASE_URL, 'mocked answers only')

const PATH = '/admin/watching/rate'
const CARDS = [
  {
    media_type: 'movie',
    tmdb_id: 949,
    title: 'Heat',
    year: 1995,
    poster_url: null,
    source: 'disc',
    services: [],
    disc_format: null,
    item_id: 'a',
  },
  {
    media_type: 'tv',
    tmdb_id: 83867,
    title: 'Andor',
    year: 2022,
    poster_url: null,
    source: 'pool',
    services: ['disney_plus'],
  },
]

/** Serves the list and the rating POST; `calls` records each POST body. */
async function serve(page) {
  const calls = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })
    if (path === '/api/auth/me') return json({ email: 'admin@example.com' })
    if (path === '/api/track') return route.abort()
    if (path === '/api/intake/counts') return json({ shelf: 0, closet: 0 })
    if (path === '/api/watching/rate' && request.method() === 'GET')
      return json({ cards: CARDS, has_more: false, pool_empty: false })
    if (path === '/api/watching/rate' && request.method() === 'POST') {
      calls.push(request.postDataJSON())
      return json({ rating: request.postDataJSON().rating })
    }
    return json({ detail: 'not mocked' }, 404)
  })
  return calls
}

async function open(page, openRoute, theme, size) {
  const calls = await serve(page)
  if (size) await page.setViewportSize(size)
  await openRoute(PATH, theme)
  await expect(page.getByRole('heading', { name: 'Rate a few' })).toBeVisible()
  await expect(page.getByText('Heat')).toBeVisible()
  await page.waitForLoadState('networkidle')
  return calls
}

test('rates a card, then undoes it', async ({ page, openRoute }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const calls = await open(page, openRoute, 'light', {
    width: 1280,
    height: 900,
  })
  await page
    .getByRole('group', { name: 'Rate Heat, 1 to 10' })
    .getByRole('button', { name: '9', exact: true })
    .click()
  await expect(page.getByText('Rated Heat 9.')).toBeVisible()
  expect(calls[0]).toMatchObject({
    media_type: 'movie',
    tmdb_id: 949,
    rating: 9,
  })
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Rating removed from Heat.')).toBeVisible()
  expect(calls[1]).toMatchObject({ tmdb_id: 949, rating: null })
})

test('Not seen hides a card for the visit and stores nothing', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const calls = await open(page, openRoute, 'light', {
    width: 1280,
    height: 900,
  })
  await page.getByRole('button', { name: 'Not seen: Andor' }).click()
  await expect(page.getByText('Andor skipped for this visit.')).toBeVisible()
  expect(calls).toHaveLength(0)
})

for (const theme of ['light', 'dark']) {
  test(`phone: 44px scale, no sideways scroll, axe clean (${theme})`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
    await open(page, openRoute, theme, { width: 400, height: 820 })
    const key = page
      .getByRole('group', { name: 'Rate Heat, 1 to 10' })
      .getByRole('button', { name: '5', exact: true })
    expect((await key.boundingBox()).height).toBeGreaterThanOrEqual(44)
    const { scroll, inner } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: document.documentElement.clientWidth,
    }))
    expect(scroll).toBeLessThanOrEqual(inner)
    const results = await new AxeBuilder({ page }).analyze()
    expect(results.violations.map((v) => v.id)).toEqual([])
  })
}
