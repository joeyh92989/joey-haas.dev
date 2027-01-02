import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@playwright/test'
import { unringed } from './focus-ring.js'
import { mockCloset, TRIP_ID } from './closet-mocks.js'
import { NO_PHOTO, URL0 } from '../src/testing/fitCheckFixture.js'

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
  '/admin/closet/week?view=whatif',
  '/admin/closet/review',
  '/admin/closet/insights',
  '/admin/closet/profile',
  '/admin/closet/history',
  '/admin/closet/looks',
  '/admin/closet/add',
  '/admin/closet/a',
  '/admin/closet/trips',
  '/admin/closet/trips/new',
  `/admin/closet/trips/${TRIP_ID}`,
  `/admin/closet/trips/${TRIP_ID}/edit`,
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
async function checkLink(page) {
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Product link').fill(URL0)
  await sheet.getByRole('button', { name: 'Check it' }).click()
}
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
    name: 'Match sheet, link',
    route: '/admin/closet/today',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('button', { name: /^Match this/ }).click()
      const sheet = page.getByRole('dialog')
      await sheet.getByRole('button', { name: 'From a link' }).click()
      await checkLink(page)
      await expect(sheet.locator('[data-row]').first()).toBeVisible()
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
    name: 'Listing draft',
    route: '/admin/closet/review',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('button', { name: 'Draft listing' }).click()
      await expect(
        page.getByRole('dialog').getByText('35% of what you paid'),
      ).toBeVisible()
    },
  },
  {
    name: 'Mark sold open',
    route: '/admin/closet/review',
    scope: 'main',
    prep: async (page) => {
      await page.getByRole('button', { name: 'Mark sold' }).click()
      await expect(page.getByLabel('Sold for (optional)')).toBeFocused()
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
    name: 'Trip days',
    route: `/admin/closet/trips/${TRIP_ID}`,
    scope: 'main',
    prep: async (page) => {
      await page.getByRole('tab', { name: 'Days' }).click()
      await expect(
        page.getByRole('heading', { level: 2, name: /Mar 1/ }),
      ).toBeVisible()
      // The warnings (#1291), so the axe runs below cover them.
      await expect(
        page.getByText('Not warm enough', { exact: true }),
      ).toBeVisible()
    },
  },
  {
    name: 'Trip swap sheet',
    route: `/admin/closet/trips/${TRIP_ID}`,
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('tab', { name: 'Days' }).click()
      await page
        .getByRole('button', { name: /^Swap Top on / })
        .first()
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByText('Pool piece 1')).toBeVisible()
    },
  },
  {
    name: 'Save look sheet',
    route: '/admin/closet/today',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('button', { name: 'Save this look' }).click()
      await expect(page.getByRole('dialog').getByLabel('Name')).toBeVisible()
    },
  },
  {
    name: 'Apply look sheet',
    route: '/admin/closet/looks',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page
        .getByRole('button', { name: 'Apply Office, navy and grey' })
        .click()
      await expect(page.locator('.swap-choice').first()).toBeVisible()
    },
  },
  {
    name: 'Edit look sheet',
    route: '/admin/closet/looks',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page
        .getByRole('button', { name: 'Edit Office, navy and grey' })
        .click()
      await expect(page.getByRole('dialog').getByLabel('Name')).toBeVisible()
    },
  },
  {
    name: 'Look delete confirm',
    route: '/admin/closet/looks',
    scope: 'dialog[open]',
    prep: async (page) => {
      await page.getByRole('button', { name: 'Edit Dinner out' }).click()
      await page.getByRole('button', { name: 'Delete look' }).click()
      await expect(page.getByRole('button', { name: 'Keep it' })).toBeVisible()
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

// #1335: a checkbox's label is its tap target, and no class the check above
// selects on names these, so each one is measured.
test('Profile: every checkbox label is 44px on a phone', async ({ page }) => {
  await open(page, '/admin/closet/profile', WIDTHS[1])
  const labels = await page
    .locator('main label:has(input[type=checkbox])')
    .evaluateAll((all) =>
      all.map((label) => ({
        name:
          label.querySelector('input').getAttribute('aria-label') ??
          label.textContent.trim(),
        height: label.getBoundingClientRect().height,
      })),
    )
  // Seven weekdays' Bike, and photo ranking.
  expect(labels).toHaveLength(8)
  expect(labels.filter((l) => l.height < 43.5)).toEqual([])
})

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

// The Draft listing sheet (#1341): it fits and passes axe at every width in
// both themes, and what Copy puts on the clipboard is what it shows.
for (const size of WIDTHS) {
  for (const theme of THEMES) {
    test(`Listing draft fits and passes axe at ${size.width}px, ${theme}`, async ({
      page,
    }) => {
      const state = STATES.find((entry) => entry.name === 'Listing draft')
      await open(page, state.route, size, theme)
      await state.prep(page)
      const spill = await page.getByRole('dialog').evaluate((dialog) =>
        [dialog, ...dialog.querySelectorAll('*')]
          .filter((el) => getComputedStyle(el).overflowX !== 'visible')
          .filter((el) => el.tagName !== 'TEXTAREA')
          .map((el) => el.scrollWidth - el.clientWidth)
          .filter((px) => px > 0),
      )
      expect(spill).toEqual([])
      expect(await sideways(page)).toBeLessThanOrEqual(0)
      expect(await axeFresh(page)).toEqual([])
    })
  }
}

test('Listing draft copies the title it shows', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await open(page, '/admin/closet/review', WIDTHS[1])
  await page.getByRole('button', { name: 'Draft listing' }).click()
  const sheet = page.getByRole('dialog', { name: 'Draft listing' })
  const title = await sheet.locator('[data-part="title"]').textContent()
  await sheet.getByRole('button', { name: 'Copy title' }).click()
  await expect(sheet.getByRole('status')).toHaveText(
    'Title copied. Next: description.',
  )
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(title)
})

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

// The Trips states (#1160): the Days tab and its swap sheet, at the phone and
// desktop widths in both themes.
for (const name of ['Trip days', 'Trip swap sheet']) {
  for (const size of [WIDTHS[1], WIDTHS[2]]) {
    for (const theme of THEMES) {
      test(`axe finds no serious violation on ${name} at ${size.width}px, ${theme}`, async ({
        page,
      }) => {
        const state = STATES.find((entry) => entry.name === name)
        await open(page, state.route, size, theme)
        await state.prep(page)
        expect(await axeFresh(page)).toEqual([])
      })
    }
  }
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
    await expect(rows.nth(5)).toContainText('Not planned yet.')
    await expect(
      rows.nth(5).getByRole('button', { name: 'Plan this day' }),
    ).toBeVisible()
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

// The mocks answer as the API does (#1332, #1333): each of these failed while
// they echoed the request or answered `{}`. The history fixture's day is the
// mock's today, which is in the past for the browser, so its Edit shows.
async function undoInHistory(page) {
  await open(page, '/admin/closet/history', WIDTHS[2])
  await page.getByRole('button', { name: /^Edit / }).click()
  const sheet = page.getByRole('dialog')
  const undo = sheet.getByRole('button', { name: 'Undo this wear' })
  await undo.click()
  const answered = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && r.url().includes('/wore/'),
  )
  await undo.click()
  return answered
}

test('Today: Wore this shows the worn state, and keeps it on a reload', async ({
  page,
}) => {
  await open(page, '/admin/closet/today', WIDTHS[2])
  await page.getByRole('button', { name: 'Wore this' }).click()
  await expect(page.getByText('Worn ✓')).toBeVisible()
  await open(page, '/admin/closet/today', WIDTHS[2])
  await expect(page.getByText('Worn ✓')).toBeVisible()
})

test('History: undoing a worn day gets 204 and the day goes', async ({
  page,
}) => {
  const response = await undoInHistory(page)
  expect(response.status()).toBe(204)
  await expect(page.getByText('No worn days yet.')).toBeVisible()
  // Nothing is left to undo, and the answer says so as the server does.
  const again = await page.evaluate(async (url) => {
    const r = await fetch(url, { method: 'DELETE' })
    return { status: r.status, body: await r.json() }
  }, response.url())
  expect(again).toEqual({
    status: 404,
    body: { detail: 'Nothing was worn that day' },
  })
})

test('History: undoing today puts Wore this back on Today', async ({
  page,
}) => {
  await open(page, '/admin/closet/today', WIDTHS[2])
  await page.getByRole('button', { name: 'Wore this' }).click()
  await expect(page.getByText('Worn ✓')).toBeVisible()
  expect((await undoInHistory(page)).status()).toBe(204)
  await open(page, '/admin/closet/today', WIDTHS[2])
  await expect(page.getByRole('button', { name: 'Wore this' })).toBeVisible()
  await expect(page.getByText('Worn ✓')).toHaveCount(0)
})

test('History: a missed day does not mark today worn', async ({ page }) => {
  await open(page, '/admin/closet/history', WIDTHS[2])
  await page.getByRole('button', { name: 'Add a missed day' }).first().click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: /^Top/ }).click()
  await sheet.getByRole('button', { name: /^Navy oxford/ }).click()
  const answered = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/wore'),
  )
  await sheet.getByRole('button', { name: 'Record as worn' }).click()
  const response = await answered
  // The answer is the posted day's outfit, whichever day that is.
  expect((await response.json()).worn?.garments).toEqual(
    response.request().postDataJSON().garments,
  )
  await expect(sheet).toBeHidden()
  await open(page, '/admin/closet/week', WIDTHS[2])
  await expect(page.getByRole('button', { name: 'Wore this' })).toHaveCount(1)
})

test('Profile: a Save of another field keeps photo ranking on', async ({
  page,
}) => {
  await open(page, '/admin/closet/profile', WIDTHS[2])
  const box = page.getByRole('checkbox', { name: 'Rank outfits from photos' })
  const save = page.getByRole('button', { name: 'Save', exact: true })
  const saved = page.getByRole('status').filter({ hasText: 'Saved' })
  await box.check()
  await save.click()
  await expect(saved).toBeVisible()
  await expect(box).toBeChecked()
  await page.getByRole('textbox', { name: /^Dislikes/ }).fill('logos')
  await save.click()
  await expect(saved).toBeVisible()
  await expect(box).toBeChecked()
  await open(page, '/admin/closet/profile', WIDTHS[2])
  await expect(box).toBeChecked()
  await expect(page.getByRole('textbox', { name: /^Dislikes/ })).toHaveValue(
    'logos',
  )
})

for (const size of [WIDTHS[1], WIDTHS[2]]) {
  test(`History: Add a missed day records the chosen pieces at ${size.width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/history', size)
    await page.getByRole('button', { name: 'Add a missed day' }).first().click()
    const sheet = page.getByRole('dialog')
    await expect(
      sheet.getByRole('heading', { name: 'Add a missed day' }),
    ).toBeVisible()
    // One primary, and it waits for a piece.
    const save = sheet.getByRole('button', { name: 'Record as worn' })
    await expect(save).toBeDisabled()
    await sheet.getByRole('button', { name: /^Top/ }).click()
    await sheet.getByRole('button', { name: /^Navy oxford/ }).click()
    await expect(save).toBeEnabled()
    const posted = page.waitForRequest(
      (r) => r.url().endsWith('/api/closet/wore') && r.method() === 'POST',
    )
    await save.click()
    const body = (await posted).postDataJSON()
    expect(body.day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(body.garments).toEqual([{ slot: 'top', id: 'a' }])
    await expect(sheet).toBeHidden()
    await expect(
      page.getByRole('status').filter({ hasText: 'Recorded' }),
    ).toBeVisible()
  })
}

for (const size of [WIDTHS[1], WIDTHS[2]]) {
  test(`Looks: an unavailable look shows its piece in words and keeps Apply off at ${size.width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/looks', size)
    const apply = page.getByRole('button', { name: 'Apply Dinner out' })
    await expect(apply).toHaveAttribute('aria-disabled', 'true')
    // The piece is named twice: in the piece list and in the reason line.
    // Check the piece list through the first match, and the reason line by
    // its paragraph, so neither assertion is ambiguous.
    await expect(
      page.getByText(/Wool overcoat \(packed\)/).first(),
    ).toBeVisible()
    await expect(
      page.locator('p').filter({
        hasText: /Wool overcoat \(packed\), Olive boots \(gone\)/,
      }),
    ).toBeVisible()
  })

  test(`Looks: Apply puts a look on a chosen day and links to it at ${size.width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/looks', size)
    await page
      .getByRole('button', { name: 'Apply Office, navy and grey' })
      .click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: /^Today/ }).click()
    const posted = page.waitForRequest(
      (r) => /\/plans\/[\d-]+\/look$/.test(r.url()) && r.method() === 'POST',
    )
    await sheet.getByRole('button', { name: 'Apply to today' }).click()
    expect((await posted).postDataJSON()).toEqual({ look_id: 'look-1' })
    await expect(sheet).toBeHidden()
    await expect(
      page.getByRole('status').filter({ hasText: 'and pinned it' }),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'See Today' })).toBeVisible()
  })

  test(`Today: Save this look posts the outfit on screen at ${size.width}px`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/today', size)
    await page.getByRole('button', { name: 'Save this look' }).click()
    const sheet = page.getByRole('dialog')
    const posted = page.waitForRequest(
      (r) => r.url().endsWith('/api/closet/looks') && r.method() === 'POST',
    )
    await sheet.getByRole('button', { name: 'Save look' }).click()
    expect((await posted).postDataJSON().garments).toHaveLength(3)
    await expect(sheet).toBeHidden()
    await expect(
      page.getByRole('status').filter({ hasText: 'to Looks' }),
    ).toBeVisible()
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
    // Profile is behind More, the last segment: More is current there, and
    // the strip has to scroll to show it.
    await open(page, '/admin/closet/profile', size)
    const nav = page.getByRole('navigation', { name: 'Closet pages' })
    await expect(nav).toBeVisible()
    const info = await nav.evaluate((strip) => {
      const box = strip.getBoundingClientRect()
      const links = [...strip.querySelectorAll('a, button')]
      const current = strip.querySelector('[aria-current]')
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
    expect(info.current).toContain('More')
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

// Closet → Week edits (#563). The mock keeps the week per page and follows
// the server's rules (closet-mocks.js): a swap pins, an override that changes
// a pinned day unpins it, a later day that repeats the top is moved, and the
// model's turn is `queue/run`, which a test switches to an outage.
const EDIT_SIZES = [WIDTHS[1], WIDTHS[2]]
const WED = 3
const THU = 4
const SAT = 6
const dayRow = (page, i) => ledgerRows(page).nth(i)
const statusOf = (page, i) => dayRow(page, i).locator('[data-week-status]')
const NEXT_RUN = /tonight at about \d{1,2}:\d{2}/

async function openDay(page, i) {
  const toggle = dayRow(page, i).locator('button[aria-expanded]').first()
  if ((await toggle.getAttribute('aria-expanded')) !== 'true')
    await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
}

async function openEdit(page, size, theme = 'light', rows = 7) {
  // A frozen day: the next-run time the page says is the same every run.
  await page.clock.setFixedTime(new Date('2026-11-10T19:00:00Z'))
  await open(page, '/admin/closet/week', size, theme)
  await expect(ledgerRows(page)).toHaveCount(rows)
}

for (const size of EDIT_SIZES) {
  test.describe(`Week edits at ${size.width}px`, () => {
    test(`pin and unpin Thursday`, async ({ page }) => {
      await openEdit(page, size)
      await openDay(page, THU)
      const row = dayRow(page, THU)
      await row.getByRole('button', { name: 'Pin this day' }).click()
      await expect(statusOf(page, THU)).toContainText(
        'Pinned Thursday. A redo keeps it.',
      )
      // A pinned day is kept by a redo: its button is off, with its line.
      const redo = row.getByRole('button', { name: 'Redo this day' })
      await expect(redo).toBeDisabled()
      await expect(row).toContainText('Pinned days are kept by a redo.')
      await expect(row.getByRole('button', { name: 'Unpin' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      // Undo gives it back.
      await row.getByRole('button', { name: 'Undo' }).click()
      await expect(statusOf(page, THU)).toContainText('Undone.')
      await expect(redo).toBeEnabled()
      await row.getByRole('button', { name: 'Pin this day' }).click()
      await row.getByRole('button', { name: 'Unpin' }).click()
      await expect(statusOf(page, THU)).toContainText(
        'Unpinned Thursday. A redo can change it.',
      )
      expect(await sideways(page)).toBeLessThanOrEqual(0)
    })

    test('a worn day has no controls', async ({ page }) => {
      await openEdit(page, size)
      await openDay(page, 1)
      await expect(
        dayRow(page, 1).getByRole('button', { name: 'Pin this day' }),
      ).toHaveCount(0)
    })

    test('change the occasion, Saturday moved too, then back to the usual', async ({
      page,
    }) => {
      await openEdit(page, size)
      await openDay(page, WED)
      const row = dayRow(page, WED)
      await expect(row).toContainText('from your usual week')
      await row
        .getByRole('group', { name: 'Occasion for Wednesday' })
        .getByRole('button', { name: 'Date', exact: true })
        .click()
      const line = statusOf(page, WED)
      await expect(line).toContainText('Wednesday is now Date.')
      await expect(line).toContainText(/\d pieces? changed\./)
      // The fixture's Saturday has the same top: it moved, and says why.
      await expect(line).toContainText(
        'Saturday moved too, so it does not repeat Wednesday.',
      )
      await expect(dayRow(page, SAT)).toContainText(
        'Moved so it does not repeat Wednesday.',
      )
      await expect(row).toContainText('changed for this day (usually Office)')
      await row
        .getByRole('button', { name: 'Back to the usual Wednesday' })
        .click()
      await expect(statusOf(page, WED)).toContainText(
        'Wednesday is back on the usual week: Office.',
      )
      await expect(
        row.getByRole('button', { name: 'Back to the usual Wednesday' }),
      ).toHaveCount(0)
      expect(await sideways(page)).toBeLessThanOrEqual(0)
    })

    test('swap pins the day and Undo restores the piece', async ({ page }) => {
      await openEdit(page, size)
      await openDay(page, WED)
      const row = dayRow(page, WED)
      await expect(row).toContainText('top 1')
      await row
        .getByRole('button', { name: 'Swap the top 1 on Wednesday' })
        .click()
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()
      // The keyboard alone: focus the choice and press Enter.
      const choice = sheet.getByRole('button', { name: /top 2/ })
      await choice.focus()
      await page.keyboard.press('Enter')
      await expect(sheet).toBeHidden()
      const line = statusOf(page, WED)
      await expect(line).toContainText(
        'Swapped and pinned the top on Wednesday: top 2 in for the top 1.',
      )
      await expect(row).toContainText('top 2')
      await expect(row.getByRole('button', { name: 'Unpin' })).toBeVisible()
      await row.getByRole('button', { name: 'Undo' }).click()
      await expect(line).toContainText('Undone.')
      await expect(row).toContainText('top 1')
      // Undo unpinned the day it had pinned.
      await expect(
        row.getByRole('button', { name: 'Pin this day' }),
      ).toBeVisible()
    })

    test('Not this day on a future day swaps the piece, and Undo plans again', async ({
      page,
    }) => {
      await openEdit(page, size)
      await openDay(page, WED)
      const row = dayRow(page, WED)
      await expect(
        row.getByRole('button', { name: 'Not today, top 1' }),
      ).toHaveCount(0)
      await row.getByRole('button', { name: 'Not this day, top 1' }).click()
      const line = statusOf(page, WED)
      await expect(line).toContainText(
        'Swapped the top on Wednesday: you said not this day.',
      )
      await expect(row).not.toContainText('top 1 ·')
      await expect(
        row.getByText('In for', { exact: false }).first(),
      ).toBeVisible()
      await row.getByRole('button', { name: 'Undo' }).click()
      await expect(line).toContainText(
        'Undone. Wednesday is planned again by rules.',
      )
      await expect(
        row.getByRole('button', { name: 'Not this day, top 1' }),
      ).toBeVisible()
    })

    test('Redo this day asks the model once, and keeps the plan when it cannot answer', async ({
      page,
    }) => {
      await openEdit(page, size)
      await openDay(page, WED)
      const row = dayRow(page, WED)
      await row.getByRole('button', { name: 'Redo this day' }).click()
      await expect(statusOf(page, WED)).toContainText(
        /Redone\. \d pieces? changed on Wednesday\./,
      )
      expect(page.closetWeek.queueRuns).toEqual(['2026-11-11'])
      // The outage: no ranking, the plan stays and is marked waiting.
      page.closetWeek.outage = true
      const before = await row
        .getByRole('button', { name: /^Swap the / })
        .allTextContents()
      await row.getByRole('button', { name: 'Redo this day' }).click()
      const line = statusOf(page, WED)
      await expect(line).toContainText(
        'Not redone: Gemini’s daily quota is used up.',
      )
      await expect(line).toContainText(
        'The plan stays on screen, marked waiting.',
      )
      await expect(line).toContainText(NEXT_RUN)
      await expect(dayRow(page, WED)).toContainText(
        'Waiting to be planned again',
      )
      expect(
        await row.getByRole('button', { name: /^Swap the / }).allTextContents(),
      ).toEqual(before)
      expect(page.closetWeek.queueRuns).toHaveLength(2)
    })

    test('Plan my week asks the model for two days and the rest wait for tonight', async ({
      page,
    }) => {
      await openEdit(page, size)
      const banner = page.getByRole('region', { name: 'Plan my week' })
      await expect(banner).toContainText('1 day is not planned yet.')
      await banner.getByRole('button', { name: 'Plan my week' }).click()
      const line = page.locator('main p:not(.sr-only)', {
        hasText: /^Planned \d days?\./,
      })
      await expect(line).toContainText(
        'Planned 3 days. 2 ranked by the model; 1 waits for tonight.',
      )
      expect(page.closetWeek.queueRuns).toHaveLength(2)
      expect(page.closetWeek.planCalls).toEqual([
        { start: '2026-11-10', days: 5, mode: 'fill' },
      ])
      // The pinned and the waiting-but-current days were not touched.
      await expect(banner).toHaveCount(0)
    })

    test('Plan my week on an empty week plans five days', async ({ page }) => {
      page.closetWeek.empty = true
      await openEdit(page, size, 'light', 0)
      await expect(
        page.getByText('This week is not planned yet.'),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Plan my week' }).click()
      await expect(
        page.locator('main p:not(.sr-only)', { hasText: /^Planned 5 days\./ }),
      ).toContainText(
        'Planned 5 days. 2 ranked by the model; 3 wait for tonight.',
      )
      expect(page.closetWeek.queueRuns).toHaveLength(2)
      await expect(ledgerRows(page)).toHaveCount(7)
      await expect(dayRow(page, WED)).toContainText('Projected')
    })

    test('Redo the week: the inline confirm, progress and the done line', async ({
      page,
    }) => {
      page.closetWeek.delayMs = 1500 // long enough that CI can see the "1 done" step
      await openEdit(page, size)
      const redo = page.getByRole('button', { name: 'Redo the week' })
      await redo.focus()
      await page.keyboard.press('Enter')
      const keep = page.getByRole('button', { name: 'Keep this plan' })
      await expect(keep).toBeFocused()
      // The armed box sits between the header and the ledger.
      const group = page.locator('[data-confirm-box]')
      await expect(group).toContainText(
        '3 days will be planned again by the model, 0 of them already ranked by it.',
      )
      await expect(group).toContainText('Tuesday is pinned and kept.')
      // Escape keeps the plan and gives focus back.
      await page.keyboard.press('Escape')
      await expect(redo).toBeFocused()
      expect(page.closetWeek.planCalls).toEqual([])
      await page.keyboard.press('Enter')
      await expect(keep).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(
        page.getByRole('button', { name: 'Redo 3 days' }),
      ).toBeFocused()
      await page.keyboard.press('Enter')
      const progress = page.locator('main p:not(.sr-only)', {
        hasText: /^Asking the model/,
      })
      await expect(progress).toContainText('Planning 3 days again: 0 done.')
      await expect(progress).toContainText(/Planning 3 days again: 1 done\./)
      const done = page.locator('main p:not(.sr-only)', {
        hasText: /^Redone\. \d of 3 days changed/,
      })
      await expect(done).toContainText(
        /^Redone\. 2 of 3 days changed, \d pieces in all\. Tuesday is pinned and was kept\. Saturday waits for the queue, which next runs/,
      )
      await expect(done).toContainText(NEXT_RUN)
      expect(page.closetWeek.queueRuns).toEqual(['2026-11-11', '2026-11-12'])
      expect(page.closetWeek.planCalls).toEqual([
        // One call per run of counted days: the empty Friday is not sent.
        { start: '2026-11-11', days: 2, mode: 'redo' },
        { start: '2026-11-14', days: 1, mode: 'redo' },
      ])
      expect(await sideways(page)).toBeLessThanOrEqual(0)
    })

    test('a refused Redo the week keeps the plans marked waiting', async ({
      page,
    }) => {
      page.closetWeek.outage = true
      await openEdit(page, size)
      await openDay(page, WED)
      const before = await dayRow(page, WED)
        .getByRole('button', { name: /^Swap the / })
        .allTextContents()
      await page.getByRole('button', { name: 'Redo the week' }).click()
      await page.getByRole('button', { name: 'Redo 3 days' }).click()
      const refused = page.locator('main p:not(.sr-only)', {
        hasText: /^Not redone:/,
      })
      await expect(refused).toContainText(
        'Not redone: Gemini’s daily quota is used up.',
      )
      await expect(refused).toContainText(
        'The plans stay on screen, marked waiting.',
      )
      await expect(refused).toContainText(NEXT_RUN)
      // One call, no strike, and every plan is as it was.
      expect(page.closetWeek.queueRuns).toEqual(['2026-11-11'])
      expect(
        await dayRow(page, WED)
          .getByRole('button', { name: /^Swap the / })
          .allTextContents(),
      ).toEqual(before)
      await expect(dayRow(page, WED)).toContainText(
        /Waiting for the model\. It tries again tonight/,
      )
      await expect(dayRow(page, SAT)).toContainText(/Waiting for the model/)
    })

    test('no sideways scroll with a day open, an edit line and the confirm', async ({
      page,
    }) => {
      await openEdit(page, size)
      await openDay(page, WED)
      await dayRow(page, WED)
        .getByRole('button', { name: 'Not this day, top 1' })
        .click()
      await expect(statusOf(page, WED)).toContainText('you said not this day')
      expect(await sideways(page)).toBeLessThanOrEqual(0)
      await page.getByRole('button', { name: 'Redo the week' }).click()
      await expect(
        page.getByRole('button', { name: 'Keep this plan' }),
      ).toBeVisible()
      expect(await sideways(page)).toBeLessThanOrEqual(0)
    })
  })
}

test('Week edit targets are 44px on a phone', async ({ page }) => {
  await openEdit(page, WIDTHS[1])
  await openDay(page, WED)
  const row = dayRow(page, WED)
  await row.getByRole('button', { name: 'Pin this day' }).click()
  await expect(statusOf(page, WED)).toContainText('Pinned Wednesday.')
  const measure = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'main .week-controls button, main [data-answer], main [data-week-undo], main .week-banner button, main button[aria-label^="Swap the"], header button',
        ),
      ]
        .filter((el) => el.getBoundingClientRect().height > 0)
        .map((el) => [
          `${el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 24)}`,
          Math.round(el.getBoundingClientRect().height),
        ])
        .filter(([, h]) => h < 44),
    )
  expect(await measure()).toEqual([])
  await page.getByRole('button', { name: 'Redo the week' }).click()
  expect(await measure()).toEqual([])
  const armed = await page
    .locator('[data-confirm-box]')
    .getByRole('button')
    .evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().height)),
    )
  expect(armed.length).toBe(2)
  for (const h of armed) expect(h).toBeGreaterThanOrEqual(44)
})

for (const [theme, size] of THEMES.flatMap((t) =>
  [WIDTHS[1], WIDTHS[2]].map((w) => [t, w]),
)) {
  test.describe(`axe on the Week edits at ${size.width}px, ${theme}`, () => {
    test('a day open and in its edit state', async ({ page }) => {
      await openEdit(page, size, theme)
      await openDay(page, WED)
      expect(await axeFresh(page)).toEqual([])
      await dayRow(page, WED)
        .getByRole('group', { name: 'Occasion for Wednesday' })
        .getByRole('button', { name: 'Date', exact: true })
        .click()
      await expect(statusOf(page, WED)).toContainText('Wednesday is now Date.')
      expect(await axeFresh(page)).toEqual([])
      // The refused line, in its own colour.
      page.closetWeek.outage = true
      await dayRow(page, WED)
        .getByRole('button', { name: 'Redo this day' })
        .click()
      await expect(statusOf(page, WED)).toContainText('Not redone')
      expect(await axeFresh(page)).toEqual([])
    })

    test('the Swap sheet and the confirm, by keyboard', async ({ page }) => {
      await openEdit(page, size, theme)
      await openDay(page, WED)
      await dayRow(page, WED)
        .getByRole('button', { name: 'Swap the top 1 on Wednesday' })
        .click()
      await expect(
        page.getByRole('dialog').getByRole('button', { name: /top 2/ }),
      ).toBeVisible()
      expect(await axeFresh(page)).toEqual([])
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      const redo = page.getByRole('button', { name: 'Redo the week' })
      await redo.focus()
      await page.keyboard.press('Enter')
      await expect(
        page.getByRole('button', { name: 'Keep this plan' }),
      ).toBeFocused()
      expect(await axeFresh(page)).toEqual([])
      await page.keyboard.press('Escape')
      await expect(redo).toBeFocused()
    })
  })
}

// Closet → Week → What-if (#564): the rule picks for a date, an occasion and a
// temperature. The mock answers from the backend's fixture (`typed_cold` for a
// low and high up to 40, `nothing_fits` for Event, else `forecast`) and counts
// every read in `page.whatIfCalls`. Nothing may be written.
const WHATIF_SIZES = [WIDTHS[1], WIDTHS[2]]
const lowField = (page) => page.getByLabel('Low, °F')
const highField = (page) => page.getByLabel('High, °F')
const picks = (page) => page.getByRole('region', { name: 'The picks' })
const notStored = (page) => page.getByText(/^Not stored\./)

/** Every request this page makes that is not a GET to the Closet API. */
function watchWrites(page) {
  const writes = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/closet/') && request.method() !== 'GET')
      writes.push(`${request.method()} ${pathname}`)
  })
  return writes
}

for (const size of WHATIF_SIZES) {
  test(`What-if from the Week at ${size.width}px`, async ({ page }) => {
    const writes = watchWrites(page)
    await open(page, '/admin/closet/week', size)
    await expect(ledgerRows(page)).toHaveCount(7)
    await page.getByRole('button', { name: 'What-if', exact: true }).click()
    await expect(page).toHaveURL(/view=whatif/)

    // The server's defaults fill the form: the forecast's day and temperatures.
    await expect(picks(page)).toBeVisible()
    await expect(page.getByLabel('Date')).toHaveValue('2026-11-10')
    await expect(lowField(page)).toHaveValue('30')
    await expect(highField(page)).toHaveValue('48')
    await expect(
      page.getByRole('button', { name: 'Office', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: 'Bike' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await expect(
      page.getByText(/^Temperatures from the forecast/),
    ).toBeVisible()
    await expect(notStored(page)).toBeVisible()
    // The funnel is on the page, under the picks.
    await expect(picks(page).locator('table')).toBeVisible()
    expect(await sideways(page)).toBeLessThanOrEqual(0)

    // The date: the read names the day.
    await page.getByLabel('Date').fill('2026-11-12')
    await expect.poll(() => page.whatIfCalls.at(-1)).toBe('day=2026-11-12')
    await expect(picks(page).getByRole('heading').first()).toContainText(
      'Nov 12',
    )

    // Occasion and Bike send their values at once.
    await page.getByRole('button', { name: 'Date', exact: true }).click()
    await expect
      .poll(() => page.whatIfCalls.at(-1))
      .toBe('day=2026-11-12&occasion=date')
    await expect(page.getByText(/^Usually Office on/)).toBeVisible()
    await page.getByRole('button', { name: 'Bike' }).click()
    await expect
      .poll(() => page.whatIfCalls.at(-1))
      .toBe('day=2026-11-12&occasion=date&bike=true')
    await expect(picks(page).getByRole('heading').first()).toContainText(
      'by bike',
    )
    await page.getByRole('button', { name: 'Use the usual' }).click()
    await expect.poll(() => page.whatIfCalls.at(-1)).toBe('day=2026-11-12')
    await expect(page.getByText(/^Usually /)).toHaveCount(0)

    // Low and High are debounced: typed quickly, one read for the pair.
    const before = page.whatIfCalls.length
    await lowField(page).fill('20')
    await highField(page).fill('35')
    await expect
      .poll(() => page.whatIfCalls.at(-1))
      .toBe('day=2026-11-12&low=20&high=35')
    await expect(picks(page)).toContainText('Outer')
    await expect(notStored(page)).toBeVisible()
    await expect(page.getByText(/^Temperatures you typed/)).toBeVisible()
    // Typing "35" or "20" key by key never sent half a number.
    expect(page.whatIfCalls.slice(before)).toEqual([
      'day=2026-11-12&low=20&high=35',
    ])
    expect(await sideways(page)).toBeLessThanOrEqual(0)

    // Use the forecast drops the typed pair.
    await page.getByRole('button', { name: 'Use the forecast' }).click()
    await expect.poll(() => page.whatIfCalls.at(-1)).toBe('day=2026-11-12')
    await expect(lowField(page)).toHaveValue('30')
    await expect(
      page.getByRole('button', { name: 'Use the forecast' }),
    ).toHaveCount(0)

    // Event: nothing fits, and the funnel says why.
    await page.getByRole('button', { name: 'Event', exact: true }).click()
    await expect(
      picks(page).getByText('Nothing in the closet fits these inputs.'),
    ).toBeVisible()
    await expect(picks(page).locator('table')).toBeVisible()
    await expect(notStored(page)).toBeVisible()

    // A low above the high: the alert, and nothing is sent.
    const calls = page.whatIfCalls.length
    await lowField(page).fill('50')
    await highField(page).fill('40')
    await expect(page.getByRole('alert')).toContainText(
      'The low must not be above the high.',
    )
    await expect(
      page.getByText(/^These picks are for the last valid/),
    ).toBeVisible()
    expect(page.whatIfCalls).toHaveLength(calls)
    expect(await sideways(page)).toBeLessThanOrEqual(0)

    // Back to the week: the ledger, with focus on What-if.
    await page.getByRole('button', { name: 'Back to the week' }).click()
    await expect(ledgerRows(page)).toHaveCount(7)
    await expect(page.locator('[data-week-whatif]')).toBeFocused()
    await expect(page).not.toHaveURL(/view=/)
    expect(writes).toEqual([])
  })

  test(`What-if answers a refusal and a failure at ${size.width}px`, async ({
    page,
  }) => {
    let down = true
    await page.route('**/api/closet/whatif*', (route) =>
      down ? route.fulfill({ status: 500, json: {} }) : route.fallback(),
    )
    await open(page, '/admin/closet/week?view=whatif', size)
    await expect(page.getByRole('alert')).toContainText(
      'The picks could not be worked out.',
    )
    await expect(picks(page)).toHaveCount(0)
    down = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(picks(page)).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)

    // The server's own 422 words are shown when the server refuses.
    await page.route('**/api/closet/whatif*', (route) =>
      route.request().url().includes('occasion=wfh')
        ? route.fulfill({
            status: 422,
            json: { detail: 'Give both a low and a high, or neither' },
          })
        : route.fallback(),
    )
    await page.getByRole('button', { name: 'WFH', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(
      'Give both a low and a high, or neither',
    )
    await expect(picks(page)).toBeVisible()
  })
}

test('What-if targets are 44px on a phone', async ({ page }) => {
  await open(page, '/admin/closet/week?view=whatif', WIDTHS[1])
  await expect(picks(page)).toBeVisible()
  await lowField(page).fill('20')
  await highField(page).fill('35')
  await expect(
    page.getByRole('button', { name: 'Use the forecast' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Date', exact: true }).click()
  await expect(page.getByText(/^Usually /)).toBeVisible()
  const short = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'main button, main input, main .whatif-form button, header button',
      ),
    ]
      .filter((el) => el.getBoundingClientRect().height > 0)
      .filter((el) => !el.closest('table'))
      .map((el) => [
        el.getAttribute('aria-label') ??
          (el.textContent.trim().slice(0, 24) || el.id),
        Math.round(el.getBoundingClientRect().height),
      ])
      .filter(([, h]) => h < 44),
  )
  expect(short).toEqual([])
})

for (const [theme, size] of THEMES.flatMap((t) =>
  WHATIF_SIZES.map((w) => [t, w]),
)) {
  test(`axe finds no serious violation on What-if, picks and funnel at ${size.width}px, ${theme}`, async ({
    page,
  }) => {
    await open(page, '/admin/closet/week?view=whatif', size, theme)
    await expect(picks(page).locator('table')).toBeVisible()
    await lowField(page).fill('20')
    await highField(page).fill('35')
    await expect(page.getByText(/^Temperatures you typed/)).toBeVisible()
    expect(await axeFresh(page)).toEqual([])
    // The refusal and the nothing-fits states too.
    await page.getByRole('button', { name: 'Event', exact: true }).click()
    await expect(
      picks(page).getByText('Nothing in the closet fits these inputs.'),
    ).toBeVisible()
    await lowField(page).fill('50')
    await highField(page).fill('40')
    await expect(page.getByRole('alert')).toBeVisible()
    expect(await axeFresh(page)).toEqual([])
  })
}

// Fit check (#844): Match this → From a link. The mocked route answers a read
// for the first colour and a no_photo for the second.
async function openLinkSheet(page, size, theme) {
  await open(page, '/admin/closet/today', size, theme)
  await page.getByRole('button', { name: /^Match this/ }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'From a link' }).click()
  await checkLink(page)
  await expect(sheet.locator('[data-row]')).toHaveCount(3)
  return sheet
}

for (const size of WIDTHS.filter((s) => [390, 1280].includes(s.width))) {
  for (const theme of THEMES) {
    test(`Match this from a link at ${size.width}px, ${theme}`, async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const sheet = await openLinkSheet(page, size, theme)
      const heads = sheet.locator('[data-row] button[aria-expanded]')
      await expect(heads).toHaveCount(3)
      for (let i = 0; i < 3; i++) {
        await heads.nth(i).click()
        await expect(heads.nth(i)).toHaveAttribute('aria-expanded', 'true')
      }
      // The no_photo colour: its message shows, the chips stay.
      await sheet.getByRole('button', { name: 'Olive' }).click()
      await expect(sheet.getByText(NO_PHOTO.message)).toBeVisible()
      await expect(sheet.getByRole('button', { name: 'Sky' })).toBeVisible()
      await expect(
        sheet.getByRole('button', { name: 'Olive' }),
      ).toHaveAttribute('aria-pressed', 'true')
      await expect(sheet.locator('[data-row]')).toHaveCount(0)
      // Back to a read, panels open for the checks.
      await sheet.getByRole('button', { name: 'Sky' }).click()
      await expect(sheet.locator('[data-row]')).toHaveCount(3)
      const again = sheet.locator('[data-row] button[aria-expanded]')
      for (let i = 0; i < 3; i++) await again.nth(i).click()

      expect(await sideways(page)).toBeLessThanOrEqual(0)
      const widths = await page.evaluate(() => {
        const dialog = document.querySelector('dialog[open]')
        return dialog.scrollWidth - dialog.clientWidth
      })
      expect(widths).toBeLessThanOrEqual(0)

      await page.mouse.move(1, 1)
      await page.waitForTimeout(400)
      const results = await new AxeBuilder({ page })
        .include('dialog[open]')
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze()
      expect(
        results.violations
          .filter((v) => GATED.includes(v.impact))
          .map(
            (v) =>
              `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
          ),
      ).toEqual([])

      if (size.width === 390) {
        const short = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              'dialog[open] :is(button, input[type=url], label:has(input[type=file]))',
            ),
          ]
            .filter((el) => el.getBoundingClientRect().height > 0)
            .filter((el) => el.getBoundingClientRect().height < 43.5)
            .map(
              (el) =>
                `${el.tagName} "${el.textContent.trim().slice(0, 20)}" ${Math.round(el.getBoundingClientRect().height)}px`,
            ),
        )
        expect(short).toEqual([])
      }
    })
  }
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
        const name = route.replace(/^\/admin\//, '').replace(/[/?=]/g, '-')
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

// Mark sold (#1343): the field, a refused 0, the sale and its undo, on Review
// and on the listed piece's page. Each step fits and passes axe.
const SOLD_PAGES = [
  { name: 'Review', route: '/admin/closet/review' },
  { name: 'the garment page', route: '/admin/closet/l1' },
]
for (const { name, route } of SOLD_PAGES) {
  for (const size of WIDTHS) {
    for (const theme of THEMES) {
      test(`Mark sold and undo on ${name} at ${size.width}px, ${theme}`, async ({
        page,
      }) => {
        await mockCloset(page, { forSale: true })
        await open(page, route, size, theme)
        const markSold = page.getByRole('button', { name: 'Mark sold' })
        const field = page.getByLabel('Sold for (optional)')
        const fits = async () => {
          expect(await sideways(page)).toBeLessThanOrEqual(0)
          expect(await axeFresh(page)).toEqual([])
        }

        await markSold.click()
        await expect(field).toBeFocused()
        await expect(field).toHaveValue('')
        if (size.width <= 700) {
          const form = page.getByRole('form', { name: /^Mark sold/ })
          for (const control of await form.locator('input, button').all())
            expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(
              44,
            )
        }
        await fits()

        await field.fill('0')
        await field.press('Enter')
        await expect(page.getByRole('alert')).toHaveText(
          'Enter more than 0, or leave it empty.',
        )
        await fits()

        await field.fill('45')
        await field.press('Enter')
        const toast = page.getByRole('status').filter({ hasText: 'Sold:' })
        await expect(toast).toHaveText(/^Sold: Avery.*, \$45\.00$/)
        const undo = page.getByRole('button', { name: 'Undo' })
        if (route.endsWith('review')) {
          // The toast is where the list was, not at the top of the page.
          const [deckBox, toastBox] = await Promise.all([
            page.locator('.review-deck').boundingBox(),
            toast.boundingBox(),
          ])
          expect(toastBox.y).toBeGreaterThan(deckBox.y)
          await expect(toast).toBeInViewport()
        } else {
          await expect(undo).toBeFocused()
          await expect(page.getByLabel('Status')).toHaveValue('gone')
        }
        await fits()

        await undo.click()
        await expect(markSold).toBeFocused()
        await expect(toast).toHaveCount(0)
        await fits()
      })
    }
  }
}

// Recovered and the sale's price (#1344, #1345). Set E2E_SHOT_DIR to save
// each state at 400px and 1280px in both themes.
const SHOT_WIDTHS = [
  { width: 400, height: 800 },
  { width: 1280, height: 800 },
]
const BOTH_WIDTHS = [...WIDTHS, SHOT_WIDTHS[0]]

async function shot(page, size, theme, name) {
  const dir = process.env.E2E_SHOT_DIR
  if (!dir || !SHOT_WIDTHS.some((s) => s.width === size.width)) return
  // The theme change and a button's colors fade: let them finish.
  await page.waitForTimeout(300)
  await page.screenshot({
    path: `${dir}/${name}-${size.width}-${theme}.png`,
    fullPage: true,
  })
}

async function fitsAndPasses(page) {
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  expect(await axeFresh(page)).toEqual([])
}

const RECOVERED_STATES = {
  some: {},
  unpriced: {
    sales: 4,
    unpriced: 4,
    recovered: '0.00',
    paired: 0,
    sold_for: null,
    paid_for: null,
  },
  big: {
    sales: 214,
    unpriced: 37,
    recovered: '18460.50',
    paired: 131,
    sold_for: '12905.00',
    paid_for: '31240.75',
  },
}
for (const size of BOTH_WIDTHS) {
  for (const theme of THEMES) {
    test(`Recovered fits and passes axe at ${size.width}px, ${theme}`, async ({
      page,
    }) => {
      for (const [name, block] of Object.entries(RECOVERED_STATES)) {
        await mockCloset(page, name === 'some' ? {} : { recovered: block })
        await open(page, '/admin/closet/insights', size, theme)
        await expect(
          page.getByRole('region', { name: 'Recovered' }),
        ).toBeVisible()
        await fitsAndPasses(page)
        await shot(page, size, theme, `recovered-${name}`)
      }
    })

    test(`the Sale card adds, changes and clears a price at ${size.width}px, ${theme}`, async ({
      page,
    }) => {
      await mockCloset(page, { forSale: true, sales: { l1: null } })
      await open(page, '/admin/closet/l1', size, theme)
      const card = page.getByRole('region', { name: 'Sale' })
      const field = card.getByLabel('Sold for')
      const line = card.getByRole('status')
      const press = (name) => card.getByRole('button', { name })
      const step = async (name) => {
        await fitsAndPasses(page)
        await shot(page, size, theme, `sale-${name}`)
      }
      await expect(line).toHaveText('No price recorded.')
      await expect(card.getByRole('button')).toHaveCount(0)
      await step('noprice')

      await field.fill('45')
      await expect(press('Save price')).toBeVisible()
      if (size.width <= 700) {
        for (const control of await card.locator('input, button').all())
          expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(
            44,
          )
      }
      expect(
        await unringed(page, card.locator('input, button:not(:disabled)')),
      ).toEqual([])
      await field.focus()
      await step('adding')
      await field.press('Enter')
      await expect(line).toHaveText('Price saved.')
      await expect(field).toBeFocused()
      await step('saved')

      await field.fill('0')
      await press('Save price').click()
      await expect(card.getByRole('alert')).toHaveText(
        'Enter more than 0, or leave it empty.',
      )
      await expect(field).toBeFocused()
      await step('zero')
      await field.press('Escape')
      await expect(field).toHaveValue('45.00')

      await field.fill('52.50')
      await press('Save price').click()
      await expect(line).toHaveText('Price saved.')
      await expect(field).toHaveValue('52.50')
      await expect(field).toBeFocused()

      await field.fill('')
      await expect(line).toHaveText('Saving now clears the price ($52.50).')
      await step('emptied')
      await press('Cancel').click()
      await expect(field).toHaveValue('52.50')
      await expect(field).toBeFocused()
      await field.fill('')
      await press('Clear price').click()
      await expect(line).toHaveText('Price cleared.')
      await expect(field).toHaveValue('')
      await expect(field).toBeFocused()
      await step('cleared')
    })

    test(`mark sold, correct the price and undo at ${size.width}px, ${theme}`, async ({
      page,
    }) => {
      await mockCloset(page, { forSale: true })
      await open(page, '/admin/closet/l1', size, theme)
      const markSold = page.getByRole('button', { name: 'Mark sold' })
      const card = page.getByRole('region', { name: 'Sale' })
      const field = card.getByLabel('Sold for')
      const undo = page.getByRole('button', { name: 'Undo' })
      await expect(card).toHaveCount(0)

      await markSold.click()
      await page.getByLabel('Sold for (optional)').fill('45')
      await page.getByLabel('Sold for (optional)').press('Enter')
      await expect(field).toHaveValue('45.00')
      await expect(undo).toBeFocused()
      await fitsAndPasses(page)
      await shot(page, size, theme, 'sale-sold-with-toast')

      await field.fill('40')
      await field.press('Enter')
      await expect(card.getByRole('status')).toHaveText('Price saved.')
      // The toast named the old price.
      await expect(undo).toHaveCount(0)

      // Sold again, this time undone: nothing of the sale is left.
      await mockCloset(page, { forSale: true })
      await open(page, '/admin/closet/l1', size, theme)
      await markSold.click()
      await page.getByLabel('Sold for (optional)').press('Enter')
      await expect(field).toHaveValue('')
      await undo.click()
      await expect(markSold).toBeFocused()
      await expect(card).toHaveCount(0)
      await fitsAndPasses(page)
    })
  }
}
