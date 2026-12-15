import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@playwright/test'
import { tabRings } from './focus-ring.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mockSite } from './site-mocks.js'

// The Site area (#535, slice 3): Analytics with long names and big numbers, at the four review widths, in both
// themes. Desktop project only (the viewport is set here). The API is routed
// in the page (site-mocks.js), so no database rows are needed.
const WIDTHS = [
  { width: 320, height: 700 },
  { width: 390, height: 800 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]
const THEMES = ['dark', 'light']
const GATED = ['serious', 'critical']

// A state is a route and what to press to reach it.
const STATES = [
  { name: 'analytics', route: '/admin/analytics' },
  {
    name: 'analytics-all',
    route: '/admin/analytics',
    prepare: (page) => page.getByRole('button', { name: 'All' }).click(),
  },
]

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  await page.route('**/api/track', (route) => route.abort())
  await mockSite(page)
})

async function open(page, state, { width, height }, theme = 'light') {
  await page.setViewportSize({ width, height })
  await page.goto(state.route)
  await expect(page.locator('main h1').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  // The pages' own words, so a page that is still empty is not measured.
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
  await state.prepare?.(page)
  await page.evaluate(
    (value) => document.documentElement.setAttribute('data-theme', value),
    theme,
  )
  await page.mouse.move(1, 1)
  // The theme change fades colours (transition-colors): let it finish.
  await page.waitForTimeout(400)
}

for (const size of WIDTHS) {
  for (const state of STATES) {
    test(`no sideways scroll at ${size.width}px on ${state.name}`, async ({
      page,
    }) => {
      await open(page, state, size)
      const { overflow, wide } = await page.evaluate(() => {
        const edge = document.documentElement.clientWidth
        const wide = [...document.querySelectorAll('body *')]
          .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
          // An element inside its own scroller is clipped, not overflowing.
          .filter((el) => {
            for (let p = el.parentElement; p; p = p.parentElement) {
              const o = getComputedStyle(p).overflowX
              if (o === 'auto' || o === 'scroll' || o === 'hidden') return false
            }
            return true
          })
          .slice(0, 4)
          .map((el) => `${el.tagName}.${el.className}`.slice(0, 80))
        return { overflow: document.documentElement.scrollWidth - edge, wide }
      })
      expect(overflow, `horizontal overflow in px: ${wide.join(' | ')}`).toBe(0)
    })
  }
}

// #598: the Best day tile's detail ("Sun, Oct 18 · <referrer>") wraps inside
// its tile at the narrow widths, with nothing clipped by the tile's own
// overflow, and the phone's page links are 44px tall with the label centred.
for (const width of [320, 390]) {
  test(`the Best day detail is not clipped at ${width}px`, async ({ page }) => {
    await open(page, STATES[0], { width, height: 800 })
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll('.stat-detail')]
        .filter((el) => el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent),
    )
    expect(clipped).toEqual([])
  })
}

for (const width of [320, 390]) {
  test(`the shell's phone page links are 44px with the label centred at ${width}px`, async ({
    page,
  }) => {
    await open(page, STATES[0], { width, height: 800 })
    const links = page.locator('.admin-subnav a, .admin-subnav button')
    await expect(links.first()).toBeVisible()
    const boxes = await links.evaluateAll((list) =>
      list.map((el) => {
        const box = el.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(el)
        const text = range.getBoundingClientRect()
        return {
          height: box.height,
          gap: Math.abs(text.top - box.top - (box.bottom - text.bottom)),
        }
      }),
    )
    expect(boxes.length).toBeGreaterThan(0)
    for (const { height, gap } of boxes) {
      expect(height).toBeGreaterThanOrEqual(44)
      expect(gap).toBeLessThanOrEqual(1)
    }
  })
}

for (const size of WIDTHS.filter((s) => [390, 1280].includes(s.width))) {
  for (const state of STATES) {
    for (const theme of THEMES) {
      test(`focus rings paint on every control at ${size.width}px, ${theme}, ${state.name}`, async ({
        page,
      }) => {
        test.setTimeout(240_000)
        await open(page, state, size, theme)
        const controls = page.locator(
          'main :is(a[href], button, input:not([type=hidden]), select, textarea):not(:disabled):visible',
        )
        expect(await tabRings(page, controls)).toEqual([])
      })
    }
  }
}

// A phone tap target is 44px tall (#276). Buttons and links must reach it;
// text fields and selects are 40px (the Input look). Checkboxes are native.
for (const state of STATES) {
  test(`every button and link is 44px tall at 390px on ${state.name}`, async ({
    page,
  }) => {
    await open(page, state, WIDTHS[1])
    const short = await page.evaluate(() =>
      [...document.querySelectorAll('main :is(a[href], button):not(nav *)')]
        .filter((el) => !el.disabled && el.getBoundingClientRect().height > 0)
        .map((el) => [
          `${el.textContent.trim().slice(0, 24) || el.getAttribute('aria-label')}`,
          Math.round(el.getBoundingClientRect().height),
        ])
        .filter(([, height]) => height < 44)
        .map(([name, height]) => `${name}: ${height}px`),
    )
    expect(short).toEqual([])
  })
}

for (const state of STATES) {
  for (const theme of THEMES) {
    test(`axe finds no serious violation on ${state.name}, ${theme}`, async ({
      page,
    }) => {
      await open(page, state, WIDTHS[2], theme)
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze()
      const fresh = results.violations.filter((v) => GATED.includes(v.impact))
      expect(
        fresh.map(
          (v) =>
            `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
        ),
      ).toEqual([])
    })
  }
}

// #710: signed in, the flagged 3D shelf placeholder renders.
test('/shelf/3d renders for a signed-in admin', async ({ page }) => {
  await page.goto('/shelf/3d')
  await expect(
    page.getByRole('heading', { level: 1, name: '3D shelf' }),
  ).toBeVisible()
})

// #716: the list and drawer beside the 3D scene, driven by the keyboard, with
// axe on the page drawer open and closed. The fixture snapshot's games stand
// in for the shelf (the suite's database has none).
test('3D shelf: keyboard select, drawer, Next, Escape, axe', async ({
  page,
}) => {
  const items = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, 'fixtures/snapshot/items.json'),
      'utf8',
    ),
  )
  const games = items.filter((item) => item.type === 'game')
  expect(games.length).toBeGreaterThan(1)
  await page.route('**/snapshot/items.json', (route) =>
    route.fulfill({ json: items }),
  )
  await page.route('**/api/public/items', (route) =>
    route.fulfill({ json: items }),
  )
  await page.goto('/shelf/3d')
  const list = page.getByRole('listbox', { name: 'Games on the shelf' })
  await expect(list).toBeVisible()
  const axe = async () =>
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .exclude('canvas')
        .analyze()
    ).violations.filter((v) => GATED.includes(v.impact))
  expect(await axe()).toEqual([])

  // Skip link, then arrow to a game: the drawer opens, focus stays on the list.
  const skip = page.getByRole('link', { name: 'Skip to the list of games' })
  await skip.focus()
  await page.keyboard.press('Enter')
  await expect(list).toBeFocused()
  await page.keyboard.press('ArrowDown')
  const options = list.getByRole('option')
  const first = await options.first().getAttribute('aria-label')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  const drawer = page.locator('[aria-labelledby="shelf3d-drawer-title"]')
  await expect(drawer).toBeVisible()
  await expect(list).toBeFocused()
  const title = await drawer.getByRole('heading').textContent()
  expect(first).toContain(title)

  // Enter moves focus into the drawer.
  await page.keyboard.press('Enter')
  await expect(drawer.getByRole('heading')).toBeFocused()
  expect(await axe()).toEqual([])

  // Next moves the drawer to the next game, and the list follows.
  await drawer.getByRole('button', { name: 'Next' }).click()
  await expect(drawer.getByRole('heading')).not.toHaveText(title)
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')

  // Escape closes the drawer and focus returns to the list.
  await drawer.getByRole('button', { name: 'Next' }).focus()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(list).toBeFocused()
  expect(await axe()).toEqual([])
})

// #718: searching dims the other cases and the list keeps only the matches;
// clearing the search brings every game back.
test('3D shelf: search narrows the list and the count, clearing restores', async ({
  page,
}) => {
  const items = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, 'fixtures/snapshot/items.json'),
      'utf8',
    ),
  )
  const games = items.filter((item) => item.type === 'game')
  expect(games.length).toBeGreaterThan(1)
  await page.route('**/snapshot/items.json', (route) =>
    route.fulfill({ json: items }),
  )
  await page.route('**/api/public/items', (route) =>
    route.fulfill({ json: items }),
  )
  await page.goto('/shelf/3d')
  const list = page.getByRole('listbox', { name: 'Games on the shelf' })
  const options = list.getByRole('option')
  await expect(options).toHaveCount(games.length)
  const count = page.locator('.resultbar .result')
  await expect(count).toContainText(`${games.length} games`)

  const search = page.getByRole('searchbox', { name: 'Search games' })
  await search.fill(games[0].title)
  await expect(count).toContainText(`1 of ${games.length} games`)
  await expect(options).toHaveCount(1)
  await expect(options.first()).toHaveAccessibleName(new RegExp(games[0].title))

  await search.fill('')
  await expect(count).toContainText(`${games.length} games`)
  await expect(options).toHaveCount(games.length)
})

/** The contrast of an element's text on what is behind it (as admin-data.spec.js does). */
function textContrast(locator) {
  return locator.evaluate((el) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const rgba = (css) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    const layers = []
    for (let up = el; up; up = up.parentElement) {
      const [r, g, b, a] = rgba(getComputedStyle(up).backgroundColor)
      if (a > 0) layers.push([r, g, b, a])
      if (a === 1) break
    }
    let back = [255, 255, 255]
    for (const [r, g, b, a] of layers.reverse())
      back = [
        r * a + back[0] * (1 - a),
        g * a + back[1] * (1 - a),
        b * a + back[2] * (1 - a),
      ]
    const [fr, fg, fb, fa] = rgba(getComputedStyle(el).color)
    const fore = [
      fr * fa + back[0] * (1 - fa),
      fg * fa + back[1] * (1 - fa),
      fb * fa + back[2] * (1 - fa),
    ]
    const lum = ([r, g, b]) =>
      [r, g, b]
        .map((c) => c / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
    const [hi, lo] = [lum(fore), lum(back)].sort((a, b) => b - a)
    return (hi + 0.05) / (lo + 0.05)
  })
}

// The want list's read, mocked (the suite's database has no What's next body).
const NEXT_BODY = {
  tonight: { up_next: null, picks: [] },
  wanted: [],
  buy_now: [
    {
      item_id: null,
      title: 'Fixture Quest',
      platform: 'Fixture Console',
      cover_url: null,
      release_date: '2020-01-01',
      igdb_url: null,
    },
  ],
  preorders: [
    {
      item_id: null,
      title: 'Fixture Sequel',
      platform: 'Fixture Console',
      cover_url: null,
      release_date: '2099-12-10',
      release_precision: 'day',
      igdb_url: null,
    },
  ],
  later: [],
  not_on_cartridge: [],
}

/**
 * Click down the stage until `done()` is true: the canvas draws a frame at a
 * time on software GL and the fixture has few cases, so a click on a spot may
 * hit empty shelf. Clicks the left two thirds (the sheet takes the right).
 */
async function clickUntil(page, stage, done, { ys, xs }) {
  // The shelf header sits above the stage (#794): centre it, so a click low
  // on the stage is inside an 800 px viewport.
  await stage.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const box = await stage.boundingBox()
  await expect(async () => {
    for (const y of ys) {
      for (const x of xs) {
        await page.mouse.move(box.x + box.width * x, box.y + box.height * y)
        await page.mouse.click(box.x + box.width * x, box.y + box.height * y)
        if (await done()) return
      }
    }
    throw new Error('no click reached what it should')
  }).toPass({ timeout: 40_000 })
}

// #757: the desktop zoom rail. `?quality=low` builds the canvas on software GL
// (CI would otherwise show the poster). The fixture has no N64 games, so the
// test adds some (one is Body Harvest, which the cartridge rule falls back to
// when no N64 game has a play date). CI's software GL is slow: this drives the
// rail and Escape only, and leaves the canvas's own clicks to the unit tests.
test.describe('3D shelf zoom rail on a desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } })
  const cover =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const n64 = Array.from({ length: 7 }, (_, i) => ({
    type: 'game',
    id: `22222222-bbbb-4bbb-8bbb-00000000000${i}`,
    slug: i === 3 ? 'body-harvest' : `n64-fixture-${i}`,
    title: i === 3 ? 'Body Harvest' : `N64 Fixture ${i}`,
    platform: 'Nintendo 64',
    platforms: ['Nintendo 64'],
    status: 'backlog',
    favorite: false,
    wanted: false,
    year: 1998,
    genres: [],
    cover_url: cover,
    tags: [],
  }))
  async function load(page, query, more = [], edit = (item) => item) {
    const fixture = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, 'fixtures/snapshot/items.json'),
        'utf8',
      ),
    )
    const items = [...fixture, ...n64, ...more].map(edit)
    await page.route('**/snapshot/items.json', (route) =>
      route.fulfill({ json: items }),
    )
    await page.route('**/api/public/items', (route) =>
      route.fulfill({ json: items }),
    )
    await page.goto(`/shelf/3d?quality=low${query}`)
    return page.getByRole('navigation', {
      name: 'Zoom to a place in the room',
    })
  }

  // #855: with nothing played the TV offers the Daily, and the N64 zoom
  // filters the shelf to its games. The fixture's Playing games are put back.
  test('3D shelf zoom: the idle TV offers the Daily, the N64 shows its games', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const rail = await load(page, '', [], (item) =>
      item.status === 'active' ? { ...item, status: 'backlog' } : item,
    )
    await expect(rail).toBeVisible({ timeout: 30_000 })
    const tv = rail.getByRole('button', { name: /^TV/ })
    await expect(tv).toContainText('Nothing on; today’s Daily')
    await tv.click()
    await expect(page).toHaveURL(/[?&]at=tv\b/)
    await expect(
      page.getByRole('link', { name: 'Open today’s Daily' }),
    ).toHaveAttribute('href', '/daily')

    await rail.getByRole('button', { name: /^Console/ }).click()
    await expect(page).toHaveURL(/[?&]at=n64\b/)
    await expect(
      page.getByRole('link', { name: 'Open today’s Daily' }),
    ).toHaveCount(0)
    const toggle = page.getByRole('button', { name: 'Show N64 games' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    const count = page.locator('.resultbar .result strong')
    await expect(count).not.toContainText(' of ')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(/[?&]platform=Nintendo(\+|%20)64\b/)
    await expect(count).toHaveText(/^7 of \d+ games$/)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(page).not.toHaveURL(/[?&]platform=/)
    await expect(count).not.toContainText(' of ')
  })

  test('3D shelf zoom: rail to N64, the cartridge game, Escape, and at= in the URL', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const rail = await load(page, '')
    await expect(page.locator('#shelf3d-stage canvas')).toBeVisible({
      timeout: 30_000,
    })
    const current = rail.locator('[aria-current]')
    await expect(current).toHaveText(/Whole room/)
    // The rail's sections come from the data: the fixture's one platform, and
    // the N64 run of seven.
    await expect(
      rail.getByRole('button', { name: 'Nintendo 64, 7 games' }),
    ).toBeVisible()
    await expect(
      rail.getByRole('button', { name: 'Fixture Console, 31 games' }),
    ).toBeVisible()

    await rail.getByRole('button', { name: /^Console/ }).click()
    await expect(current).toHaveCount(1)
    await expect(current).toHaveText(/Console/)
    await expect(rail).toContainText('In the console: Body Harvest')
    await expect(page).toHaveURL(/[?&]at=n64\b/)
    await expect(
      page.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()

    // Escape (focus is on the rail's button, not a text field) steps back.
    await page.keyboard.press('Escape')
    await expect(current).toHaveText(/Whole room/)
    await expect(page).not.toHaveURL(/[?&]at=/)

    // A section, then Back to the room, which leaves focus on the rail.
    await rail.getByRole('button', { name: 'Nintendo 64, 7 games' }).click()
    await expect(page).toHaveURL(/[?&]at=platform-nintendo-64/)
    await page.getByRole('button', { name: 'Back to the room' }).click()
    await expect(current).toHaveText(/Whole room/)
    await expect(rail.getByRole('button', { name: 'Whole room' })).toBeFocused()

    // The rail's small text reads at 4.5:1 in both themes, on the page and on
    // the current entry.
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (value) => document.documentElement.setAttribute('data-theme', value),
        theme,
      )
      await page.waitForTimeout(400)
      for (const name of ['Whole room', 'Console']) {
        await rail.getByRole('button', { name: new RegExp(`^${name}`) }).click()
        const note = rail.locator('[aria-current] span').last()
        expect(
          await textContrast(note),
          `${theme} current ${name}`,
        ).toBeGreaterThan(4.5)
      }
      const quiet = rail.getByText('In the console: Body Harvest')
      await rail.getByRole('button', { name: 'Whole room' }).click()
      expect(await textContrast(quiet), `${theme} note`).toBeGreaterThan(4.5)
      expect(
        await textContrast(rail.getByText('Games', { exact: true })),
        `${theme} heading`,
      ).toBeGreaterThan(4.5)
      expect(
        await textContrast(rail.getByText('7', { exact: true })),
        `${theme} count`,
      ).toBeGreaterThan(4.5)
    }

    // No sideways scroll with the rail, at both laptop widths.
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      const scroll = await page.evaluate(() => {
        const el = document.documentElement
        return el.scrollWidth - el.clientWidth
      })
      expect(scroll, `sideways scroll at ${width}px`).toBeLessThanOrEqual(0)
    }
  })

  // #854: the Lamp toggle is a real button, reached by keyboard, and the choice
  // survives a reload (`shelf.public.room.lamp`). Run with and without reduced
  // motion (the fade snaps under it); the preference is the whole assertion, so
  // CI's software GL needs no frame to be read.
  for (const reducedMotion of ['no-preference', 'reduce']) {
    test(`3D shelf lamp toggle: Tab and Enter flip it and a reload keeps it (${reducedMotion})`, async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await page.emulateMedia({ reducedMotion })
      await load(page, '')
      const lamp = page.getByRole('button', { name: 'Lamp', exact: true })
      await expect(lamp).toBeVisible({ timeout: 30_000 })
      const before = await lamp.getAttribute('aria-pressed')
      // A fresh load is the dark theme, whose lamp starts on.
      expect(before).toBe('true')
      const after = before === 'true' ? 'false' : 'true'

      // Tab until the Lamp button has focus (bounded, so a missing stop fails).
      await page.locator('body').click({ position: { x: 1, y: 1 } })
      for (let i = 0; i < 60; i++) {
        if (await lamp.evaluate((el) => el === document.activeElement)) break
        await page.keyboard.press('Tab')
      }
      await expect(lamp).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(lamp).toHaveAttribute('aria-pressed', after)

      await page.reload()
      const again = page.getByRole('button', { name: 'Lamp', exact: true })
      await expect(again).toBeVisible({ timeout: 30_000 })
      await expect(again).toHaveAttribute('aria-pressed', after)
    })
  }

  // #854: zoomed on a desktop, the Back bar holds the Lamp button, so it is
  // neither covered nor missing, and it still switches.
  test('3D shelf lamp toggle: visible and clickable when zoomed (at=n64)', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await load(page, '&at=n64')
    const lamp = page.getByRole('button', { name: 'Lamp', exact: true })
    await expect(lamp).toHaveCount(1, { timeout: 30_000 })
    await expect(lamp).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()
    const before = await lamp.getAttribute('aria-pressed')
    await lamp.click()
    await expect(lamp).toHaveAttribute(
      'aria-pressed',
      before === 'true' ? 'false' : 'true',
    )
  })

  test('3D shelf zoom: no rail below lg, and the stage keeps its width', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 900, height: 800 })
    const rail = await load(page, '&at=n64')
    // The 3D page loads slowly on CI (software GL): wait for the stage first.
    await expect(page.locator('#shelf3d-stage')).toBeVisible({
      timeout: 30_000,
    })
    await expect(rail).toHaveCount(0)
    await expect(page).toHaveURL(/[?&]at=n64\b/)
  })

  // #774: at 900 px with a fine pointer the rail is gone, so the stage's
  // buttons (Browse the shelf, Want list) are the way to the room's places.
  test('3D shelf zoom: at 900 px the stage controls open the Want list', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 900, height: 800 })
    await page.route('**/api/public/next*', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    await page.route('**/snapshot/next.json', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    const rail = await load(page, '')
    const stage = page.locator('#shelf3d-stage')
    await expect(stage).toBeVisible({ timeout: 30_000 })
    await expect(rail).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: 'Browse the shelf' }),
    ).toBeVisible({ timeout: 20_000 })
    const wantButton = page.getByRole('button', { name: 'Want list' })
    await expect(wantButton).toBeVisible({ timeout: 20_000 })
    await wantButton.click()
    const list = page.getByRole('region', { name: /^Want list/ })
    await expect(list).toBeVisible()
    await list.getByRole('button', { name: 'Close' }).click()
    await expect(list).toHaveCount(0)
    await page.getByRole('button', { name: 'Browse the shelf' }).click()
    await expect(
      page.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()
  })

  // A mouse at 900 px has the stage controls but no touch: it must be able to
  // move along the whole shelf (drag to pan, and Previous / Next on the bar).
  test('3D shelf zoom: at 900 px a mouse moves along the shelf', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 900, height: 800 })
    const rail = await load(page, '')
    const stage = page.locator('#shelf3d-stage')
    await expect(stage).toBeVisible({ timeout: 30_000 })
    await expect(rail).toHaveCount(0)
    await page
      .getByRole('button', { name: 'Browse the shelf' })
      .click({ timeout: 30_000 })
    await expect(
      page.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()
    await stage.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const box = await stage.boundingBox()
    const bar = page.getByRole('region', { name: 'Case you picked' })
    // Sweep the mouse over the shelf until a case is pulled out.
    const pullOne = async () => {
      for (let i = 0; i < 80 && !(await bar.isVisible()); i++) {
        const y = box.y + box.height * (0.3 + 0.4 * ((i % 8) / 8))
        await page.mouse.move(box.x + box.width * (0.2 + 0.03 * (i % 24)), y, {
          steps: 4,
        })
        await page.waitForTimeout(120)
      }
      await expect(bar).toBeVisible({ timeout: 10_000 })
      return (await bar.textContent()) ?? ''
    }
    const first = await pullOne()
    // Next moves along the shelf to another case, reachable with the mouse.
    await bar.getByRole('button', { name: 'Next case' }).click()
    await expect(bar).not.toHaveText(first, { timeout: 30_000 })
    const second = (await bar.textContent()) ?? ''
    // A drag pans the shelf; the stage stays in the shelf view and a drag is no pick.
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5, {
      steps: 12,
    })
    await page.mouse.up()
    await expect(
      page.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Show', exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    })
    expect(second).not.toBe(first)
  })

  test('3D shelf zoom: ?at=n64 opens on the console', async ({ page }) => {
    test.setTimeout(90_000)
    const rail = await load(page, '&at=n64')
    // The 3D page loads slowly on CI (software GL): wait for the rail first.
    await expect(rail).toBeVisible({ timeout: 30_000 })
    await expect(rail.locator('[aria-current]')).toHaveText(/Console/)
    await expect(rail).toContainText('In the console: Body Harvest')
    await expect(
      page.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()
  })

  // #778: without the rail (a phone), the room's text is a block under the stage.
  test('3D shelf: on a phone the In the room block shows the figures line', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const stats = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, 'fixtures/snapshot/stats.json'),
        'utf8',
      ),
    )
    await page.route('**/snapshot/stats.json', (route) =>
      route.fulfill({ json: stats }),
    )
    await page.route('**/api/public/stats*', (route) =>
      route.fulfill({ json: stats }),
    )
    const rail = await load(page, '')
    await expect(page.locator('#shelf3d-stage')).toBeVisible({
      timeout: 30_000,
    })
    await expect(rail).toHaveCount(0)
    const line = `${stats.owned} owned, ${stats.finished_owned ?? stats.by_status.finished} of them finished, ${stats.finished_this_year} this year`
    const facts = page.getByRole('region', { name: 'In the room' })
    await expect(facts).toContainText(line, { timeout: 15_000 })
  })

  // #759: the tally board is a place in the room, the strip sits under the
  // stage, and a search that matches nothing says so on the stage.
  test('3D shelf tally board, strip and empty state', async ({ page }) => {
    test.setTimeout(90_000)
    const stats = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, 'fixtures/snapshot/stats.json'),
        'utf8',
      ),
    )
    // The cards page's own two reads of the figures: the snapshot, then the API.
    await page.route('**/snapshot/stats.json', (route) =>
      route.fulfill({ json: stats }),
    )
    await page.route('**/api/public/stats*', (route) =>
      route.fulfill({ json: stats }),
    )
    const rail = await load(page, '')
    const line = `${stats.owned} owned, ${stats.finished_owned ?? stats.by_status.finished} of them finished, ${stats.finished_this_year} this year`
    const board = rail.getByRole('button', { name: /^Tally board/ })
    // The 3D page loads slowly on CI (software GL): wait for the rail, then
    // for the figures, which arrive after the room's own chunk.
    await expect(rail).toBeVisible({ timeout: 30_000 })
    await expect(board).toContainText(line, { timeout: 15_000 })
    await board.click()
    await expect(board).toHaveAttribute('aria-current', 'true')
    await expect(
      page.getByRole('link', { name: 'Open the overview' }),
    ).toHaveAttribute('href', '/shelf/games#overview')
    await page.getByRole('button', { name: 'Back to the room' }).click()

    const strip = page.locator('[data-room-strip]')
    await expect(strip.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      '/shelf/games#overview',
    )
    await expect(
      strip.getByRole('link', { name: /^(What’s next|Tonight’s pick:)/ }),
    ).toHaveAttribute('href', '/shelf/next')
    await expect(strip).toContainText('Behind the shelf:')

    const stage = page.locator('#shelf3d-stage')
    await page
      .getByRole('searchbox', { name: 'Search games' })
      .fill('zzzz no such game')
    await expect(stage).toContainText('No games match')
    await stage.getByRole('button', { name: 'Clear filters' }).click()
    await expect(stage).not.toContainText('No games match')
    await expect(
      page.getByRole('searchbox', { name: 'Search games' }),
    ).toHaveValue('')
  })

  // Dim finished stays on the 3D toolbar, and dims finished cases on the bookcase.
  test('3D shelf: Dim finished is on the 3D toolbar', async ({ page }) => {
    test.setTimeout(90_000)
    const rail = await load(page, '')
    await rail.getByRole('button', { name: 'Nintendo 64, 7 games' }).click()
    const dim = page.getByRole('button', { name: 'Dim finished' })
    await expect(dim).toHaveAttribute('aria-pressed', 'false')
    await dim.click()
    await expect(dim).toHaveAttribute('aria-pressed', 'true')
  })
  // #765: a case in a section opens the sheet; Next moves it; Escape steps back
  // one layer at a time (the sheet, then the view). The click is on the
  // canvas, at screen positions down the section (the cases' own positions are
  // not exposed to the page).
  test('3D shelf bookcase: a click on a case opens the sheet, Next, Escape layers', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const rail = await load(page, '')
    await rail.getByRole('button', { name: 'Nintendo 64, 7 games' }).click()
    await expect(page).toHaveURL(/[?&]at=platform-nintendo-64/)
    const stage = page.locator('#shelf3d-stage')
    const sheet = page.locator('[aria-labelledby="shelf3d-drawer-title"]')
    await clickUntil(page, stage, () => sheet.isVisible(), {
      ys: [0.35, 0.45, 0.55, 0.65, 0.3, 0.5, 0.6],
      xs: [0.3, 0.4, 0.2, 0.5],
    })
    await expect(sheet).toBeVisible()
    // The region is labelled by the game's title.
    const title = (await sheet.getByRole('heading').textContent()).trim()
    await expect(page.getByRole('region', { name: title })).toBeVisible()
    await expect(
      sheet.getByRole('link', { name: 'Open the game page' }),
    ).toBeVisible()

    await sheet.getByRole('button', { name: 'Next' }).click()
    await expect(sheet.getByRole('heading')).not.toHaveText(title)

    // Escape closes the sheet first, and the view stays.
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(page).toHaveURL(/[?&]at=platform-/)
    // A second Escape zooms out.
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/[?&]at=/)
    await expect(rail.locator('[aria-current]')).toHaveText(/Whole room/)
  })

  // #765: in the whole room a click on the bookcase goes to that section, not
  // to a game. Canvas clicks at positions over the bookcase (the room's left
  // half); a click that hits another prop is stepped back with Escape.
  test('3D shelf bookcase: a click on the bookcase in the whole room goes to its section', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const rail = await load(page, '')
    await expect(page.locator('#shelf3d-stage canvas')).toBeVisible({
      timeout: 30_000,
    })
    const stage = page.locator('#shelf3d-stage')
    const sheet = page.locator('[aria-labelledby="shelf3d-drawer-title"]')
    await clickUntil(page, stage, () => /[?&]at=platform-/.test(page.url()), {
      ys: [0.27, 0.32, 0.37, 0.42, 0.47],
      xs: [0.55, 0.6, 0.65, 0.7, 0.75],
    })
    await expect(page).toHaveURL(/[?&]at=platform-/)
    await expect(sheet).toHaveCount(0)
    await expect(rail.locator('[aria-current]')).not.toHaveText(/Whole room/)
  })

  // #765: the want box. `?at=want` opens the panel; the rail's entry does too.
  test('3D shelf want list: ?at=want and the rail entry open the Want list', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.route('**/api/public/next*', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    await page.route('**/snapshot/next.json', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    const rail = await load(page, '&at=want')
    await expect(rail).toBeVisible({ timeout: 30_000 })
    const panel = page.getByRole('region', { name: /^Want list/ })
    await expect(panel).toBeVisible()
    // The panel opens before What's next's body has drawn: on CI's software GL
    // the canvas starves the main thread, so the first check on the data gets
    // the same budget as the other waits after load (#800).
    await expect(panel.getByRole('heading', { name: /^Out now/ })).toBeVisible({
      timeout: 20_000,
    })
    await expect(panel.getByText('Fixture Quest')).toBeVisible()
    await expect(page).toHaveURL(/[?&]at=want\b/)

    // Escape closes the panel and the view.
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(page).not.toHaveURL(/[?&]at=/)

    // The rail's entry opens it again.
    await rail.getByRole('button', { name: /^Want list/ }).click()
    await expect(panel).toBeVisible()
    await expect(page).toHaveURL(/[?&]at=want\b/)
  })

  // The box itself: a click on it in the whole room goes there and opens the
  // list, like the rail's entry. Canvas clicks over the box's corner of the
  // room (the lower right); a click that hits another prop is stepped back.
  test('3D shelf want list: a click on the want box in the whole room opens the Want list', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.route('**/api/public/next*', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    await page.route('**/snapshot/next.json', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    const rail = await load(page, '')
    await expect(page.locator('#shelf3d-stage canvas')).toBeVisible({
      timeout: 30_000,
    })
    const stage = page.locator('#shelf3d-stage')
    const panel = page.getByRole('region', { name: /^Want list/ })
    await clickUntil(page, stage, () => panel.isVisible(), {
      ys: [0.86, 0.82, 0.9, 0.78, 0.94],
      xs: [0.72, 0.66, 0.78, 0.69, 0.75, 0.82],
    })
    await expect(panel).toBeVisible()
    await expect(page).toHaveURL(/[?&]at=want\b/)
    await expect(rail.locator('[aria-current]')).toHaveText(/^Want list/)
    await expect(panel.getByText('Fixture Quest')).toBeVisible({
      timeout: 20_000,
    })
  })
})

// #745: the phone's stages and touch. `?quality=low` builds the canvas on
// software GL (CI would otherwise show the poster); the tap flow is browse,
// pull, show, with a touch swipe over the canvas still scrolling the page.
test.describe('3D shelf on a phone', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  // A smooth scroll (the Want list opening, a scrollIntoView) is still moving
  // the page for a while: wait until scrollY holds across 3 animation frames.
  const waitScrollSettled = (page) =>
    page.evaluate(
      () =>
        new Promise((done) => {
          let last = window.scrollY
          let still = 0
          const tick = () => {
            const y = window.scrollY
            still = y === last ? still + 1 : 0
            last = y
            if (still >= 3) done()
            else requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }),
    )
  test('3D shelf phone: browse, tap a case, Show, and a swipe scrolls the page', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const items = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, 'fixtures/snapshot/items.json'),
        'utf8',
      ),
    )
    await page.route('**/snapshot/items.json', (route) =>
      route.fulfill({ json: items }),
    )
    await page.route('**/api/public/items', (route) =>
      route.fulfill({ json: items }),
    )
    await page.goto('/shelf/3d?quality=low')
    const stage = page.locator('#shelf3d-stage')
    await expect(stage.locator('canvas')).toBeVisible({ timeout: 30_000 })
    await stage.scrollIntoViewIfNeeded()
    await waitScrollSettled(page)

    await page.getByRole('button', { name: 'Browse the shelf' }).tap()
    await expect(
      page.getByRole('button', { name: 'Back to the room' }),
    ).toBeVisible()
    // The move is drawn a frame at a time (slow on software GL) and the fixture
    // has few games: tap down the middle of the shelf until a case answers.
    const bar = page.getByRole('region', { name: 'Case you picked' })
    await expect(async () => {
      await stage.scrollIntoViewIfNeeded()
      await waitScrollSettled(page)
      const box = await stage.boundingBox()
      for (const y of [0.3, 0.42, 0.55, 0.68]) {
        await page.touchscreen.tap(
          box.x + box.width * 0.5,
          box.y + box.height * y,
        )
        try {
          await expect(bar).toBeVisible({ timeout: 1500 })
          return
        } catch {
          // This spot was empty shelf: try the next.
        }
      }
      throw new Error('no case answered a tap')
    }).toPass({ timeout: 25_000 })
    await expect(bar).toContainText(/No\. \d{3}/)
    await page.getByRole('button', { name: 'Show', exact: true }).tap()
    const shown = page.locator('[aria-labelledby="shelf3d-drawer-title"]')
    await expect(shown).toBeVisible()
    // The sheet is a fixed bottom sheet over the page: close it, so the swipe
    // below lands on the canvas and not on the sheet.
    await shown.getByRole('button', { name: 'Close' }).tap()
    await expect(shown).toHaveCount(0)

    // The canvas leaves vertical swipes and pinch to the browser.
    expect(
      await stage
        .locator('canvas')
        .evaluate((el) => getComputedStyle(el).touchAction),
    ).toBe('pan-y pinch-zoom')
    // A real touch swipe that starts over the canvas scrolls the page. Start
    // from the top so the page has room to scroll, and aim at the part of the
    // canvas that is on screen.
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    const room = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    )
    expect(room, 'the page must be able to scroll').toBeGreaterThan(150)
    const top = await stage.locator('canvas').boundingBox()
    const viewH = page.viewportSize().height
    const visTop = Math.max(top.y, 0)
    const visBottom = Math.min(top.y + top.height, viewH)
    expect(visBottom - visTop, 'canvas on screen').toBeGreaterThan(100)
    const cdp = await page.context().newCDPSession(page)
    const swipe = (y) =>
      cdp.send('Input.synthesizeScrollGesture', {
        x: Math.round(top.x + top.width / 2),
        y: Math.round(y),
        yDistance: -300,
        gestureSourceType: 'touch',
      })
    // Control: the same swipe on plain page content, off the canvas. CI's
    // headless Chromium on Linux scrolls nothing from a synthesized touch
    // gesture (the control reads 0 there; PR #754), so where the control
    // cannot scroll, the touch-action check above is the guarantee and the
    // canvas swipe is skipped with a note.
    const offCanvas =
      visTop > 120 ? visTop / 2 : visBottom + (viewH - visBottom) / 2
    await swipe(offCanvas)
    const canSynthesize = await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 5_000 })
      .toBeGreaterThan(100)
      .then(
        () => true,
        () => false,
      )
    if (!canSynthesize) {
      test.info().annotations.push({
        type: 'skipped-check',
        description:
          'this browser does not scroll from a synthesized touch swipe; canvas swipe not checked',
      })
      return
    }
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    await swipe((visTop + visBottom) / 2)
    await expect
      .poll(() => page.evaluate(() => window.scrollY), {
        message: `swipe over the canvas scrolls the page (room ${room}px)`,
        timeout: 15_000,
      })
      .toBeGreaterThan(100)
  })
  // #765: on a phone Show opens the sheet as a bottom sheet (a labelled region,
  // at most 64% of the screen), and the Want list button opens the list.
  test('3D shelf phone: Show opens a bottom sheet, and the Want list button opens the list', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const items = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, 'fixtures/snapshot/items.json'),
        'utf8',
      ),
    )
    await page.route('**/snapshot/items.json', (route) =>
      route.fulfill({ json: items }),
    )
    await page.route('**/api/public/items', (route) =>
      route.fulfill({ json: items }),
    )
    await page.route('**/api/public/next*', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    await page.route('**/snapshot/next.json', (route) =>
      route.fulfill({ json: NEXT_BODY }),
    )
    await page.goto('/shelf/3d?quality=low')
    const stage = page.locator('#shelf3d-stage')
    await expect(stage.locator('canvas')).toBeVisible({ timeout: 30_000 })
    await stage.scrollIntoViewIfNeeded()

    // The Want list button, over the box in the room view.
    const wantButton = page.getByRole('button', { name: 'Want list' })
    await expect(wantButton).toBeVisible({ timeout: 20_000 })
    await wantButton.tap()
    const list = page.getByRole('region', { name: /^Want list/ })
    await expect(list).toBeVisible()
    await expect(list.getByRole('heading', { name: /^Out now/ })).toBeVisible()
    const view = page.viewportSize().height
    expect((await list.boundingBox()).height).toBeLessThanOrEqual(
      view * 0.64 + 2,
    )
    await list.getByRole('button', { name: 'Close' }).tap()
    await expect(list).toHaveCount(0)
    await waitScrollSettled(page)

    // Browse, tap a case, Show: the sheet is a bottom sheet.
    await page.getByRole('button', { name: 'Browse the shelf' }).tap()
    const bar = page.getByRole('region', { name: 'Case you picked' })
    await expect(async () => {
      await stage.scrollIntoViewIfNeeded()
      await waitScrollSettled(page)
      const box = await stage.boundingBox()
      for (const y of [0.3, 0.42, 0.55, 0.68]) {
        await page.touchscreen.tap(
          box.x + box.width * 0.5,
          box.y + box.height * y,
        )
        try {
          await expect(bar).toBeVisible({ timeout: 1500 })
          return
        } catch {
          // Empty shelf: try the next spot.
        }
      }
      throw new Error('no case answered a tap')
    }).toPass({ timeout: 25_000 })
    await page.getByRole('button', { name: 'Show', exact: true }).tap()
    const sheet = page.locator('[aria-labelledby="shelf3d-drawer-title"]')
    await expect(sheet).toBeVisible()
    const sheetBox = await sheet.boundingBox()
    expect(sheetBox.height).toBeLessThanOrEqual(view * 0.64 + 2)
    expect(sheetBox.y + sheetBox.height).toBeGreaterThan(view - 40)
    await expect(
      sheet.getByRole('link', { name: 'Open the game page' }),
    ).toBeVisible()
  })
})

// Review shots: set E2E_SHOT_DIR to save each state at the four widths in
// both themes.
test('site review shots', async ({ page }) => {
  test.skip(!process.env.E2E_SHOT_DIR, 'set E2E_SHOT_DIR to save the shots')
  test.setTimeout(900_000)
  for (const theme of THEMES) {
    for (const size of WIDTHS) {
      for (const state of STATES) {
        await open(page, state, size, theme)
        await page.screenshot({
          path: `${process.env.E2E_SHOT_DIR}/${state.name}-${size.width}-${theme}.png`,
          fullPage: true,
        })
      }
    }
  }
})
