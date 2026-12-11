import { readFileSync } from 'node:fs'
import { test, expect } from './fixtures.js'

// "Save card" (#863): a game's page and a year's page each draw a PNG in the
// browser and download it. The fixture cover is null and the fixture server has
// no image host, so the cover/CORS path is not exercised here: this proves the
// button, the lazy chunk, the drawing and the download end to end.
test.skip(!!process.env.E2E_BASE_URL, 'fixture snapshot only')

const GAME = '11111111-aaaa-4aaa-8aaa-000000000001'
const YEAR = 2025
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

async function saved(page) {
  const button = page.getByRole('button', { name: 'Save card' })
  await expect(button).toBeVisible()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button.click(),
  ])
  const bytes = readFileSync(await download.path())
  return { name: download.suggestedFilename(), bytes }
}

test('a game page saves its card as a PNG', async ({ page, openRoute }) => {
  await openRoute(`/shelf/${GAME}/`)
  const { name, bytes } = await saved(page)
  expect(name).toMatch(/-library-card\.png$/)
  expect(bytes.subarray(0, 8).equals(PNG)).toBe(true)
  await expect(page.locator('.save-card-live')).toHaveText('Card saved.')
})

test('the year page saves its card as a PNG', async ({ page, openRoute }) => {
  await openRoute(`/shelf/year/${YEAR}/`)
  const { name, bytes } = await saved(page)
  expect(name).toBe(`${YEAR}-in-review-library-card.png`)
  expect(bytes.subarray(0, 8).equals(PNG)).toBe(true)
})

test('the button keeps its width through every state', async ({
  page,
  openRoute,
}) => {
  await openRoute(`/shelf/${GAME}/`)
  const button = page.getByRole('button', { name: 'Save card' })
  const idle = (await button.boundingBox()).width
  await Promise.all([page.waitForEvent('download'), button.click()])
  await expect(page.locator('.save-card-live')).toHaveText('Card saved.')
  await expect(button).toHaveAttribute('data-state', 'done')
  expect((await button.boundingBox()).width).toBe(idle)
})
