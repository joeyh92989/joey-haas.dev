import '@testing-library/jest-dom'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminClosetInsights from './AdminClosetInsights.jsx'

const json = (body, status = 200) => ({
  ok: status === 200,
  status,
  json: async () => body,
})

function row(id, name, category, price, wears) {
  return {
    id,
    name,
    category,
    primary_color: 'navy',
    price,
    wears,
    per_wear: (Number(price) / wears).toFixed(2),
  }
}

const SHIRT = row('g1', 'Navy oxford shirt', 'top', '48.00', 96)
const CHINOS = row('g2', 'Grey chinos', 'bottom', '60.00', 30)
const COAT = row('g3', 'Wool overcoat', 'outer', '180.00', 2)
const SCARF = row('g4', 'Beige scarf', 'accessory', '40.00', 2)

/** A full body; `overrides` replace whole blocks. */
function body(overrides = {}) {
  return {
    window: 30,
    as_of: '2026-12-11',
    cost_per_wear: {
      best: [SHIRT, CHINOS],
      worst: [COAT, SCARF],
      priced: 4,
      unpriced: 3,
    },
    rotation: { worn: 31, active: 64, ratio: 0.484 },
    distribution: {
      by_category: [
        { key: 'top', count: 22 },
        { key: 'unknown', count: 1 },
      ],
      by_color: [
        { key: 'navy', count: 13 },
        { key: 'unknown', count: 2 },
      ],
    },
    worn: {
      most: [
        { id: 'g2', name: 'Grey chinos', category: 'bottom', wears_365: 58 },
        { id: 'g1', name: 'Navy oxford shirt', category: 'top', wears_365: 41 },
      ],
      least: [
        { id: 'g3', name: 'Wool overcoat', category: 'outer', wears_365: 0 },
        { id: 'g4', name: 'Beige scarf', category: 'accessory', wears_365: 1 },
      ],
    },
    unworn: { value: '412.5', priced: 5, unpriced: 9 },
    gaps: {
      plans_read: 26,
      plans_skipped: 4,
      rows: [
        {
          slot: 'mid',
          occasion: 'office',
          band: '35-49',
          count: 7,
          top_stage: { rule: 'formality', removed: 5 },
          relaxed: 6,
        },
        {
          slot: 'accessory',
          occasion: 'date',
          band: 'under 35',
          count: 1,
          top_stage: null,
          relaxed: 0,
        },
      ],
    },
    ...overrides,
  }
}

function renderPage(path = '/admin/closet/insights') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/admin/closet/insights"
          element={<AdminClosetInsights />}
        />
      </Routes>
    </MemoryRouter>,
  )
}

/** Answers every read with `make(url)`. */
function serve(make) {
  const fetchMock = vi.fn(async (url) => json(make(String(url))))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const card = (name) => screen.getByRole('region', { name })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AdminClosetInsights', () => {
  it('draws every section from a full body', async () => {
    serve(() => body())
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'Closet insights', level: 1 }),
    ).toBeInTheDocument()
    for (const name of [
      'Rotation',
      'Unworn value',
      'Cost per wear',
      'Most worn',
      'Least worn',
      'Gaps',
      'By category',
      'By color',
    ]) {
      expect(card(name)).toBeInTheDocument()
    }
    expect(within(card('Rotation')).getByText('48%')).toBeInTheDocument()
    expect(
      within(card('Rotation')).getByText('31 of 64 pieces worn'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Review' })).toHaveAttribute(
      'href',
      '/admin/closet/review',
    )
  })

  it('shows money strings as dollars and cents', async () => {
    serve(() => body())
    renderPage()
    expect(await screen.findByText('$412.50')).toBeInTheDocument()
    const ladder = screen.getByRole('list', {
      name: 'Cost per wear, lowest first',
    })
    expect(within(ladder).getByText('$0.50')).toBeInTheDocument()
    expect(
      within(ladder).getByText('Top, $48.00 over 96 wears'),
    ).toBeInTheDocument()
  })

  it('lists a piece once in the ladder when best and worst overlap', async () => {
    serve(() =>
      body({
        cost_per_wear: {
          best: [SHIRT, CHINOS, COAT],
          worst: [COAT, CHINOS, SCARF],
          priced: 4,
          unpriced: 0,
        },
      }),
    )
    renderPage()
    const ladder = await screen.findByRole('list', {
      name: 'Cost per wear, lowest first',
    })
    const names = within(ladder)
      .getAllByRole('link')
      .map((link) => link.textContent)
    // Lowest cost per wear first, each piece once.
    expect(names).toEqual([
      'Navy oxford shirt',
      'Grey chinos',
      'Beige scarf',
      'Wool overcoat',
    ])
    expect(within(ladder).queryByText(/in between/)).not.toBeInTheDocument()
  })

  it('shows no break when every priced piece is in the ladder', async () => {
    // priced 4, and best + worst hold all four.
    serve(() => body())
    renderPage()
    const ladder = await screen.findByRole('list', {
      name: 'Cost per wear, lowest first',
    })
    expect(within(ladder).queryByText(/in between/)).not.toBeInTheDocument()
    expect(within(ladder).queryByText('Lowest')).not.toBeInTheDocument()
    const names = within(ladder)
      .getAllByRole('link')
      .map((link) => link.textContent)
    expect(names).toEqual([
      'Navy oxford shirt',
      'Grey chinos',
      'Beige scarf',
      'Wool overcoat',
    ])
  })

  it('breaks the ladder when the middle is not listed', async () => {
    serve(() =>
      body({
        cost_per_wear: {
          best: [SHIRT, CHINOS],
          worst: [COAT, SCARF],
          priced: 20,
          unpriced: 0,
        },
      }),
    )
    renderPage()
    const ladder = await screen.findByRole('list', {
      name: 'Cost per wear, lowest first',
    })
    const items = within(ladder)
      .getAllByRole('listitem')
      .map((item) => item.textContent)
    expect(items[0]).toBe('Lowest')
    expect(items.some((text) => text.includes('in between'))).toBe(true)
    expect(items).toContain('Highest')
    expect(
      within(ladder).getByText('the pieces in between are not listed'),
    ).toBeVisible()
  })

  it('keeps the break when best and worst tie on a piece but more are priced', async () => {
    serve(() =>
      body({
        cost_per_wear: {
          best: [SHIRT, CHINOS, SCARF],
          worst: [SCARF, COAT],
          priced: 9,
          unpriced: 0,
        },
      }),
    )
    renderPage()
    const ladder = await screen.findByRole('list', {
      name: 'Cost per wear, lowest first',
    })
    expect(
      within(ladder).getByText('the pieces in between are not listed'),
    ).toBeInTheDocument()
    // The shared piece is listed once.
    expect(
      within(ladder).getAllByRole('link', { name: 'Beige scarf' }),
    ).toHaveLength(1)
  })

  it('says no priced piece has been worn when only unworn pieces have a price', async () => {
    serve(() =>
      body({
        cost_per_wear: { best: [], worst: [], priced: 0, unpriced: 6 },
        unworn: { value: '120.00', priced: 3, unpriced: 2 },
      }),
    )
    renderPage()
    await screen.findByText('48%')
    expect(
      within(card('Cost per wear')).getByText(
        'No priced piece has been worn yet.',
      ),
    ).toBeInTheDocument()
    expect(
      within(card('Cost per wear')).queryByText('No piece has a price yet.'),
    ).toBeNull()
    expect(
      within(card('Unworn value')).getByText('$120.00'),
    ).toBeInTheDocument()
  })

  it('counts worn pieces with no price', async () => {
    serve(() => body())
    renderPage()
    expect(
      await screen.findByText('3 worn pieces have no price'),
    ).toBeInTheDocument()
  })

  it('links rows to the garment', async () => {
    serve(() => body())
    renderPage()
    const most = await screen.findByRole('list', {
      name: 'Most worn, wears in 365 days',
    })
    expect(
      within(most).getByRole('link', { name: 'Grey chinos' }),
    ).toHaveAttribute('href', '/admin/closet/g2')
    const ladder = screen.getByRole('list', {
      name: 'Cost per wear, lowest first',
    })
    expect(
      within(ladder).getByRole('link', { name: 'Wool overcoat' }),
    ).toHaveAttribute('href', '/admin/closet/g3')
    const least = screen.getByRole('list', {
      name: 'Least worn, wears in 365 days',
    })
    expect(
      within(least).getByRole('link', { name: 'Beige scarf' }),
    ).toHaveAttribute('href', '/admin/closet/g4')
  })

  it('draws no bars for least worn', async () => {
    serve(() => body())
    renderPage()
    const least = await screen.findByRole('list', {
      name: 'Least worn, wears in 365 days',
    })
    expect(least.querySelector('.bar-list-fill')).toBeNull()
    expect(within(least).getByText('0 wears')).toBeInTheDocument()
    expect(within(least).getByText('1 wear')).toBeInTheDocument()
    const most = screen.getByRole('list', {
      name: 'Most worn, wears in 365 days',
    })
    expect(most.querySelector('.bar-list-fill')).not.toBeNull()
  })

  it('reads a window of 90 days from the URL and the toggle refetches it', async () => {
    const fetchMock = serve((url) =>
      url.includes('window=90')
        ? body({ window: 90, rotation: { worn: 47, active: 64, ratio: 0.734 } })
        : body(),
    )
    renderPage()
    expect(await screen.findByText('48%')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toContain(
      '/api/closet/insights?window=30',
    )
    const gapsBefore = card('Gaps').textContent
    const costBefore = card('Cost per wear').textContent

    fireEvent.click(screen.getByRole('button', { name: '90 days' }))
    expect(await screen.findByText('73%')).toBeInTheDocument()
    expect(fetchMock.mock.calls.at(-1)[0]).toContain('window=90')
    expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(card('Rotation')).toHaveTextContent('last 90 days')
    expect(card('Gaps').textContent).toBe(gapsBefore)
    expect(card('Cost per wear').textContent).toBe(costBefore)
  })

  it('starts on 90 days when the URL says so', async () => {
    const fetchMock = serve(() => body({ window: 90 }))
    renderPage('/admin/closet/insights?window=90')
    await screen.findByText('48%')
    expect(fetchMock.mock.calls[0][0]).toContain('window=90')
  })

  it('says no piece has a price, with a link to the closet', async () => {
    serve(() =>
      body({
        cost_per_wear: { best: [], worst: [], priced: 0, unpriced: 20 },
        unworn: { value: '0.00', priced: 0, unpriced: 14 },
      }),
    )
    renderPage()
    await screen.findByText('48%')
    for (const name of ['Cost per wear', 'Unworn value']) {
      expect(
        within(card(name)).getByText('No piece has a price yet.'),
      ).toBeInTheDocument()
      expect(
        within(card(name)).getByRole('link', { name: 'Open the closet' }),
      ).toHaveAttribute('href', '/admin/closet')
    }
  })

  it('says there are no plans to read, with a link to Today', async () => {
    serve(() => body({ gaps: { plans_read: 0, plans_skipped: 0, rows: [] } }))
    renderPage()
    await screen.findByText('48%')
    const gaps = card('Gaps')
    expect(within(gaps).getByText('No plans to read yet.')).toBeInTheDocument()
    expect(
      within(gaps).getByRole('link', { name: 'Open Today' }),
    ).toHaveAttribute('href', '/admin/closet/today')
  })

  it('shows one empty state for an empty closet', async () => {
    serve(() => body({ rotation: { worn: 0, active: 0, ratio: 0 } }))
    renderPage()
    expect(await screen.findByText('No active pieces yet.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Rotation' })).toBeNull()
  })

  it('words a gap with the funnel rule, and a gap no rule cut', async () => {
    serve(() => body())
    renderPage()
    const list = await screen.findByRole('list', {
      name: 'Slots that ran short',
    })
    expect(
      within(list).getByText('Mid layer for Office, mornings 35 to 49°F'),
    ).toBeInTheDocument()
    expect(
      within(list).getByText(
        '“fits Office” cut the most: about 5 pieces a plan. Relaxed on 6 of 7.',
      ),
    ).toBeInTheDocument()
    expect(
      within(list).getByText('Accessory for Date, mornings under 35°F'),
    ).toBeInTheDocument()
    expect(
      within(list).getByText(
        'No rule cut pieces: few in the closet for this slot.',
      ),
    ).toBeInTheDocument()
    expect(
      within(card('Gaps')).getByText(
        'A gap means few pieces passed the day’s rules for that slot. It does not mean something must be bought.',
      ),
    ).toBeInTheDocument()
  })

  it('notes plans that were left out', async () => {
    serve(() => body())
    renderPage()
    expect(
      await screen.findByText('Read 26 plans; 4 older ones had no funnel'),
    ).toBeInTheDocument()
  })

  it('reads "unknown" as Not set', async () => {
    serve(() => body())
    renderPage()
    await screen.findByText('48%')
    const category = screen.getByRole('list', {
      name: 'Active pieces by category',
    })
    expect(within(category).getByText('Not set')).toBeInTheDocument()
    const color = screen.getByRole('list', { name: 'Active pieces by color' })
    expect(within(color).getByText('Not set')).toBeInTheDocument()
    expect(within(color).queryByText('unknown')).toBeNull()
  })

  it('offers Try again when the read fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 500))
      .mockResolvedValue(json(body()))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    expect(
      await screen.findByText('The insights couldn’t be read.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByText('48%')).toBeInTheDocument())
  })

  it('shows the session-ended alert without Try again on a 403', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 403)))
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent(/session/i)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('ignores a 30 day answer that lands after the toggle moved on', async () => {
    const pending = []
    const fetchMock = vi.fn((url) => {
      if (fetchMock.mock.calls.length === 1)
        return Promise.resolve(
          json(
            body({
              window: 90,
              rotation: { worn: 47, active: 64, ratio: 0.734 },
            }),
          ),
        )
      return new Promise((resolve) =>
        pending.push({ url: String(url), resolve }),
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage('/admin/closet/insights?window=90')
    expect(await screen.findByText('73%')).toBeInTheDocument()
    const page = screen.getByRole('heading', { level: 1 }).closest('section')
    expect(page).toHaveAttribute('aria-busy', 'false')

    fireEvent.click(screen.getByRole('button', { name: '30 days' }))
    await waitFor(() => expect(pending).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: '90 days' }))
    await waitFor(() => expect(pending).toHaveLength(2))
    // A refetch is in flight: the page is busy, and the old rotation stays.
    expect(page).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('73%')).toBeInTheDocument()
    expect(pending.map((p) => p.url.slice(-9))).toEqual([
      'window=30',
      'window=90',
    ])

    pending[1].resolve(
      json(
        body({ window: 90, rotation: { worn: 50, active: 64, ratio: 0.781 } }),
      ),
    )
    expect(await screen.findByText('78%')).toBeInTheDocument()
    expect(page).toHaveAttribute('aria-busy', 'false')
    // The 30 day answer arrives last and must not replace it.
    pending[0].resolve(json(body()))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.getByText('78%')).toBeInTheDocument()
    expect(screen.queryByText('48%')).toBeNull()
  })

  it('draws a swatch only for a known color', async () => {
    serve(() => body())
    renderPage()
    await screen.findByText('48%')
    const color = screen.getByRole('list', { name: 'Active pieces by color' })
    const [navy, unknown] = within(color).getAllByRole('listitem')
    expect(navy.querySelector('[style*="--gc-navy"]')).not.toBeNull()
    expect(unknown.querySelector('[style*="--gc"]')).toBeNull()
  })

  it('writes the rotation figure once', async () => {
    serve(() => body())
    renderPage()
    await screen.findByText('48%')
    expect(within(card('Rotation')).queryByText('48')).toBeNull()
  })
})

/** A `recovered` block as the API sends it: money as strings. */
function recovered(overrides = {}) {
  return {
    sales: 9,
    unpriced: 2,
    recovered: '412.00',
    paired: 4,
    sold_for: '268.00',
    paid_for: '540.00',
    ...overrides,
  }
}

/** No sale has both prices. */
const UNPAIRED = { paired: 0, sold_for: null, paid_for: null }

describe('AdminClosetInsights, the Recovered card', () => {
  async function draw(overrides) {
    serve(() => body(overrides))
    renderPage()
    await screen.findByText('48%')
  }

  const inCard = () => within(card('Recovered'))

  /** The ledger's rows, each as "label value". */
  const ledger = () =>
    within(screen.getByRole('list', { name: 'Sales and what they recovered' }))
      .getAllByRole('listitem')
      .map((item) =>
        [...item.children].map((part) => part.textContent).join(' '),
      )

  it('is the last card on the page, all time', async () => {
    await draw({ recovered: recovered() })
    expect(screen.getAllByRole('region').at(-1)).toBe(card('Recovered'))
    expect(inCard().getByText('all time')).toBeInTheDocument()
  })

  it('draws no card with no sales', async () => {
    await draw({
      recovered: recovered({
        ...UNPAIRED,
        sales: 0,
        unpriced: 0,
        recovered: '0.00',
      }),
    })
    expect(screen.queryByRole('region', { name: 'Recovered' })).toBeNull()
  })

  it('draws the page with no card from a body without the block', async () => {
    await draw()
    expect(card('By color')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Recovered' })).toBeNull()
  })

  it.each([
    [1, '1 sale, none with a price.'],
    [2, '2 sales, none with a price.'],
  ])('says so when %i sales all have no price', async (sales, sentence) => {
    await draw({
      recovered: recovered({
        ...UNPAIRED,
        sales,
        unpriced: sales,
        recovered: '0.00',
      }),
    })
    expect(inCard().getByText(sentence)).toBeInTheDocument()
    expect(
      inCard().getByText('A price can be added on a sold piece’s page.'),
    ).toBeInTheDocument()
    expect(inCard().queryByRole('list')).toBeNull()
  })

  it('counts the sales and the money in a ledger', async () => {
    await draw({ recovered: recovered() })
    expect(ledger()).toEqual([
      'Sales 9',
      'With a price 7',
      'With no price 2',
      'Recovered $412.00',
    ])
  })

  it('marks the thousands in the counts', async () => {
    await draw({
      recovered: recovered({ sales: 2500, unpriced: 1200, paired: 1100 }),
    })
    expect(ledger()).toEqual([
      'Sales 2,500',
      'With a price 1,300',
      'With no price 1,200',
      'Recovered $412.00',
    ])
    expect(card('Recovered')).toHaveTextContent(
      '1,100 of 2,500 sales have both prices',
    )
  })

  it('leaves out With no price and the bars when there is nothing for them', async () => {
    await draw({
      recovered: recovered({
        ...UNPAIRED,
        sales: 3,
        unpriced: 0,
        recovered: '60.00',
      }),
    })
    expect(ledger()).toEqual(['Sales 3', 'With a price 3', 'Recovered $60.00'])
    expect(card('Recovered')).not.toHaveTextContent(/both prices|Sold for|Paid/)
  })

  it.each([
    [
      { sales: 9, paired: 4 },
      '4 of 9 sales have both prices: $268.00 back on $540.00 paid.',
    ],
    [
      { sales: 3, paired: 1 },
      '1 of 3 sales has both prices: $268.00 back on $540.00 paid.',
    ],
    [
      { sales: 5, unpriced: 0, paired: 5 },
      'All 5 sales have both prices: $268.00 back on $540.00 paid.',
    ],
    [
      { sales: 1, unpriced: 0, paired: 1 },
      'This sale has both prices: $268.00 back on $540.00 paid.',
    ],
  ])('says how many sales the bars cover: %o', async (counts, sentence) => {
    await draw({ recovered: recovered(counts) })
    expect(inCard().getByText(sentence)).toBeInTheDocument()
  })

  it.each([
    ['268.00', '540.00', ['50%', '100%']],
    ['300.00', '150.00', ['100%', '50%']],
    ['1.00', '500.00', ['2%', '100%']],
  ])(
    'draws %s sold and %s paid on the larger scale, hidden from a screen reader',
    async (sold_for, paid_for, widths) => {
      await draw({ recovered: recovered({ sold_for, paid_for }) })
      const bars = card('Recovered').querySelector('ul[aria-hidden="true"]')
      expect(
        [...bars.querySelectorAll('[style]')].map((fill) => fill.style.width),
      ).toEqual(widths)
      expect([...bars.children].map((item) => item.textContent)).toEqual([
        `Sold for$${sold_for}`,
        `Paid$${paid_for}`,
      ])
    },
  )

  it('sits under the empty state when no piece is active', async () => {
    serve(() =>
      body({
        rotation: { worn: 0, active: 0, ratio: 0 },
        recovered: recovered(),
      }),
    )
    renderPage()
    const empty = await screen.findByText('No active pieces yet.')
    expect(screen.queryByRole('region', { name: 'Rotation' })).toBeNull()
    expect(
      empty.compareDocumentPosition(card('Recovered')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})
