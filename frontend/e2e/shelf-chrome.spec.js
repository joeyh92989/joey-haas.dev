import { test, expect } from './fixtures.js'

// The shelf's chrome (#470, #473, #474) against the fixture snapshot: the
// owner is named, the first game is within one screen of the search box with
// no filter open, the Filters button is a real disclosure, and the comics
// cards in a row share a height and a lane position.
test.skip(!!process.env.E2E_BASE_URL, 'fixture snapshot only')

const WIDTHS = [390, 1440]

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
      await page.setViewportSize({ width, height: 900 })
    })

    test('the first game is within one screen of the search, filters closed', async ({
      page,
      openRoute,
    }) => {
      await openRoute('/shelf/games')
      const search = page.locator('#shelf-search')
      await expect(search).toBeVisible()
      await expect(page.locator('.poster-card').first()).toBeVisible()
      const gap = await page.evaluate(() => {
        const field = document
          .querySelector('#shelf-search')
          .getBoundingClientRect()
        const card = document
          .querySelector('.poster-card')
          .getBoundingClientRect()
        return card.top - field.bottom
      })
      expect(gap).toBeLessThan(900)
      const button = page.getByRole('button', { name: /^Filters/ })
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByRole('group', { name: 'Status' })).toBeHidden()
    })

    test('a search shows its count right under the box', async ({
      page,
      openRoute,
    }) => {
      await openRoute('/shelf/games')
      await page.locator('#shelf-search').fill('lantern')
      const count = page.locator('.resultbar strong')
      await expect(count).toContainText(' of ')
      const { field, bar, card } = await page.evaluate(() => ({
        field: document.querySelector('#shelf-search').getBoundingClientRect()
          .bottom,
        bar: document.querySelector('.resultbar').getBoundingClientRect().top,
        card: document.querySelector('.poster-card').getBoundingClientRect()
          .top,
      }))
      expect(bar - field).toBeLessThan(120)
      expect(card).toBeGreaterThan(bar)
    })

    test('the Filters button is a 44px disclosure that opens the chips', async ({
      page,
      openRoute,
    }) => {
      await openRoute('/shelf/games')
      const button = page.getByRole('button', { name: /^Filters/ })
      const box = await button.boundingBox()
      expect(box.height).toBeGreaterThanOrEqual(43.5)
      await button.focus()
      await page.keyboard.press('Enter')
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByRole('group', { name: 'Status' })).toBeVisible()
      await page.keyboard.press('Space')
      await expect(button).toHaveAttribute('aria-expanded', 'false')
    })

    test('names the owner on a list, an item and the Daily game', async ({
      page,
      openRoute,
    }) => {
      for (const path of ['/shelf/games', '/shelf/comics', '/daily']) {
        await openRoute(path)
        await expect(page.getByText('Joey Haas’s shelf').first()).toBeVisible()
        await expect(
          page.getByRole('link', { name: 'Part of joey-haas.dev' }).first(),
        ).toHaveAttribute('href', '/')
      }
    })

    test('comics cards in a row share a height and a lane position', async ({
      page,
      openRoute,
    }) => {
      await openRoute('/shelf/comics')
      await expect(page.locator('.poster-card').first()).toBeVisible()
      const rows = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('.poster-card')]
        const byRow = new Map()
        for (const card of cards) {
          const top = Math.round(card.getBoundingClientRect().top)
          const lanes = card.querySelector('.comic-card-run > :nth-child(2)')
          const row = byRow.get(top) ?? []
          row.push({
            height: Math.round(card.getBoundingClientRect().height),
            lanes: lanes
              ? Math.round(
                  lanes.getBoundingClientRect().top -
                    card.getBoundingClientRect().top,
                )
              : null,
          })
          byRow.set(top, row)
        }
        return [...byRow.values()]
      })
      for (const row of rows) {
        expect(new Set(row.map((card) => card.height)).size).toBe(1)
        const lanes = row.map((card) => card.lanes).filter((n) => n !== null)
        expect(new Set(lanes).size).toBeLessThanOrEqual(1)
      }
    })
  })
}

// #756: switching between the cards and the 3D view keeps the filters, the
// sort and the search in the URL and in the controls, and the toolbar stays
// where it was in the viewport (within 4 px), both ways.
test.describe('switching between cards and 3D', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'sizes are set here')
    await page.setViewportSize({ width: 1280, height: 900 })
  })

  const toolbarTop = (page) =>
    page.evaluate(
      () =>
        document.querySelector('[data-shelf-toolbar]').getBoundingClientRect()
          .top,
    )

  async function expectCarried(page) {
    const params = new URL(page.url()).searchParams
    expect(params.get('q')).toBe('fixture')
    expect(params.get('status')).toBe('backlog')
    expect(params.get('sort')).toBe('title')
    expect(params.get('dir')).toBe('asc')
    await expect(page.locator('#shelf-search')).toHaveValue('fixture')
    await expect(page.getByRole('combobox', { name: /sort/i })).toHaveValue(
      'title',
    )
    await page.getByRole('button', { name: /^Filters/ }).click()
    await expect(
      page
        .getByRole('group', { name: 'Status' })
        .getByRole('button', { name: /^Backlog/ }),
    ).toHaveAttribute('aria-pressed', 'true')
  }

  test('keeps the filters, sort, search and the toolbar offset both ways', async ({
    page,
    openRoute,
  }) => {
    const { errors } = await openRoute('/shelf/games')
    await expect(page.locator('.poster-card').first()).toBeVisible()
    await page.locator('#shelf-search').fill('fixture')
    await page.getByRole('button', { name: /^Filters/ }).click()
    await page
      .getByRole('group', { name: 'Status' })
      .getByRole('button', { name: /^Backlog/ })
      .click()
    await page.getByRole('combobox', { name: /sort/i }).selectOption('title')
    await page.getByRole('button', { name: /^Filters/ }).click()
    await expect(page).toHaveURL(/status=backlog/)

    // Put the toolbar 150 px from the top, as if the visitor had scrolled to it
    // (the fixture's 3D page is short, so it cannot scroll much further).
    await page.evaluate(() => {
      const bar = document.querySelector('[data-shelf-toolbar]')
      window.scrollBy(0, bar.getBoundingClientRect().top - 150)
    })
    const before = await toolbarTop(page)

    await page.getByRole('link', { name: '3D', exact: true }).click()
    await expect(page).toHaveURL(/\/shelf\/3d/)
    await expect(page.locator('[data-shelf-toolbar]')).toBeVisible()
    await expect
      .poll(async () => Math.abs((await toolbarTop(page)) - before))
      .toBeLessThanOrEqual(4)
    await expectCarried(page)
    await page.getByRole('button', { name: /^Filters/ }).click()

    const mid = await toolbarTop(page)
    await page.getByRole('link', { name: /^Cards view/ }).click()
    await expect(page).toHaveURL(/\/shelf\/games/)
    await expect(page.locator('.poster-card').first()).toBeVisible()
    await expect
      .poll(async () => Math.abs((await toolbarTop(page)) - mid))
      .toBeLessThanOrEqual(4)
    await expectCarried(page)
    expect(errors).toEqual([])
  })
})
