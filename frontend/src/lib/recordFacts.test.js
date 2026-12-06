import { describe, expect, it } from 'vitest'
import { releaseFact } from './recordFacts.js'

const TODAY = '2026-12-06'

describe('releaseFact', () => {
  it('keeps a quarter coming until its last day has passed', () => {
    expect(
      releaseFact(
        { release_date: '2026-10-01', release_precision: 'quarter' },
        TODAY,
      ),
    ).toEqual({ label: 'Coming', value: 'Q4 2026' })
    expect(
      releaseFact(
        { release_date: '2026-10-01', release_precision: 'quarter' },
        '2027-01-01',
      ).label,
    ).toBe('Released')
  })

  it('keeps the current month coming, and a past day released', () => {
    expect(
      releaseFact(
        { release_date: '2026-12-01', release_precision: 'month' },
        TODAY,
      ),
    ).toEqual({ label: 'Coming', value: 'December 2026' })
    expect(
      releaseFact(
        { release_date: '2026-12-05', release_precision: 'day' },
        TODAY,
      ),
    ).toEqual({ label: 'Released', value: 'Dec 5, 2026' })
  })

  it('falls back to the year, then to nothing', () => {
    expect(releaseFact({ year: 1998 }, TODAY)).toEqual({
      label: 'Released',
      value: '1998',
    })
    expect(releaseFact({}, TODAY)).toBeNull()
  })
})
