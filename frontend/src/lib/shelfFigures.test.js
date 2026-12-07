import { describe, expect, it } from 'vitest'
import { figuresLine, isStale, shelfFigures } from './shelfFigures.js'

// The shape of `GET /api/public/stats?type=game`, as the cards page reads it.
const stats = {
  owned: 109,
  by_status: { finished: 64, active: 1, backlog: 40 },
  finished_owned: 58,
  finished_this_year: 9,
}

describe('shelfFigures', () => {
  it('reads the three figures the cards page shows', () => {
    expect(shelfFigures(stats, Date.UTC(2026, 11, 5, 12))).toEqual({
      owned: 109,
      finished: 64,
      finishedOwned: 58,
      noLongerOwned: 6,
      finishedThisYear: 9,
      finishedPercent: 53,
      year: 2026,
    })
  })

  it('counts the share over owned games only, and falls back without finished_owned', () => {
    const old = { ...stats, finished_owned: undefined }
    expect(shelfFigures(old)).toMatchObject({
      finished: 64,
      finishedOwned: 64,
      noLongerOwned: 0,
      finishedPercent: 59,
    })
    expect(
      shelfFigures({ ...stats, by_status: { finished: 40 } }),
    ).toMatchObject({ noLongerOwned: 0 })
  })

  it('counts no finished games as 0 and no share without games', () => {
    expect(
      shelfFigures({ owned: 0, by_status: {}, finished_this_year: 0 }),
    ).toMatchObject({ owned: 0, finished: 0, finishedPercent: null })
    expect(shelfFigures({ ...stats, by_status: undefined }).finished).toBe(0)
  })

  it('takes the year from the owner (Denver), as the cards page does', () => {
    // 04:00 UTC on 1 Jan is still 31 Dec in Denver.
    expect(shelfFigures(stats, Date.UTC(2027, 0, 1, 4)).year).toBe(2026)
    expect(shelfFigures(stats, Date.UTC(2027, 0, 1, 8)).year).toBe(2027)
  })

  it("words the rail's note on the board's bases: owned games finished", () => {
    expect(figuresLine(shelfFigures(stats))).toBe(
      '109 owned, 58 of them finished, 9 this year',
    )
    expect(
      figuresLine(shelfFigures({ ...stats, finished_owned: undefined })),
    ).toBe('109 owned, 64 of them finished, 9 this year')
  })
})

describe('isStale', () => {
  const now = Date.UTC(2026, 11, 5, 12)
  it('is stale after 36 hours, or when never refreshed', () => {
    expect(isStale(null, now)).toBe(true)
    expect(isStale(new Date(now - 35 * 3600e3).toISOString(), now)).toBe(false)
    expect(isStale(new Date(now - 37 * 3600e3).toISOString(), now)).toBe(true)
  })
})
