import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

// /shelf/taste (#861) against the fixture snapshot: three picks give a score
// and three matches, the URL carries the picks across a reload, and axe finds
// nothing serious in either theme. The fixture rates only one game, and the
// page can only suggest rated ones, so the snapshot is served with every game
// rated (the request is intercepted; the fixture file is untouched).
test.skip(!!process.env.E2E_BASE_URL, 'fixture snapshot only')

const fixture = JSON.parse(
  readFileSync(resolve('e2e/fixtures/snapshot/items.json'), 'utf8'),
)
const rated = fixture.map((item, index) =>
  item.type === 'game' && item.rating == null
    ? { ...item, rating: 5 + (index % 5) }
    : item,
)
const THEMES = ['light', 'dark']
// Three role-playing games: they share a play style, so there is a score.
const PICKS = ['Fixture Game 02', 'Fixture Game 07', 'Fixture Game 12']
const FIVE = [...PICKS, 'Fixture Game 17', 'Fixture Game 22']

async function openPage(page, openRoute, path, theme) {
  await page.route('**/snapshot/items.json', (route) =>
    route.fulfill({ json: rated }),
  )
  await openRoute(path, theme)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Taste Match',
  )
  await expect(page.getByLabel('Add a game from my shelf')).toBeVisible()
}

async function pick(page, title) {
  const field = page.getByLabel('Add a game from my shelf')
  await field.fill(title)
  await page.getByRole('button', { name: `Add ${title}` }).click()
  // Wait for the pick to land: the fifth hides the search, and a fill on a
  // field that is going away waits out the test.
  await expect(
    page.getByRole('button', { name: `Remove ${title}` }),
  ).toBeVisible()
  if (await field.isVisible()) await field.fill('')
}

const matchLinks = (page) =>
  page
    .getByRole('heading', { name: 'Three more from my shelf' })
    .locator('xpath=following::ol[1]')
    .getByRole('link')

for (const theme of THEMES) {
  test(`three picks give a score and three matches, and the URL keeps them (${theme})`, async ({
    page,
    openRoute,
  }) => {
    await openPage(page, openRoute, '/shelf/taste', theme)
    await expect(page.getByText('Nothing to compare yet.')).toBeVisible()

    const before = await page.evaluate(() => history.length)
    for (const title of PICKS) await pick(page, title)
    // Picks replace the history entry: three clicks add none.
    expect(await page.evaluate(() => history.length)).toBe(before)

    const headline = page.getByText(
      /^(Close picks|Some common ground|Eclectic picks): \d+% overlap$/,
    )
    await expect(headline).toBeVisible()
    await expect(matchLinks(page)).toHaveCount(3)
    const table = page.getByRole('table', {
      name: 'Which of your picks carries each tag',
    })
    for (const title of PICKS) {
      await expect(
        table.getByRole('columnheader', { name: title }),
      ).toBeVisible()
    }
    const shown = await headline.textContent()
    const matched = await matchLinks(page).allTextContents()

    // The picks are in the address, written without a history entry.
    await expect(page).toHaveURL(/\/shelf\/taste\?picks=[^&]+,[^&]+,[^&]+$/)

    await page.reload()
    await expect(
      page.getByText('Showing the picks from this link.'),
    ).toBeVisible()
    await expect(headline).toHaveText(shown)
    expect(await matchLinks(page).allTextContents()).toEqual(matched)

    await page.getByRole('button', { name: 'Start with my own picks' }).click()
    await expect(page).toHaveURL(/\/shelf\/taste$/)
    await expect(page.getByText('Nothing to compare yet.')).toBeVisible()
  })

  test(`copying a link either says so or shows the link (${theme})`, async ({
    page,
    openRoute,
    context,
  }) => {
    await context
      .grantPermissions(['clipboard-read', 'clipboard-write'])
      .catch(() => {})
    await openPage(page, openRoute, '/shelf/taste', theme)
    for (const title of PICKS) await pick(page, title)
    await page.getByRole('button', { name: 'Copy link to these picks' }).click()
    await expect(
      page.getByText('Link copied.').or(page.getByLabel('Copy this link')),
    ).toBeVisible()
  })

  test(`has no serious a11y violations with a result (${theme})`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
    await openPage(page, openRoute, '/shelf/taste', theme)
    for (const title of PICKS) await pick(page, title)
    await expect(matchLinks(page)).toHaveCount(3)
    await page.getByText('How the score works').click()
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

for (const width of [320, 390, 1280]) {
  for (const [label, titles] of [
    ['three picks', PICKS],
    ['five picks', FIVE],
  ]) {
    test(`${label} do not scroll sideways at ${width}px`, async ({
      page,
      openRoute,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
      await page.setViewportSize({ width, height: 900 })
      await openPage(page, openRoute, '/shelf/taste', 'light')
      for (const title of titles) await pick(page, title)
      await expect(matchLinks(page)).toHaveCount(3)
      const { scroll, inner } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }))
      expect(scroll).toBeLessThanOrEqual(inner)
    })
  }
}
