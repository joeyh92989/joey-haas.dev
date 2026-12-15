import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'
import { OFF_REASON, serveWatchLog } from './admin-watch-log.fixtures.js'

// The admin Film log (#1062), with mocked answers and no backend: the flow
// (search, pick, log, Undo, delete), the TMDB-not-set and failed-search states,
// no sideways scroll from 320px to 1440px (naming the element past the edge),
// 44px targets on a phone and axe in both themes.
test.skip(!!process.env.E2E_BASE_URL, 'mocked answers only')

const THEMES = ['light', 'dark']
const PATH = '/admin/watching/log'

async function open(page, openRoute, theme, size, options) {
  const served = await serveWatchLog(page, options)
  if (size) await page.setViewportSize(size)
  await openRoute(PATH, theme)
  await expect(page.getByRole('heading', { name: 'Film log' })).toBeVisible()
  await expect(page.getByText('Recent').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.mouse.move(1, 1)
  // The theme fades colours (transition-colors): let it finish.
  await page.waitForTimeout(400)
  return served
}

/** Types the query and waits for the results (or the state that stands for them). */
async function search(page, query = 'dune') {
  await page.getByLabel('Title').fill(query)
}

async function pick(page) {
  await search(page)
  await page.getByRole('button', { name: 'Dune: Part Two 2024' }).click()
  await expect(page.getByRole('heading', { name: 'Log it' })).toBeVisible()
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
  {
    name: 'log and search',
    prep: (page) => search(page),
    ready: 'Dune: Part Two',
  },
  { name: 'empty log', options: { empty: true }, ready: 'Nothing logged yet.' },
  {
    name: 'picked, watched',
    prep: pick,
    ready: 'Save',
  },
  {
    name: 'picked, stopped',
    prep: async (page) => {
      await pick(page)
      await page.getByRole('radio', { name: 'Stopped' }).check()
    },
    ready: 'Enter the minutes in.',
  },
  {
    name: 'picked, seen before',
    prep: async (page) => {
      await pick(page)
      await page.getByRole('radio', { name: 'Seen before' }).check()
    },
    ready: 'Pick a rating.',
  },
  {
    name: 'saved',
    prep: async (page) => {
      await pick(page)
      await page.getByRole('radio', { name: '8' }).check()
      await page.getByRole('button', { name: 'Save' }).click()
      await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
    },
    ready: /^Saved\./,
  },
  {
    name: 'delete asked',
    prep: async (page) => {
      await page.getByRole('button', { name: 'Delete entry, Conclave' }).click()
      await expect(
        page.getByRole('button', { name: 'Keep Conclave' }),
      ).toBeVisible()
    },
    ready: 'Keep',
  },
  {
    name: 'TMDB not set',
    options: { configured: false },
    prep: (page) => search(page),
    ready: OFF_REASON,
  },
  {
    name: 'search failed',
    options: { searchFails: true },
    prep: (page) => search(page),
    ready: 'Try again',
  },
]

async function reach(page, openRoute, state, theme, size) {
  await open(page, openRoute, theme, size, state.options)
  if (state.prep) await state.prep(page)
  await expect(page.getByText(state.ready).first()).toBeVisible()
  await page.mouse.move(1, 1)
  await page.waitForTimeout(400)
}

test('searches, picks and logs a film, then undoes it', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const { calls } = await open(page, openRoute, 'light', {
    width: 1280,
    height: 900,
  })
  await pick(page)
  // The search collapsed to a summary.
  await expect(page.getByLabel('Title')).toHaveCount(0)
  await page.getByRole('radio', { name: '8' }).check()
  await page.getByLabel(/Note/).fill('Loud and long. Worth the disc.')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/^Saved\. Dune: Part Two \(2024\)/)).toBeVisible()
  expect(calls[0].body).toMatchObject({
    tmdb_id: 693134,
    mode: 'watched',
    where: 'disc',
    rating: 8,
    note: 'Loud and long. Worth the disc.',
  })
  await expect(page.getByText('Loud and long. Worth the disc.')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Loud and long. Worth the disc.')).toHaveCount(0)
  expect(calls[1]).toMatchObject({ method: 'DELETE' })
})

test('a stopped film needs its minutes, and has no date', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const { calls } = await open(page, openRoute, 'light', {
    width: 1280,
    height: 900,
  })
  await pick(page)
  await page.getByRole('radio', { name: 'Stopped' }).check()
  await expect(page.getByLabel('Date')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()
  await page.getByLabel('Minutes in').fill('47')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/^Saved\./)).toBeVisible()
  expect(calls[0].body).toMatchObject({ mode: 'stopped', minutes_in: 47 })
  expect(calls[0].body).not.toHaveProperty('watched_on')
})

test('a film seen before saves with no Undo', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  await open(page, openRoute, 'light', { width: 1280, height: 900 })
  await pick(page)
  await page.getByRole('radio', { name: 'Seen before' }).check()
  await page.getByRole('radio', { name: '9' }).check()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/^Saved\. Dune: Part Two/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

test('deleting a row asks in place first', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  const { calls } = await open(page, openRoute, 'light', {
    width: 1280,
    height: 900,
  })
  await page.getByRole('button', { name: 'Delete entry, Conclave' }).click()
  expect(calls).toEqual([])
  await page
    .getByRole('button', { name: 'Delete entry, Conclave' })
    .last()
    .click()
  await expect(page.getByText('Conclave')).toHaveCount(0)
  expect(calls[0]).toMatchObject({ method: 'DELETE', id: 1 })
})

test('TMDB not set says its reason as plain words, not an error', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  await open(
    page,
    openRoute,
    'light',
    { width: 1280, height: 900 },
    {
      configured: false,
    },
  )
  await search(page)
  await expect(page.getByText(OFF_REASON)).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByLabel('Title')).toBeDisabled()
  // The log still shows.
  await expect(page.getByText('Conclave')).toBeVisible()
})

test('a watch a disc run counts has no delete', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  await open(page, openRoute, 'light', { width: 1280, height: 900 })
  await expect(page.getByText('Counted on a disc run')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Delete entry, Heat' }),
  ).toHaveCount(0)
})

test('the TMDB credit is the last thing on the page, once', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough')
  await open(page, openRoute, 'light', { width: 1280, height: 900 })
  const credit = page.getByRole('link', {
    name: 'This product uses the TMDB API but is not endorsed or certified by TMDB',
  })
  await expect(credit).toHaveCount(1)
  await expect(credit).toHaveAttribute('href', 'https://www.themoviedb.org')
  const size = await credit.evaluate((el) => getComputedStyle(el).fontSize)
  expect(size).toBe('12px')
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
          'main :is(button, summary, label:has(input), a, input:not([type=radio])):not(h1 a, h2 a, h3 a)',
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
      await reach(page, openRoute, state, theme, { width: 1280, height: 900 })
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
