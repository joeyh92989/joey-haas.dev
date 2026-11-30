import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@playwright/test'
import { unringed } from './focus-ring.js'
import { mockCloset } from './closet-mocks.js'

// The Closet area (#535, slice 2): every route with filled data, at the four
// review widths, in both themes. Desktop project only (viewport is set here).
const WIDTHS = [
  { width: 320, height: 700 },
  { width: 390, height: 800 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]
const ROUTES = [
  '/admin/closet/today',
  '/admin/closet',
  '/admin/closet/week',
  '/admin/closet/review',
  '/admin/closet/profile',
  '/admin/closet/add',
  '/admin/closet/a',
]
const THEMES = ['dark', 'light']
const GATED = ['serious', 'critical']

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  await page.route('**/api/track', (route) => route.abort())
  await mockCloset(page)
})

async function open(page, route, { width, height }, theme = 'light') {
  await page.setViewportSize({ width, height })
  await page.goto(route)
  await expect(page.locator('main h1').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.evaluate(
    (value) => document.documentElement.setAttribute('data-theme', value),
    theme,
  )
  await page.mouse.move(1, 1)
  // The theme change fades colours (transition-colors): let it finish.
  await page.waitForTimeout(400)
}

for (const size of WIDTHS) {
  for (const route of ROUTES) {
    test(`no sideways scroll at ${size.width}px on ${route}`, async ({
      page,
    }) => {
      await open(page, route, size)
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

// The list view of the Closet is a table: it scrolls inside its own wrapper.
for (const size of WIDTHS) {
  test(`list view fits at ${size.width}px`, async ({ page }) => {
    await open(page, '/admin/closet', size)
    await page.getByRole('button', { name: 'List', exact: true }).click()
    await expect(page.locator('table')).toBeVisible()
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
  })
}

for (const size of WIDTHS.filter((s) => [390, 1280].includes(s.width))) {
  for (const route of ROUTES) {
    for (const theme of THEMES) {
      test(`focus rings paint on every control at ${size.width}px, ${theme}, ${route}`, async ({
        page,
      }) => {
        test.setTimeout(180_000)
        await open(page, route, size, theme)
        const controls = page.locator(
          'main :is(a[href], button, input:not([type=hidden]), select, textarea):not(:disabled):visible',
        )
        expect(await unringed(page, controls)).toEqual([])
      })
    }
  }
}

// Sheets and revealed controls, opened first, then every control in them is
// ringed. A sheet is the only thing on screen that takes focus, so it is the
// scope; the revealed rows are in the page.
const never = async (page) => {
  await page
    .getByRole('button', { name: 'Never for Office, navy oxford' })
    .click()
  await expect(page.locator('[data-answer-status]')).toContainText('Swapped')
}
const STATES = [
  {
    name: 'Match sheet',
    route: '/admin/closet/today',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('button', { name: /^Match this/ }).click()
      const sheet = page.getByRole('dialog')
      await sheet
        .getByRole('button', { name: /closet/i })
        .first()
        .click()
      await expect(sheet.locator('.today-pick').first()).toBeVisible()
    },
  },
  {
    name: 'Swap sheet',
    route: '/admin/closet/today',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('button', { name: /^Swap/ }).first().click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.locator('.swap-choice').first()).toBeVisible()
    },
  },
  {
    name: 'Not this reasons',
    route: '/admin/closet/today',
    scope: 'main',
    prep: async (page) => {
      await page.getByRole('button', { name: /^Not this/ }).click()
    },
  },
  {
    name: 'Never rule armed',
    route: '/admin/closet/today',
    scope: 'main',
    prep: async (page) => {
      await never(page)
      await page.getByRole('button', { name: 'Never rules' }).click()
      await page
        .getByRole('button', { name: /^Remove the rule, navy oxford/ })
        .click()
      await expect(
        page.getByRole('button', { name: 'Keep navy oxford' }),
      ).toBeVisible()
    },
  },
  {
    name: 'Funnel open',
    route: '/admin/closet/today',
    scope: 'main',
    prep: async (page) => {
      await page
        .getByRole('button', { name: /How the pieces were picked/ })
        .click()
      await expect(page.locator('.funnel-panel table')).toBeVisible()
    },
  },
  {
    name: 'Sell sheet',
    route: '/admin/closet/review',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('button', { name: /^Sell/ }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
    },
  },
  {
    name: 'Pack month',
    route: '/admin/closet/review',
    scope: 'main',
    prep: async (page) => {
      await page.getByRole('button', { name: /^Pack away/ }).click()
      await expect(page.locator('.pack-month')).toBeVisible()
    },
  },
  {
    name: 'Delete confirm',
    route: '/admin/closet/a',
    scope: 'main',
    prep: async (page) => {
      await page.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Keep it' })).toBeVisible()
    },
  },
]

for (const size of WIDTHS.filter((s) => [390, 1280].includes(s.width))) {
  for (const state of STATES) {
    for (const theme of THEMES) {
      test(`focus rings paint in ${state.name} at ${size.width}px, ${theme}`, async ({
        page,
      }) => {
        test.setTimeout(180_000)
        await open(page, state.route, size, theme)
        await state.prep(page)
        await page.mouse.move(1, 1)
        const controls = page.locator(
          `${state.scope} :is(a[href], button, input:not([type=hidden]), select, textarea):not(:disabled):visible`,
        )
        expect(await controls.count()).toBeGreaterThan(0)
        expect(await unringed(page, controls)).toEqual([])
      })
    }
  }
}

// #276: on a phone a control is 44px tall. The classes that say so are on
// every chip and small button, and the intake row's buttons; here the height
// is measured, so a rule that loses to another is caught.
for (const route of ROUTES) {
  test(`phone tap targets are 44px on ${route}`, async ({ page }) => {
    await open(page, route, WIDTHS[1])
    const short = await page.evaluate(() => {
      const small = [
        ...document.querySelectorAll(
          'main button.h-8, main a.h-8, main label.h-8',
        ),
      ]
      const chips = [
        ...document.querySelectorAll(
          'main button[aria-pressed]:not(.h-6), main button[data-answer], main button[data-undo], main label:has(input[type=radio]), main .intake-waiting button',
        ),
      ]
      return [...new Set([...small, ...chips])]
        .filter((el) => el.getBoundingClientRect().height > 0)
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map(
          (el) =>
            `${el.tagName}.${String(el.className).slice(0, 30)} "${el.textContent.trim().slice(0, 16)}" ${Math.round(el.getBoundingClientRect().height)}px`,
        )
    })
    expect(short).toEqual([])
  })
}

// The ring's room in a narrow chip row (the first chip's left ring) must not
// move rows that reset their padding: a public row's start margin is 0.
// Pick for me's row and the tag picker's carry their reset as utilities on the
// element itself (`PICK_CHIP_ROW` and `TAG_PICKER`, pinned in
// closetStyle.test.js), so they are not in this wrapper-and-bare-row check.
test('public chip rows keep their start margin at 390px', async ({ page }) => {
  await open(page, '/admin/closet', WIDTHS[1])
  const margins = await page.evaluate(() => {
    const out = {}
    for (const parent of ['ctl-row']) {
      const wrap = document.createElement('div')
      wrap.className = parent
      const row = document.createElement('div')
      row.className = 'chip-row'
      wrap.append(row)
      document.body.append(wrap)
      out[parent] = getComputedStyle(row).marginInlineStart
      wrap.remove()
    }
    return out
  })
  expect(margins).toEqual({ 'ctl-row': '0px' })
})

for (const route of ROUTES) {
  for (const theme of THEMES) {
    test(`axe finds no serious violation on ${route}, ${theme}`, async ({
      page,
    }) => {
      await open(page, route, WIDTHS[2], theme)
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

// The Today feedback flow (#552, #553): answer, Undo, a never rule, its
// removal and the funnel, at the phone and desktop widths.
for (const size of [WIDTHS[1], WIDTHS[2]]) {
  test(`Today answers, rules and funnel at ${size.width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/today', size)
    const status = page.locator('[data-answer-status]')

    // Not today: a new top leads, the line says what changed; Undo undoes it.
    await expect(page.getByText('navy oxford').first()).toBeVisible()
    await page.getByRole('button', { name: 'Not today, navy oxford' }).click()
    await expect(status).toContainText('Swapped the top: you said not today.')
    await expect(page.getByText('grey tee').first()).toBeVisible()
    await status.getByRole('button', { name: 'Undo' }).click()
    await expect(status).toContainText('Undone. The navy oxford is back.')
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)

    // Never for Office: the rule is in the panel; remove it in place.
    await never(page)
    await page.getByRole('button', { name: 'Never rules' }).click()
    const rules = page.locator('.never-rules')
    await expect(rules).toContainText('Never for Office')
    await expect(rules).toContainText('navy oxford')
    await rules
      .getByRole('button', { name: /^Remove the rule, navy oxford/ })
      .click()
    // Keep it first: the rule stays and the button comes back.
    await rules.getByRole('button', { name: 'Keep navy oxford' }).click()
    await expect(rules).toContainText('navy oxford')
    await rules
      .getByRole('button', { name: /^Remove the rule, navy oxford/ })
      .click()
    await rules
      .getByRole('button', {
        name: 'Remove the rule, navy oxford',
        exact: true,
      })
      .click()
    await expect(rules).toContainText('Removed. The navy oxford can be picked')
    await expect(rules).toContainText('No rules.')

    // The funnel: shut, then open with a relaxed row.
    const funnel = page.locator('.funnel-panel')
    await expect(funnel.locator('table')).toHaveCount(0)
    await funnel
      .getByRole('button', { name: /How the pieces were picked/ })
      .click()
    await expect(funnel.locator('table')).toBeVisible()
    await expect(
      funnel.getByRole('rowheader', { name: /formality widened/ }),
    ).toBeVisible()

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
}

for (const [theme, size] of THEMES.flatMap((t) =>
  [WIDTHS[0], WIDTHS[2]].map((w) => [t, w]),
)) {
  test(`axe finds no serious violation on Today with both panels open at ${size.width}px, ${theme}`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/today', size, theme)
    await never(page)
    await page.getByRole('button', { name: 'Never rules' }).click()
    await page
      .getByRole('button', { name: /How the pieces were picked/ })
      .click()
    await expect(page.locator('.funnel-panel table')).toBeVisible()
    await page.mouse.move(1, 1)
    await page.waitForTimeout(400)
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze()
    const fresh = results.violations.filter((v) => GATED.includes(v.impact))
    expect(
      fresh.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
      ),
    ).toEqual([])
  })
}

// Closet → Week (#562): the read-only ledger. The mock's server day is a
// Tuesday (2026-11-10) in a Sunday-to-Saturday week; a Saturday case moves it.
const WEEK_SIZES = [WIDTHS[0], WIDTHS[1], WIDTHS[2]]
const ledgerRows = (page) => page.locator('ol.week-ledger > li')
const sideways = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
async function axeFresh(page) {
  await page.mouse.move(1, 1)
  await page.waitForTimeout(400)
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze()
  return results.violations
    .filter((v) => GATED.includes(v.impact))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
}

for (const size of WEEK_SIZES) {
  test(`Week ledger, days and funnel at ${size.width}px`, async ({ page }) => {
    await open(page, '/admin/closet/week', size)
    const rows = ledgerRows(page)
    await expect(rows).toHaveCount(7)
    const words = [
      'Nothing recorded',
      'Worn',
      'Pinned',
      'Projected',
      'Projected',
      'Not planned yet',
      'Projected',
    ]
    for (const [i, word] of words.entries())
      await expect(rows.nth(i)).toContainText(word)
    // Today is marked and open; Tomorrow is marked.
    await expect(rows.nth(2)).toHaveAttribute('data-today', 'true')
    await expect(rows.nth(2)).toContainText('Today')
    await expect(rows.nth(3)).toContainText('Tomorrow')
    await expect(
      rows.nth(2).locator('button[aria-expanded]').first(),
    ).toHaveAttribute('aria-expanded', 'true')

    // A not-planned day opens in place, with its line and no outfit.
    const empty = rows.nth(5).locator('button[aria-expanded]').first()
    await empty.click()
    await expect(empty).toHaveAttribute('aria-expanded', 'true')
    await expect(rows.nth(5)).toContainText('Nothing is planned for this day.')
    await expect(
      rows.nth(2).locator('button[aria-expanded]').first(),
    ).toHaveAttribute('aria-expanded', 'false')

    // Open a planned day: its funnel table opens in place.
    await rows.nth(4).locator('button[aria-expanded]').first().click()
    await expect(
      rows.nth(4).getByRole('list', { name: 'Alternatives' }),
    ).toBeVisible()
    await expect(rows.nth(4).locator('table')).toHaveCount(0)
    await rows
      .nth(4)
      .getByRole('button', { name: 'How these were picked' })
      .click()
    await expect(rows.nth(4).locator('table')).toBeVisible()
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  })

  test(`Week Tomorrow opens and focuses tomorrow at ${size.width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/week', size)
    const rows = ledgerRows(page)
    // Collapse tomorrow's neighbour first: Tomorrow must open its own row.
    const tomorrow = page.getByRole('button', { name: 'Tomorrow', exact: true })
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab')
      if (await tomorrow.evaluate((el) => el === document.activeElement)) break
    }
    await expect(tomorrow).toBeFocused()
    await page.keyboard.press('Enter')
    const button = rows.nth(3).locator('button[aria-expanded]').first()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(button).toBeFocused()
    await expect(page).toHaveURL(/day=2026-11-11/)
    await expect(
      rows.nth(2).locator('button[aria-expanded]').first(),
    ).toHaveAttribute('aria-expanded', 'false')
  })

  test(`Week on a Saturday: Tomorrow loads next week at ${size.width}px`, async ({
    page,
  }) => {
    await page.unroute('**/api/closet/**')
    await mockCloset(page, { today: '2026-11-14' })
    await open(page, '/admin/closet/week', size)
    const rows = ledgerRows(page)
    await expect(rows.nth(6)).toHaveAttribute('data-today', 'true')
    await page.getByRole('button', { name: 'Tomorrow', exact: true }).click()
    await expect(page).toHaveURL(/day=2026-11-15/)
    await expect(rows).toHaveCount(7)
    await expect(rows.first()).toContainText('Sun, Nov 15')
    await expect(
      page.getByRole('button', { name: 'Back to this week' }),
    ).toBeVisible()
    const button = rows.first().locator('button[aria-expanded]').first()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(button).toBeFocused()
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  })
}

for (const size of [WIDTHS[1], WIDTHS[2]]) {
  test(`Week: Wore this on today's row writes and updates at ${size.width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/week', size)
    const rows = ledgerRows(page)
    // Only today's row has it.
    await expect(page.getByRole('button', { name: 'Wore this' })).toHaveCount(1)
    const posted = page.waitForRequest(
      (r) => r.url().endsWith('/api/closet/wore') && r.method() === 'POST',
    )
    await page.getByRole('button', { name: 'Wore this' }).click()
    const body = (await posted).postDataJSON()
    expect(body.source).toBe('planned')
    expect(body.garments.length).toBeGreaterThan(0)
    // The week is read again: today reads Worn and stays open.
    await expect(rows.nth(2)).toContainText('Worn')
    await expect(rows.nth(2)).not.toContainText('Pinned')
    await expect(rows.nth(2)).toContainText('Recorded as worn.')
    await expect(page.getByRole('button', { name: 'Wore this' })).toHaveCount(0)
  })
}

// The names column keeps a floor just above the stacking point: the ledger
// stacks below 860px of its own width, and never squeezes the names.
for (const width of [768, 820, 1100, 1160]) {
  test(`Week: the names column stays readable at ${width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/week', { width, height: 900 })
    const widths = await ledgerRows(page).evaluateAll((rows) =>
      rows
        .map((row) => row.querySelector('h2 button .outfit-swatches + span'))
        .filter(Boolean)
        // The look column, swatches and names, and how tall the names run.
        .map((el) => ({
          look: el.parentElement.getBoundingClientRect().width,
          lines: Math.round(
            el.getBoundingClientRect().height /
              parseFloat(getComputedStyle(el).lineHeight),
          ),
        })),
    )
    expect(widths.length).toBeGreaterThan(0)
    for (const w of widths) {
      expect(w.look).toBeGreaterThanOrEqual(160)
      expect(w.lines).toBeLessThanOrEqual(4)
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  })
}

for (const size of [WIDTHS[0], WIDTHS[1]]) {
  test(`Week: the Closet strip scrolls to the current segment at ${size.width}px`, async ({
    page,
  }) => {
    // Profile is the last segment: the strip has to scroll to show it.
    await open(page, '/admin/closet/profile', size)
    const nav = page.getByRole('navigation', { name: 'Closet pages' })
    await expect(nav).toBeVisible()
    const info = await nav.evaluate((strip) => {
      const box = strip.getBoundingClientRect()
      const links = [...strip.querySelectorAll('a, button')]
      const current = strip.querySelector('[aria-current="page"]')
      const at = current.getBoundingClientRect()
      return {
        scrolls: strip.scrollWidth > strip.clientWidth,
        overflowX: getComputedStyle(strip).overflowX,
        current: current.textContent.trim(),
        visible: at.left >= box.left - 0.5 && at.right <= box.right + 0.5,
        short: links
          .filter((el) => el.getBoundingClientRect().height < 43.5)
          .map((el) => el.textContent.trim()),
        count: links.length,
      }
    })
    expect(info.count).toBeGreaterThanOrEqual(6)
    expect(info.overflowX).toMatch(/auto|scroll/)
    expect(info.current).toContain('Profile')
    expect(info.visible).toBe(true)
    expect(info.short).toEqual([])
    // At the narrowest width the strip really scrolls, and the page does not.
    if (size.width === 320) expect(info.scrolls).toBe(true)
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  })
}

for (const [theme, size] of THEMES.flatMap((t) =>
  [WIDTHS[0], WIDTHS[2]].map((w) => [t, w]),
)) {
  test(`axe finds no serious violation on Week with a day, the funnel and the pieces open at ${size.width}px, ${theme}`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/week', size, theme)
    // Today is open; add the funnel and the pieces.
    await page.getByRole('button', { name: 'How these were picked' }).click()
    await expect(page.locator('ol.week-ledger table')).toBeVisible()
    await page.getByRole('button', { name: /This week’s pieces/ }).click()
    await expect(
      page.getByRole('button', { name: /This week’s pieces/ }),
    ).toHaveAttribute('aria-expanded', 'true')
    expect(await axeFresh(page)).toEqual([])
  })
}

// Review shots: set E2E_SHOT_DIR to save each Closet page at the four
// widths in both themes.
test('closet review shots', async ({ page }) => {
  test.skip(!process.env.E2E_SHOT_DIR, 'set E2E_SHOT_DIR to save the shots')
  test.setTimeout(600_000)
  for (const theme of THEMES) {
    for (const size of WIDTHS) {
      for (const route of ROUTES) {
        await open(page, route, size, theme)
        const name = route.replace(/^\/admin\//, '').replace(/\//g, '-')
        await page.screenshot({
          path: `${process.env.E2E_SHOT_DIR}/closet-${name}-${size.width}-${theme}.png`,
          fullPage: true,
        })
      }
    }
  }
  // The opened states, at the phone width.
  for (const theme of THEMES) {
    for (const state of STATES) {
      await open(page, state.route, WIDTHS[1], theme)
      await state.prep(page)
      await page.waitForTimeout(400)
      const name = state.name.toLowerCase().replace(/ /g, '-')
      await page.screenshot({
        path: `${process.env.E2E_SHOT_DIR}/closet-state-${name}-390-${theme}.png`,
        fullPage: true,
      })
    }
  }
})
