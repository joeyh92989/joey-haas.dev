import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

// The "Recommend a game" form on /shelf/games (#871), against page.route
// mocks of the token and the POST. The mocks are registered after openRoute's
// catch-all abort, so they win (Playwright runs the last route first).
test.skip(!!process.env.E2E_BASE_URL, 'mocked API only')

const TOKEN = '**/api/public/submissions/token'
const POST = '**/api/public/submissions'

// The mocks copy the server (backend/submissions.py): the token is its issue
// time, and a POST with a token under 3 s old gets a silent 202 that stores
// nothing. `posts` holds only what the server would have stored.
const MIN_AGE_MS = 3000
const SLOW = { timeout: 15_000 }

/** Open the page, mock the token, and return the list of stored POST bodies. */
async function setup(page, openRoute, answers) {
  const posts = []
  const queue = [...answers]
  await openRoute('/shelf/games')
  await page.route(TOKEN, (route) =>
    route.fulfill({ json: { token: `tok-${Date.now()}` } }),
  )
  await page.route(POST, (route) => {
    const sent = route.request().postDataJSON()
    const age = Date.now() - Number(String(sent.token).slice(4))
    if (age < MIN_AGE_MS)
      return route.fulfill({ status: 202, json: { ok: true } })
    posts.push(sent)
    const [status, body] = queue.shift() ?? [202, { ok: true }]
    return route.fulfill({ status, json: body })
  })
  return posts
}

async function openForm(page) {
  await page.getByText('Recommend a game', { exact: true }).click()
  await expect(page.getByLabel('Game', { exact: true })).toBeVisible()
}

async function fillAndSend(page, title = 'Hades') {
  await page.getByLabel('Game', { exact: true }).fill(title)
  await page.getByRole('button', { name: 'Send' }).click()
}

test('a recommendation is sent and thanked', async ({ page, openRoute }) => {
  const posts = await setup(page, openRoute, [[202, { ok: true }]])
  await openForm(page)
  await fillAndSend(page)
  await expect(page.getByText('Thanks — I read every one.')).toBeVisible(SLOW)
  expect(posts).toHaveLength(1)
  expect(posts[0]).toMatchObject({ kind: 'game', title: 'Hades', website: '' })
})

test('the daily cap says to try again tomorrow and keeps the draft', async ({
  page,
  openRoute,
}) => {
  await setup(page, openRoute, [[429, { detail: 'cap' }]])
  await openForm(page)
  await fillAndSend(page)
  await expect(
    page.getByText('That’s enough for today. Try again tomorrow.'),
  ).toBeVisible(SLOW)
  await expect(page.getByLabel('Game', { exact: true })).toHaveValue('Hades')
})

test('a stale token is replaced and the retry keeps the request id', async ({
  page,
  openRoute,
}) => {
  const posts = await setup(page, openRoute, [
    [422, { detail: 'stale' }],
    [202, { ok: true }],
  ])
  await openForm(page)
  await fillAndSend(page)
  await expect(page.getByText('Thanks — I read every one.')).toBeVisible(SLOW)
  expect(posts).toHaveLength(2)
  expect(posts[1].request_id).toBe(posts[0].request_id)
})

test('the honeypot cannot be focused by keyboard', async ({
  page,
  openRoute,
}) => {
  await setup(page, openRoute, [])
  await openForm(page)
  const trap = page.locator('input[name="website"]')
  await expect(trap).toHaveAttribute('tabindex', '-1')
  // Tab through the form: focus never lands on the trap.
  await page.getByLabel('Game', { exact: true }).focus()
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab')
    await expect(trap).not.toBeFocused()
  }
})

test('the open form has no serious a11y violations', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  await setup(page, openRoute, [])
  await openForm(page)
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze()
  const serious = results.violations
    .filter((v) => ['serious', 'critical'].includes(v.impact))
    .map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(' '))
          .slice(0, 3)
          .join(', ')}`,
    )
  expect(serious).toEqual([])
})
