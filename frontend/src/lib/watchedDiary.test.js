import { describe, expect, it } from 'vitest'
import { filmsLabel, groupWatched, sinceLabel } from './watchedDiary.js'

const E = (watched_on, title, year = 2000, rating = 7) => ({
  title,
  year,
  poster_url: null,
  rating,
  watched_on,
})

const ENTRIES = [
  E('2026-12-12', 'Die Hard', 1988, 9),
  E('2026-12-06', 'Frankenstein', 2025),
  E('2026-11-28', 'The Holdovers', 2023),
  E('2025-12-27', 'Knives Out', 2019),
]

describe('groupWatched', () => {
  it('groups newest first by year, then month', () => {
    const years = groupWatched(ENTRIES)
    expect(years.map((y) => [y.year, y.count])).toEqual([
      [2026, 3],
      [2025, 1],
    ])
    expect(years[0].months.map((m) => [m.name, m.month, m.count])).toEqual([
      ['December', 12, 2],
      ['November', 11, 1],
    ])
    expect(years[0].months[0].rows.map((r) => r.title)).toEqual([
      'Die Hard',
      'Frankenstein',
    ])
  })

  it('gives ids for the anchors, and a row its day label', () => {
    const [year] = groupWatched(ENTRIES)
    expect(year.id).toBe('watched-2026')
    expect(year.months[0].id).toBe('watched-2026-12')
    const row = year.months[0].rows[0]
    expect(row.day).toBe('Sat 12')
    expect(row.dayMonth).toBe('December')
    expect(row.date).toBe('2026-12-12')
    expect(row.releaseYear).toBe(1988)
    expect(row.rating).toBe(9)
  })

  it('reads the date as written, with no time zone shift', () => {
    const [year] = groupWatched([E('2026-01-01', 'New Year')])
    expect(year.months[0].rows[0].day).toBe('Thu 1')
  })

  it('keeps a rewatch as its own row and an unrated film as null', () => {
    const [year] = groupWatched([
      E('2026-03-02', 'Heat', 1995, 10),
      { ...E('2026-03-01', 'Heat', 1995), rating: null },
    ])
    expect(year.months[0].rows.map((r) => r.rating)).toEqual([10, null])
    expect(new Set(year.months[0].rows.map((r) => r.key)).size).toBe(2)
  })

  it('sorts a list that arrives out of order and drops rows it cannot place', () => {
    const years = groupWatched([
      E('2025-01-01', 'Old'),
      E('2026-01-01', 'New'),
      E('', 'No date'),
      { ...E('2026-02-02', ''), title: '' },
    ])
    expect(years.map((y) => y.year)).toEqual([2026, 2025])
    expect(years[0].count).toBe(1)
  })

  it('returns an empty list for nothing, or for something that is not a list', () => {
    expect(groupWatched([])).toEqual([])
    expect(groupWatched(undefined)).toEqual([])
  })

  it('carries only the shown fields on a row', () => {
    const [year] = groupWatched([
      { ...E('2026-01-01', 'X'), where_watched: 'prime', note: 'secret' },
    ])
    const text = JSON.stringify(year)
    expect(text).not.toContain('prime')
    expect(text).not.toContain('secret')
  })
})

describe('labels', () => {
  it('counts films', () => {
    expect(filmsLabel(1)).toBe('1 film')
    expect(filmsLabel(2)).toBe('2 films')
  })

  it('says when the diary starts', () => {
    expect(sinceLabel(ENTRIES)).toBe('4 films since December 2025')
    expect(sinceLabel([])).toBe('')
  })
})
