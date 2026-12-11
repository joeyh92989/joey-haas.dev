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
      'By colour',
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

  it('says the in-between pieces are not listed when nothing overlaps', async () => {
    serve(() => body())
    renderPage()
    const ladder = await screen.findByRole('list', {
      name: 'Cost per wear, lowest first',
    })
    expect(
      within(ladder).getByText('the pieces in between are not listed'),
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
      within(list).getByText('Mid layer for office, mornings 35 to 49°F'),
    ).toBeInTheDocument()
    expect(
      within(list).getByText(
        '“fits office” cut the most: 5 pieces. Relaxed on 6.',
      ),
    ).toBeInTheDocument()
    expect(
      within(list).getByText('Accessory for date, mornings under 35°F'),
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
    const color = screen.getByRole('list', { name: 'Active pieces by colour' })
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
})
