import { test, expect } from './fixtures.js'

// Prose pages (#531): no sideways scroll from a 320px phone to a 1440px
// desktop on any of them.

const ROUTES = ['/about', '/projects', '/now', '/colophon']

for (const path of ROUTES) {
  for (const width of [320, 390, 1280, 1440]) {
    for (const theme of ['light', 'dark']) {
      test(`${path} does not scroll sideways at ${width}px (${theme})`, async ({
        page,
        openRoute,
      }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
        await page.setViewportSize({ width, height: 900 })
        await openRoute(path, theme)
        await expect(page.locator('h1').first()).toBeVisible()
        const { scroll, inner, wide } = await page.evaluate(() => {
          const inner = window.innerWidth
          // A code block scrolls inside its own `pre`: what it holds may run
          // past the edge without widening the page.
          const clipped = (el) => {
            for (let up = el.parentElement; up; up = up.parentElement) {
              const x = getComputedStyle(up).overflowX
              if (x === 'auto' || x === 'scroll') return true
            }
            return false
          }
          const wide = [...document.querySelectorAll('body *')]
            .filter(
              (el) =>
                el.getBoundingClientRect().right > inner + 0.5 && !clipped(el),
            )
            .slice(0, 5)
            .map((el) => `${el.tagName.toLowerCase()}.${el.className}`)
          return { scroll: document.documentElement.scrollWidth, inner, wide }
        })
        // Name the elements past the edge, so a failure points at the cause.
        expect(wide).toEqual([])
        expect(scroll).toBeLessThanOrEqual(inner)
      })
    }
  }
}

// A pixel diff, not a computed style: the first link on each page, with a
// margin around it for a ring drawn outside the box, focused and not.
test('prose page links paint a focus ring', async ({
  page,
  openRoute,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keyboard focus')
  for (const path of ['/projects', '/about']) {
    await openRoute(path, 'light')
    const target = page.locator('main a').first()
    await page.mouse.move(0, 0)
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    const clip = {
      x: Math.max(box.x - 6, 0),
      y: Math.max(box.y - 6, 0),
      width: box.width + 12,
      height: box.height + 12,
    }
    const before = await page.screenshot({ clip })
    await target.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
    const after = await page.screenshot({ clip })
    expect(Buffer.compare(before, after), path).not.toBe(0)
  }
})
