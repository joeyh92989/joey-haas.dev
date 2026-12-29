import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'
import {
  CLOSET_SANDBOX as copy,
  CLOSET_SANDBOX_PATH as PATH,
} from '../src/content/closetSandbox.js'

const PHONE = { width: 400, height: 800 }
const FLOOR = 44
const { controls, dock } = copy

const today = (page) => page.getByRole('region', { name: copy.result.today })
const day = (page) => page.getByRole('region', { name: controls.heading })
const warmer = (page, label) =>
  page.getByRole('button', { name: controls.warmer(label, 5) })
const occasion = (page, key) =>
  page.getByRole('radio', { name: copy.occasions[key] })
const bike = (page) => page.getByRole('button', { name: controls.byBike })

/** Opens the page and waits for the lazy chunk to draw it. */
async function open(page, openRoute, theme = 'light') {
  const opened = await openRoute(PATH, theme)
  await expect(today(page)).toBeVisible()
  await expect(page.locator('[data-route-loading]')).toHaveCount(0)
  return opened
}

/**
 * Scrolls past the controls' place, so they dock to the bottom edge. A click
 * leaves focus on a control, and the dock still comes closed.
 */
async function dockControls(page) {
  await page.evaluate(() => window.scrollTo(0, 0))
  // Undocked first, or a dock left open would stay open.
  await expect(day(page).locator('button[aria-expanded]')).toHaveCount(0)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(
    day(page).getByRole('button', { name: dock.change }),
  ).toBeVisible()
}

/**
 * 70° to 85°, an event, by bike: the formality rule is loosened and neither
 * layer is needed.
 */
async function hotEventByBike(page) {
  for (let i = 0; i < 6; i += 1) await warmer(page, controls.morning).click()
  for (let i = 0; i < 3; i += 1) await warmer(page, controls.afternoon).click()
  await occasion(page, 'event').check()
  await bike(page).click()
  await expect(page.getByText(copy.loosened.heading).first()).toBeVisible()
  await expect(page.getByText(copy.slotNotNeeded).first()).toBeVisible()
}

test('starts with a picked outfit, and the linen shirt out for a cold morning', async ({
  page,
  openRoute,
}) => {
  const { errors } = await open(page, openRoute)
  await expect(
    today(page)
      .getByRole('list', { name: copy.result.ariaLabel })
      .getByRole('listitem'),
  ).not.toHaveCount(0)
  const linen = page
    .getByRole('listitem')
    .filter({ hasText: 'Linen shirt' })
    .filter({ hasText: copy.mark.ruledOut('season') })
  await expect(linen).toHaveCount(1)
  await expect(linen).toContainText(copy.out.season({ min: 50 }))
  expect(errors).toEqual([])
})

test('a resize while docked keeps the held place at the card’s own height', async ({
  page,
  openRoute,
}) => {
  await page.setViewportSize(PHONE)
  await open(page, openRoute)
  const place = page.getByTestId('day-slot')
  const height = () => place.evaluate((el) => el.getBoundingClientRect().height)
  const natural = await height()
  // The place is held in whole pixels.
  const held = async () => Math.abs((await height()) - natural)
  await dockControls(page)
  expect(await held()).toBeLessThan(1)
  // A phone's URL bar coming or going changes only the height.
  // Added after the page's own listener, so it hears the resize after it.
  await page.evaluate(() => {
    window.__resized = new Promise((done) =>
      window.addEventListener(
        'resize',
        () => requestAnimationFrame(() => requestAnimationFrame(done)),
        { once: true },
      ),
    )
  })
  await page.setViewportSize({ width: PHONE.width, height: 700 })
  await page.evaluate(() => window.__resized)
  await expect(
    day(page).getByRole('button', { name: dock.change }),
  ).toBeVisible()
  expect(await held()).toBeLessThan(1)
})

/** Controls in `scope` under the floor either way; a radio is its label. */
function smallControls(scope) {
  return scope.evaluate((root, floor) => {
    const found = root.querySelectorAll(
      'a[href], button, input, select, textarea, summary, [role="button"]',
    )
    const targets = [...found].map((el) =>
      el.matches('input[type="radio"]') ? el.closest('label') : el,
    )
    const shown = targets.filter((el) => el.getClientRects().length > 0)
    return {
      count: shown.length,
      small: shown
        .map((el) => [el, el.getBoundingClientRect()])
        .filter(([, r]) => r.width < floor || r.height < floor)
        .map(
          ([el, r]) =>
            `${el.getAttribute('aria-label') ?? el.textContent} ${r.width}x${r.height}`,
        ),
    }
  }, FLOOR)
}

const sideways = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )

test('at 400px every control is 44px and nothing scrolls sideways', async ({
  page,
  openRoute,
}) => {
  await page.setViewportSize(PHONE)
  await open(page, openRoute)
  const main = page.locator('main#main')
  const check = async (when, scope, atLeast) => {
    const { count, small } = await smallControls(scope)
    expect(count, `controls found ${when}`).toBeGreaterThanOrEqual(atLeast)
    expect(small, when).toEqual([])
    expect(await sideways(page), `sideways scroll ${when}`).toBe(0)
  }
  // Four steppers, six occasions and the bike chip.
  await check('at the start', main, 11)

  await dockControls(page)
  await check('docked and closed', day(page), 1)

  await day(page).getByRole('button', { name: dock.change }).click()
  await expect(bike(page)).toBeVisible()
  await check('docked and open', day(page), 12)

  await hotEventByBike(page)
  await dockControls(page)
  await check('docked after changes', day(page), 1)
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(day(page).locator('button[aria-expanded]')).toHaveCount(0)
  await check('back at the top, after changes', main, 11)
})

for (const theme of ['light', 'dark']) {
  test(`no axe violations, at the start or changed (${theme})`, async ({
    page,
    openRoute,
  }) => {
    // No colour is caught half-way through a transition.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page, openRoute, theme)
    const violations = async () => {
      const { violations: found } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze()
      return found.map(
        (v) =>
          `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3)}`,
      )
    }
    expect(await violations()).toEqual([])
    await hotEventByBike(page)
    expect(await violations()).toEqual([])
  })
}

test('asks for nothing but the site, /api/auth/me and /api/track', async ({
  page,
  openRoute,
  baseURL,
}) => {
  const requests = []
  page.context().on('request', (request) => requests.push(request.url()))
  page.on('websocket', (socket) => requests.push(socket.url()))
  await page.setViewportSize(PHONE)
  await open(page, openRoute)

  await hotEventByBike(page)
  await warmer(page, controls.morning).click()
  await occasion(page, 'travel').check()
  await dockControls(page)
  await day(page).getByRole('button', { name: dock.change }).click()
  await occasion(page, 'date').check()
  await bike(page).click()
  await page.waitForLoadState('networkidle')

  const site = new URL(baseURL).origin
  const allowed = ['/api/auth/me', '/api/track']
  expect(requests).toContain(`${site}${PATH}`)
  expect(
    requests.filter((address) => {
      const { protocol, origin, pathname } = new URL(address)
      // Inline data is not a request.
      if (protocol === 'data:' || protocol === 'blob:') return false
      if (origin !== site) return true
      return /^\/api(\/|$)/.test(pathname) && !allowed.includes(pathname)
    }),
  ).toEqual([])
})

/** Records every line put into a live region from now on. */
const listen = (page) =>
  page.evaluate(() => {
    window.__said = []
    const live = '[role="status"], [role="alert"], [aria-live]'
    new MutationObserver((records) => {
      for (const record of records) {
        const nodes =
          record.type === 'characterData' ? [record.target] : record.addedNodes
        for (const node of nodes) {
          const el = node.nodeType === 1 ? node : node.parentElement
          if (el?.closest(live)) window.__said.push(node.textContent)
        }
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    })
  })

/** Lines said since the last call, after two frames for a late second one. */
const heard = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => done(window.__said.splice(0))),
        )
      }),
  )

/** Presses `key` until `target` has focus, as a keyboard user would. */
async function tabTo(page, target, key = 'Tab') {
  for (let i = 0; i < 80; i += 1) {
    await page.keyboard.press(key)
    if (await target.evaluateAll(([el]) => el === document.activeElement))
      return
  }
  throw new Error(`${key} never reached ${target}`)
}

test('every control works by keyboard, and each change says one line', async ({
  page,
  openRoute,
}) => {
  await page.setViewportSize(PHONE)
  await open(page, openRoute)
  await listen(page)
  const oneLine = async (pattern) => {
    const said = await heard(page)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(pattern)
    expect(said[0]).toContain('Picked: ')
  }

  await tabTo(page, warmer(page, controls.morning))
  await page.keyboard.press('Enter')
  await expect(day(page)).toContainText(copy.temperature(45))
  await oneLine(/^45° to 60° · Office\. /)
  await page.keyboard.press('Space')
  await oneLine(/^50° to 60° · Office\. /)

  await tabTo(page, occasion(page, 'office'))
  await page.keyboard.press('ArrowRight')
  await expect(occasion(page, 'wfh')).toBeChecked()
  await oneLine(/./)

  await tabTo(page, bike(page))
  await page.keyboard.press('Space')
  await expect(bike(page)).toHaveAttribute('aria-pressed', 'true')
  await oneLine(/./)

  // Docked: a keyboard user's control stays on screen, so the dock is open.
  await page.keyboard.press('End')
  const toggle = day(page).locator('button[aria-expanded]')
  await expect(toggle).toHaveText(dock.done)
  await expect(bike(page)).toBeFocused()
  expect(await heard(page)).toEqual([])

  await page.keyboard.press('Enter')
  await expect(bike(page)).toHaveAttribute('aria-pressed', 'false')
  await oneLine(/./)

  await page.keyboard.press('Escape')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle).toBeFocused()
  await expect(bike(page)).toBeHidden()

  await page.keyboard.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(await heard(page)).toEqual([])
})

for (const [control, pick] of [
  ['the bike chip', (page) => bike(page)],
  ['an occasion', (page) => page.locator('label', { hasText: 'Date' })],
]) {
  test(`a tap on ${control}, then a scroll, docks closed`, async ({
    page,
    openRoute,
  }) => {
    await page.setViewportSize(PHONE)
    await open(page, openRoute)
    await pick(page).click()
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    const toggle = day(page).locator('button[aria-expanded]')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toHaveText(dock.change)
    // Focus was on a control the closed dock hides.
    await expect(toggle).toBeFocused()
    await expect(bike(page)).toBeHidden()
  })
}

/** The longest transition or animation any element asks for, in seconds. */
const longestMotion = (page) =>
  page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll('*')].flatMap((el) => {
        const style = getComputedStyle(el)
        return `${style.transitionDuration},${style.animationDuration}`
          .split(',')
          .map((value) => parseFloat(value) || 0)
      }),
    ),
  )

test('reduced motion stops every transition and animation', async ({
  page,
  openRoute,
}) => {
  await page.setViewportSize(PHONE)
  await open(page, openRoute)
  // Without the setting the chips do fade, so the check below can fail.
  expect(await longestMotion(page)).toBeGreaterThan(0.1)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await hotEventByBike(page)
  await dockControls(page)
  await day(page).getByRole('button', { name: dock.change }).click()
  expect(await longestMotion(page)).toBeLessThan(0.001)
  await expect
    .poll(() => page.evaluate(() => document.getAnimations().length))
    .toBe(0)
})
