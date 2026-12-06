import { describe, expect, it } from 'vitest'
import {
  dayWords,
  isUpcoming,
  releaseEnd,
  releaseWords,
  utc,
} from './releaseWords.js'

function row(fields = {}) {
  return { release_date: '2026-12-04', release_precision: 'day', ...fields }
}

describe('releaseWords', () => {
  it('words a date as precisely as it is known', () => {
    expect(releaseWords(row())).toBe('Dec 4, 2026')
    expect(releaseWords(row({ release_precision: 'month' }))).toBe(
      'December 2026',
    )
    expect(
      releaseWords(
        row({ release_date: '2027-04-01', release_precision: 'quarter' }),
      ),
    ).toBe('Q2 2027')
    expect(releaseWords(row({ release_precision: 'year' }))).toBe('2026')
    expect(releaseWords(row({ release_date: null }))).toBe('Date not announced')
  })

  it('words a mid-quarter date as its quarter', () => {
    expect(
      releaseWords(
        row({ release_date: '2027-08-15', release_precision: 'quarter' }),
      ),
    ).toBe('Q3 2027')
  })
})

describe('dayWords', () => {
  it('never shifts a date-only string by a time zone', () => {
    expect(utc('2026-11-08').toISOString()).toBe('2026-11-08T00:00:00.000Z')
    expect(dayWords('2026-11-08')).toBe('Nov 8, 2026')
  })
})

describe('releaseEnd and isUpcoming', () => {
  it('ends a period on its last day', () => {
    const end = (date, precision) =>
      releaseEnd({ release_date: date, release_precision: precision })
    expect(end('2026-10-01', 'quarter')).toBe('2026-12-31')
    expect(end('2026-02-01', 'quarter')).toBe('2026-03-31')
    expect(end('2028-02-01', 'month')).toBe('2028-02-29')
    expect(end('2026-03-01', 'year')).toBe('2026-12-31')
    expect(end('2026-03-04', 'day')).toBe('2026-03-04')
    expect(end('2026-03-04', null)).toBe('2026-03-04')
  })

  it('is upcoming until the period has ended', () => {
    const q4 = { release_date: '2026-10-01', release_precision: 'quarter' }
    expect(isUpcoming(q4, '2026-12-06')).toBe(true)
    expect(isUpcoming(q4, '2026-12-30')).toBe(true)
    expect(isUpcoming(q4, '2026-12-31')).toBe(false)
    expect(isUpcoming({ release_date: null }, '2026-12-06')).toBe(false)
  })
})
