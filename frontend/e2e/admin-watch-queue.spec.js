import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'
import { serveWatchQueue } from './admin-watch-queue.fixtures.js'

// The admin Queue (#1070), with mocked answers and no backend: the flow
// (Wrap up, Stopped here, Swap, Not this week), the unavailable and empty
// states, no sideways scroll from 320px to 1440px, 44px targets on a phone,
// the credits last, and axe in both themes.
test.skip(!!process.env.E2E_BASE_URL, 'mocked answers only')

const THEMES = ['light', 'dark']
const PATH = '/admin/watching/queue'

async function open(page, openRoute, theme, size, options) {
  const served = await serveWatchQueue(page, options)
  if (size) await page.setViewportSize(size)
  await openRoute(PATH, theme)
  await expect(page.getByRole('heading', { name: 'Queue' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.mouse.move(1, 1)
  // The theme fades colours (transition-colors): let it finish.
  await page.waitForTimeout(400)
  return served
}

/** The elements past the right edge that no scroller contains. */
async function wideElements(page) {
  return page.evaluate(() => {
    const inner = document.documentElement.clientWidth
    const name = (el) =>
      `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).slice(0, 3).join('.')} "${(el.textContent || '').trim().slice(0, 24)}"`
    const wide = [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > inner + 0.5)
      .filter((el) => {
        for (let p = el.parentElement; p; p = p.parentElement) {
          const overflow = getComputedStyle(p).overflowX
          if (overflow === 'auto' || overflow === 'scroll') return false
        }
        return true
      })
      .slice(0, 5)
      .map(name)
    return { wide, scroll: document.documentElement.scrollWidth, inner }
  })
}

// Each state: how the page is served and what to do to reach it.
const STATES = [
  { name: 'the week', ready: 'This week' },
  {
    name: 'empty queue',
    options: { empty: true },
    ready: 'The queue builds Monday night.',
  },
  {
    name: 'unavailable',
    options: { unavailable: true },
    ready: 'No longer on your services',
  },
  {
    name: 'wrap up open',
    prep: async (page) => {
      await page
        .getByRole('button', { name: 'Watched Michael Clayton' })
        .click()
      await expect(page.getByRole('dialog', { name: 'Wrap up' })).toBeVisible()
    },
    ready: 'Wrap up',
  },
  {
    name: 'stopped here',
    prep: async (page) => {
      await page
        .getByRole('button', { name: 'Stopped here, Michael Clayton' })
        .click()
      await expect(page.getByRole('spinbutton')).toBeVisible()
    },
    ready: 'minutes in',
  },
  {
    name: 'swap off',
    options: { swapFits: false },
    prep: async (page) => {
      await page.getByRole('button', { name: 'Swap Michael Clayton' }).click()
    },
    ready: /^Swap is off:/,
  },
]

async function reach(page, openRoute, state, theme, size) {
  await open(page, openRoute, theme, size, state.options)
  if (state.prep) await state.prep(page)
  await expect(page.getByText(state.ready).first()).toBeVisible()
  await page.mouse.move(1, 1)
  await page.waitForTimeout(400)
}

const DESKTOP = { width: 1280, height: 900 }

test('wraps up a film with a date, rating and note', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const { calls } = await open(page, openRoute, 'light', DESKTOP)
  await page.getByRole('button', { name: 'Watched Michael Clayton' }).click()
  const dialog = page.getByRole('dialog', { name: 'Wrap up' })
  await dialog.getByLabel('Date').fill('2026-12-12')
  await dialog.getByRole('radio', { name: '8' }).check()
  await dialog.getByLabel(/Note/).fill('Tight.')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(
    page.getByText('Saved. Michael Clayton (2007), watched Dec 12, 8/10.'),
  ).toBeVisible()
  expect(calls.find((c) => c.path.endsWith('/watched')).body).toEqual({
    watched_on: '2026-12-12',
    rating: 8,
    note: 'Tight.',
  })
  await expect(
    page
      .getByRole('listitem')
      .filter({ hasText: 'Michael Clayton' })
      .getByText('Watched', { exact: true }),
  ).toBeVisible()
})

test('Stopped here needs whole minutes, then saves', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const { calls } = await open(page, openRoute, 'light', DESKTOP)
  await page
    .getByRole('button', { name: 'Stopped here, Michael Clayton' })
    .click()
  const save = page.getByRole('button', { name: 'Save' })
  await expect(save).toBeDisabled()
  await page.getByRole('spinbutton').fill('0')
  await expect(save).toBeDisabled()
  await page.getByRole('spinbutton').fill('40')
  await save.click()
  await expect(
    page.getByText('Saved. Michael Clayton (2007), stopped 40 min in.'),
  ).toBeVisible()
  expect(calls.find((c) => c.path.endsWith('/stopped')).body).toEqual({
    minutes_in: 40,
  })
})

test('Swap puts the next pick in, and Not this week frees a slot', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  await open(page, openRoute, 'light', DESKTOP)
  await page.getByRole('button', { name: 'Swap Michael Clayton' }).click()
  await expect(
    page.getByText(/^Swapped\. Michael Clayton is out/),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Not this week, Andor' }).click()
  await expect(
    page.getByText(/^Not this week: Andor\. 1 slot open\./),
  ).toBeVisible()
})

test('a swap with nothing that fits says why and turns off', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  await open(page, openRoute, 'light', DESKTOP, { swapFits: false })
  await page.getByRole('button', { name: 'Swap Michael Clayton' }).click()
  await expect(
    page.getByText('Swap is off: No other pick fits two slots.'),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Swap Michael Clayton' }),
  ).toBeDisabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('an entry off the services leads with Swap and has no Stopped here', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const { calls } = await open(page, openRoute, 'light', DESKTOP, {
    unavailable: true,
  })
  await expect(page.getByText('No longer on your services')).toBeVisible()
  expect(calls.filter((c) => c.path.endsWith('/recheck'))).toHaveLength(1)
  await expect(
    page.getByRole('button', { name: 'Stopped here, Michael Clayton' }),
  ).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Watched Michael Clayton' }),
  ).toBeVisible()
})

test('the credits end the page: TMDB, then JustWatch, once each', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  await open(page, openRoute, 'light', DESKTOP)
  const tmdb = page.getByRole('link', {
    name: 'This product uses the TMDB API but is not endorsed or certified by TMDB',
  })
  await expect(tmdb).toHaveCount(1)
  await expect(tmdb).toHaveAttribute('href', 'https://www.themoviedb.org')
  const jw = page.getByText('Streaming availability from JustWatch.')
  await expect(jw).toHaveCount(1)
  expect(await jw.evaluate((el) => getComputedStyle(el).fontSize)).toBe('12px')
  // JustWatch is the last thing in the page's column.
  const last = await page.evaluate(() => {
    const column = document
      .querySelector('main h1')
      .closest('div[class*="max-w"]')
    return column?.lastElementChild?.textContent
  })
  expect(last).toBe('Streaming availability from JustWatch.')
})

for (const state of STATES) {
  for (const width of [320, 390, 1280, 1440]) {
    for (const theme of THEMES) {
      test(`${state.name} does not scroll sideways at ${width}px (${theme})`, async ({
        page,
        openRoute,
      }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
        await reach(page, openRoute, state, theme, { width, height: 900 })
        const found = await wideElements(page)
        expect(found.wide, 'elements past the right edge').toEqual([])
        expect(found.scroll).toBeLessThanOrEqual(found.inner)
      })
    }
  }
}

for (const state of STATES) {
  test(`${state.name}: controls are 44px tall on a phone`, async ({
    page,
    openRoute,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
    await reach(page, openRoute, state, 'light', { width: 390, height: 900 })
    const short = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          ':is(main, dialog[open]) :is(button, summary, label:has(input), a, input:not([type=radio])):not(h1 a, h2 a, h3 a)',
        ),
      ]
        .filter((el) => {
          const box = el.getBoundingClientRect()
          return (
            box.height > 0 &&
            getComputedStyle(el).display !== 'inline' &&
            box.height < 43.5
          )
        })
        .map(
          (el) =>
            `${el.tagName}.${String(el.className).slice(0, 40)} "${(el.textContent || el.value || '').trim().slice(0, 16)}" ${Math.round(el.getBoundingClientRect().height)}px`,
        ),
    )
    expect(short).toEqual([])
  })
}

for (const state of STATES) {
  for (const theme of THEMES) {
    test(`${state.name} has no serious axe violations (${theme})`, async ({
      page,
      openRoute,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
      await reach(page, openRoute, state, theme, DESKTOP)
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze()
      const serious = results.violations.filter((v) =>
        ['serious', 'critical'].includes(v.impact),
      )
      expect(
        serious.map((v) => `${v.id}: ${v.nodes[0].target.join(' ')}`),
      ).toEqual([])
    })
  }
}
