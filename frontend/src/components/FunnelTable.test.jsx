import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { funnelTable } from '../lib/closet.js'
import { LITERAL_FUNNEL } from '../testing/funnelFixture.js'
import FunnelPanel, { FunnelTable } from './FunnelTable.jsx'

const plan = { occasion: 'office', funnel: LITERAL_FUNNEL }

/** The cells of a row, by its row header text. */
function rowCells(name) {
  const header = screen.getByRole('rowheader', { name })
  return within(header.closest('tr'))
    .getAllByRole('cell')
    .map((c) => c.textContent)
}

describe('funnelTable', () => {
  it('is null without a funnel', () => {
    expect(funnelTable({})).toBeNull()
    expect(funnelTable(null)).toBeNull()
    expect(funnelTable({ funnel: null })).toBeNull()
  })

  it('lists the slots, then the rows in rule order, relaxed steps, the pool', () => {
    const t = funnelTable(plan)
    // The outfit board's order (Outer first), not the category chips'.
    expect(t.slots.map((s) => s.key)).toEqual([
      'outer',
      'mid',
      'top',
      'bottom',
      'shoes',
    ])
    expect(t.rows.map((r) => `${r.kind}:${r.key}`)).toEqual([
      'total:total',
      'stage:turned_down',
      'stage:laundry',
      'stage:held',
      'stage:season',
      'stage:formality',
      'stage:tagged',
      'stage:bike',
      'stage:repeat',
      'relaxed:formality',
      'relaxed:untagged',
      'pool:pool',
    ])
    expect(t.summary).toEqual({ slots: 5, relaxed: ['Outer', 'Mid'] })
  })

  it('gives every cell its number, and null where a rule does not apply', () => {
    const t = funnelTable(plan)
    const counts = (kind, key) =>
      t.rows
        .find((r) => r.kind === kind && r.key === key)
        .cells.map((c) => (c ? c.count : null))
    // outer, mid, top, bottom, shoes
    expect(counts('total', 'total')).toEqual([3, 2, 13, 7, 3])
    expect(counts('stage', 'turned_down')).toEqual([3, 2, 12, 7, 3])
    expect(counts('stage', 'laundry')).toEqual([3, 2, 12, 7, 3])
    expect(counts('stage', 'held')).toEqual([null, null, 11, null, null])
    expect(counts('stage', 'season')).toEqual([3, 2, 10, 6, 3])
    expect(counts('stage', 'formality')).toEqual([3, 1, 8, 6, 3])
    expect(counts('stage', 'tagged')).toEqual([2, 1, 7, 5, 3])
    expect(counts('stage', 'bike')).toEqual([1, 1, 7, 4, 2])
    expect(counts('stage', 'repeat')).toEqual([null, null, 6, null, null])
    expect(counts('relaxed', 'formality')).toEqual([null, 2, null, null, null])
    expect(counts('relaxed', 'untagged')).toEqual([2, null, null, null, null])
    expect(counts('pool', 'pool')).toEqual([2, 2, 6, 4, 2])
  })

  it('shows the laundry row and its cuts add up with a hamper piece', () => {
    const hamper = {
      funnel: {
        top: {
          total: 14,
          stages: [
            { rule: 'turned_down', count: 13 },
            { rule: 'laundry', count: 12 },
            { rule: 'held', count: 11 },
          ],
          relaxed: [],
          pool: 11,
          short: false,
        },
      },
    }
    const t = funnelTable(hamper)
    const row = (key) => t.rows.find((r) => r.key === key && r.kind === 'stage')
    expect(row('laundry').cells[0]).toEqual({ count: 12, cut: 1 })
    const cuts = ['turned_down', 'laundry', 'held'].map(
      (k) => row(k).cells[0].cut,
    )
    expect(cuts).toEqual([1, 1, 1])
    expect(14 - cuts.reduce((a, b) => a + b)).toBe(11)
  })

  it('counts what each rule removed against the stage before it', () => {
    const t = funnelTable(plan)
    const row = (key) => t.rows.find((r) => r.key === key && r.kind === 'stage')
    expect(row('turned_down').cells[2].cut).toBe(1) // 13 to 12
    expect(row('held').cells[2].cut).toBe(1) // 12 to 11
    expect(row('season').cells[3].cut).toBe(1) // 7 to 6
    expect(row('formality').cells[0].cut).toBe(0) // 3 to 3
    expect(row('bike').cells[0].cut).toBe(1) // 2 to 1
  })

  it('marks short slots and fixed slots', () => {
    const t = funnelTable({
      funnel: {
        ...LITERAL_FUNNEL,
        top: {
          total: 0,
          stages: [],
          relaxed: [],
          pool: 0,
          short: false,
          fixed: 'lock',
        },
      },
    })
    expect(t.slots.find((s) => s.key === 'top').fixed).toBe('lock')
    expect(t.slots.filter((s) => s.short).map((s) => s.key)).toEqual([
      'outer',
      'mid',
      'shoes',
    ])
    const pool = t.rows.at(-1).cells
    expect(pool[2]).toEqual({ fixed: 'lock' })
    expect(t.rows[0].cells[2]).toBeNull()
  })
})

describe('FunnelTable', () => {
  it('renders nothing without a funnel', () => {
    const { container } = render(<FunnelTable funnel={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('is a real table with a caption and scoped headers', () => {
    render(<FunnelTable funnel={LITERAL_FUNNEL} occasion="office" />)
    expect(
      screen.getByRole('table', {
        name: 'Pieces left in each slot after each rule',
      }),
    ).toBeInTheDocument()
    const cols = screen.getAllByRole('columnheader')
    expect(cols.map((c) => c.getAttribute('scope'))).toEqual(
      cols.map(() => 'col'),
    )
    expect(cols.slice(1).map((c) => c.textContent)).toEqual([
      'Outer',
      'Mid',
      'Top',
      'Bottom',
      'Shoes',
    ])
    for (const h of screen.getAllByRole('rowheader'))
      expect(h).toHaveAttribute('scope', 'row')
  })

  it('keeps the Rule column in view when the table scrolls', () => {
    render(<FunnelTable funnel={LITERAL_FUNNEL} occasion="office" />)
    for (const h of screen.getAllByRole('rowheader'))
      expect(h.className).toContain('sticky')
  })

  it('scrolls in a labelled region a keyboard can reach', () => {
    render(<FunnelTable funnel={LITERAL_FUNNEL} occasion="office" />)
    const region = screen.getByRole('region', {
      name: adminCopy.closetToday.funnel.region,
    })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(within(region).getByRole('table')).toBeInTheDocument()
  })

  it('shows the numbers from the fixture, with the rule words and notes', () => {
    render(<FunnelTable funnel={LITERAL_FUNNEL} occasion="office" />)
    expect(rowCells('in the closet')).toEqual(['3', '2', '13', '7', '3'])
    expect(
      screen.getByRole('rowheader', { name: /fits Office/ }),
    ).toHaveTextContent('formality 2 to 4')
    expect(
      screen.getByRole('rowheader', { name: /not shorts or linen/ }),
    ).toHaveTextContent('low 34° is under 50°')
    expect(
      screen.getByRole('rowheader', { name: 'not worn in 5 days' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('rowheader', { name: 'not kept for a pinned day' }),
    ).toBeInTheDocument()
    // Held and repeat do not apply to Mid: said in words, not just a dash.
    const held = rowCells('not kept for a pinned day')
    expect(held[2]).toBe('11, 1 removed')
    expect(held[1]).toContain('does not apply')
  })

  it('marks relaxed rows with the word "relaxed" and leaves other slots blank', () => {
    render(<FunnelTable funnel={LITERAL_FUNNEL} occasion="office" />)
    const formality = screen
      .getByRole('rowheader', { name: /formality widened/ })
      .closest('tr')
    expect(within(formality).getByText('relaxed')).toBeInTheDocument()
    expect(formality).toHaveTextContent('formality 1 to 5')
    expect(
      screen.getByRole('rowheader', { name: /pieces missing details used/ }),
    ).toHaveTextContent('relaxed')
    // No slot relaxed the season step, so its row is not listed.
    expect(
      screen.queryByRole('rowheader', { name: /shorts and linen allowed/ }),
    ).toBeNull()
  })

  it('says short in words on a short slot, and not on the others', () => {
    render(<FunnelTable funnel={LITERAL_FUNNEL} occasion="office" />)
    const pool = rowCells('in the pool')
    expect(pool[2]).toBe('6') // top is not short
    expect(pool[1]).toContain('short')
    expect(pool[3]).toBe('4')
    expect(pool[4]).toContain('short')
  })

  it('names a fixed slot: built around, or from the photo', () => {
    const fixed = (kind) => ({
      total: 0,
      stages: [],
      relaxed: [],
      pool: 0,
      short: false,
      fixed: kind,
    })
    render(
      <FunnelTable
        funnel={{
          ...LITERAL_FUNNEL,
          top: fixed('lock'),
          shoes: fixed('photo'),
        }}
        occasion="office"
      />,
    )
    const pool = rowCells('in the pool')
    expect(pool[2]).toBe('built around')
    expect(pool[4]).toBe('from the photo')
  })
})

describe('FunnelPanel', () => {
  it('is hidden when the plan has no funnel', () => {
    const { container } = render(<FunnelPanel plan={{ occasion: 'office' }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('is collapsed by default, and the toggle follows aria-expanded', async () => {
    const user = userEvent.setup()
    render(<FunnelPanel plan={plan} />)
    const toggle = screen.getByRole('button', {
      name: /How the pieces were picked/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('5 slots · Outer, Mid relaxed')
    expect(screen.queryByRole('table')).toBeNull()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('table')).toBeInTheDocument()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('follows a new body: the numbers change after an answer', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<FunnelPanel plan={plan} />)
    await user.click(screen.getByRole('button'))
    expect(rowCells('in the closet')[2]).toBe('13')
    const next = structuredClone(LITERAL_FUNNEL)
    next.top.total = 12
    rerender(<FunnelPanel plan={{ ...plan, funnel: next }} />)
    expect(rowCells('in the closet')[2]).toBe('12')
  })

  it('says nothing is relaxed when no slot relaxed', () => {
    const calm = structuredClone(LITERAL_FUNNEL)
    for (const s of Object.values(calm)) s.relaxed = []
    render(<FunnelPanel plan={{ ...plan, funnel: calm }} />)
    expect(screen.getByRole('button')).toHaveTextContent('nothing relaxed')
  })
})
