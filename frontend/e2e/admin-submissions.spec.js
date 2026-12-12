import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

// The Submissions moderation page (#871) against the real backend and the
// e2e database: seed through the public route, then approve, undo and reject
// in the browser. Desktop project only.
//
// Seeding has two traps. The public route silently drops (202, nothing
// stored) a user agent that names itself automated, and Playwright's default
// contains "HeadlessChrome", so every seeding request sends a plain browser
// UA. And the form token must be at least 3 s old: one token is fetched, aged
// 3.1 s, and reused for both rows (each needs its own request_id). Rows left
// by other runs stay in the list, so the spec only asserts on its own unique
// titles and on the pending count relative to where it started.
//
// Each run seeds 2 rows from one IP, and the public route's in-memory cap is
// 5 per IP per day, so a third run against a long-lived local backend gets
// 429: restart the backend. CI starts fresh.
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const TOKEN_MIN_AGE_MS = 3100

async function pending(request) {
  const response = await request.get('/api/submissions/count')
  expect(response.status()).toBe(200)
  return (await response.json()).pending
}

// The link's name is "Submissions, N to review"; Playwright may space the
// comma, so match the shape rather than the exact string.
const badge = (n) => new RegExp(`^Submissions\\s*,\\s*${n} to review$`)

test('approve, undo and reject a visitor suggestion; the badge follows', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  const tag = randomUUID().slice(0, 8)
  const keep = `E2E Keep ${tag}`
  const drop = `E2E Drop ${tag}`
  const headers = { 'User-Agent': BROWSER_UA }
  const before = await pending(page.request)

  const tokenResponse = await page.request.get(
    '/api/public/submissions/token',
    {
      headers,
    },
  )
  expect(tokenResponse.status()).toBe(200)
  const { token } = await tokenResponse.json()
  await page.waitForTimeout(TOKEN_MIN_AGE_MS)
  for (const title of [keep, drop]) {
    const sent = await page.request.post('/api/public/submissions', {
      headers,
      data: {
        kind: 'game',
        title,
        by_name: 'E2E',
        message: 'Seeded by the admin e2e.',
        website: '',
        token,
        request_id: randomUUID(),
      },
    })
    expect(sent.status()).toBe(202)
  }
  // 202 is also what a dropped request answers: the count proves they landed.
  expect(await pending(page.request)).toBe(before + 2)

  await page.goto('/admin/site/submissions')
  const link = page.getByRole('link', { name: /^Submissions/ })
  await expect(link).toHaveAccessibleName(badge(before + 2))
  const rowOf = (title) => page.getByRole('listitem').filter({ hasText: title })

  // Approve: the row loses its buttons, the badge drops by one.
  await rowOf(keep).getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('status').filter({ hasText: keep })).toBeVisible()
  await expect(
    rowOf(keep).getByRole('button', { name: 'Approve' }),
  ).toHaveCount(0)
  await expect(link).toHaveAccessibleName(badge(before + 1))

  // Undo puts it back to pending.
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(
    rowOf(keep).getByRole('button', { name: 'Approve' }),
  ).toBeVisible()
  await expect(link).toHaveAccessibleName(badge(before + 2))

  // Reject the other one; the decision is on the server, not only on screen.
  await rowOf(drop).getByRole('button', { name: 'Reject' }).click()
  await expect(rowOf(drop).getByRole('button', { name: 'Reject' })).toHaveCount(
    0,
  )
  await expect(link).toHaveAccessibleName(badge(before + 1))
  expect(await pending(page.request)).toBe(before + 1)

  await page.reload()
  await expect(
    rowOf(keep).getByRole('button', { name: 'Approve' }),
  ).toBeVisible()
  await expect(rowOf(drop).getByRole('button', { name: 'Reject' })).toHaveCount(
    0,
  )
})
