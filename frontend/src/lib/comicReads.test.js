import { describe, expect, it } from 'vitest'
import {
  readKey,
  readLabel,
  readPath,
  readsOf,
  readYears,
  runLabel,
  undatedCount,
  undatedNote,
  yearReads,
} from './comicReads.js'

const issues = (over = {}) => ({
  kind: 'issues',
  item_id: 'a',
  item_slug: 'paper-moons',
  title: 'Paper Moons',
  numbers: [1, 2],
  volume_slug: null,
  label: null,
  cover_url: null,
  read_on: '2026-03-04',
  ...over,
})

const book = (over = {}) =>
  issues({
    kind: 'book',
    volume_slug: 'vol-1',
    label: 'Paper Moons, Vol. 1',
    ...over,
  })

describe('readsOf', () => {
  it('is empty for a missing body, an old body or a non-array', () => {
    expect(readsOf(null)).toEqual([])
    expect(readsOf(undefined)).toEqual([])
    expect(readsOf({})).toEqual([])
    expect(readsOf({ reads: 'no' })).toEqual([])
  })

  it('drops invalid rows', () => {
    const good = issues()
    const reads = [
      null,
      'row',
      issues({ kind: 'film' }),
      issues({ read_on: null }),
      issues({ read_on: '2026-3-4' }),
      issues({ read_on: '2026-13-01' }),
      issues({ numbers: null }),
      issues({ numbers: [1, '2'] }),
      issues({ numbers: [1.5] }),
      issues({ title: undefined }),
      issues({ numbers: [] }),
      issues({ item_id: undefined }),
      issues({ item_id: '' }),
      issues({ item_id: 7 }),
      book({ item_id: null }),
      good,
    ]
    expect(readsOf({ reads })).toEqual([good])
  })

  it('keeps a book that lists no issue', () => {
    const row = book({ numbers: [] })
    expect(readsOf({ reads: [row] })).toEqual([row])
  })

  it('orders newest first and keeps the given order within a day', () => {
    const rows = [
      issues({ title: 'old', read_on: '2025-01-01' }),
      issues({ title: 'b', read_on: '2026-05-05' }),
      issues({ title: 'a', read_on: '2026-05-05' }),
    ]
    expect(readsOf({ reads: rows }).map((r) => r.title)).toEqual([
      'b',
      'a',
      'old',
    ])
    expect(rows[0].title).toBe('old')
  })
})

describe('undatedCount', () => {
  it('is the positive integer, else 0', () => {
    expect(undatedCount({ undated_issues_read: 22 })).toBe(22)
    for (const value of [undefined, 0, -1, 1.5, '3', null]) {
      expect(undatedCount({ undated_issues_read: value })).toBe(0)
    }
    expect(undatedCount(null)).toBe(0)
  })
})

describe('readYears', () => {
  it('lists each year with a read once, newest first', () => {
    const reads = [
      issues({ read_on: '2024-01-01' }),
      issues({ read_on: '2026-01-01' }),
      issues({ read_on: '2026-02-01' }),
    ]
    expect(readYears(reads)).toEqual([2026, 2024])
    expect(readYears([])).toEqual([])
  })
})

describe('yearReads', () => {
  it('counts issues, books, series and issues by month', () => {
    const reads = [
      issues({ read_on: '2026-01-10', numbers: [1, 2, 3] }),
      book({ read_on: '2026-03-04', numbers: [4, 5] }),
      book({ item_id: 'b', read_on: '2026-03-09', numbers: [] }),
      issues({ read_on: '2025-03-09' }),
    ]
    const year = yearReads(reads, 2026)
    expect(year.rows).toEqual([reads[2], reads[1], reads[0]])
    expect(year.issues).toBe(5)
    expect(year.books).toBe(2)
    expect(year.series).toBe(2)
    expect(year.byMonth).toEqual([3, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(year.monthUnit).toBe('issues')
  })

  it('counts books by month when the year lists no issue', () => {
    const year = yearReads(
      [
        book({ numbers: [], read_on: '2026-12-31' }),
        book({ numbers: [], read_on: '2026-12-01' }),
      ],
      2026,
    )
    expect(year.issues).toBe(0)
    expect(year.byMonth[11]).toBe(2)
    expect(year.monthUnit).toBe('books')
  })

  it('is empty in a year with no read', () => {
    expect(yearReads([issues()], 2020)).toEqual({
      rows: [],
      issues: 0,
      books: 0,
      series: 0,
      byMonth: Array(12).fill(0),
      monthUnit: 'issues',
    })
  })
})

describe('runLabel', () => {
  it.each([
    [[1, 2, 3, 5], '#1 to #3, #5'],
    [[4], '#4'],
    [[1, 2], '#1 to #2'],
    [[], ''],
    [[5, 2, 1, 2, 3], '#1 to #3, #5'],
  ])('writes %j as %j', (numbers, label) => {
    expect(runLabel(numbers)).toBe(label)
  })
})

describe('readLabel', () => {
  it('names a book by its label, else its title', () => {
    expect(readLabel(book())).toBe('Paper Moons, Vol. 1')
    expect(readLabel(book({ label: null }))).toBe('Paper Moons')
  })

  it('puts the title before a bare volume label', () => {
    expect(readLabel(book({ label: ' Vol. 3 ' }))).toBe('Paper Moons, Vol. 3')
    expect(readLabel(book({ label: '' }))).toBe('Paper Moons')
    expect(readLabel(book({ label: '  ' }))).toBe('Paper Moons')
    expect(readLabel(book({ label: 'PAPER MOONS Omnibus' }))).toBe(
      'PAPER MOONS Omnibus',
    )
  })

  it('names issues by title and run', () => {
    expect(readLabel(issues())).toBe('Paper Moons #1 to #2')
    expect(readLabel(issues({ numbers: [] }))).toBe('Paper Moons')
  })
})

describe('readPath', () => {
  it('links a book to its page, one issue to its page, else the title', () => {
    expect(readPath(book())).toBe('/shelf/paper-moons/vol-1/')
    expect(readPath(issues({ numbers: [7] }))).toBe('/shelf/paper-moons/7/')
    expect(readPath(issues())).toBe('/shelf/paper-moons/')
    expect(readPath(book({ volume_slug: null }))).toBe('/shelf/paper-moons/')
    expect(readPath(issues({ item_slug: null }))).toBe('/shelf/a/')
  })
})

describe('readKey', () => {
  it('is stable and differs between rows', () => {
    expect(readKey(issues())).toBe(readKey(issues()))
    const rows = [
      issues(),
      issues({ numbers: [3] }),
      issues({ read_on: '2026-03-05' }),
      issues({ item_id: 'b' }),
      book(),
      book({ volume_slug: 'vol-2' }),
    ]
    expect(new Set(rows.map(readKey)).size).toBe(rows.length)
  })
})

describe('undatedNote', () => {
  it('agrees in number and takes the verb', () => {
    expect(undatedNote(22, 'listed')).toBe(
      '22 issues I read before I started saving dates aren’t listed.',
    )
    expect(undatedNote(1, 'listed')).toBe(
      '1 issue I read before I started saving dates isn’t listed.',
    )
    expect(undatedNote(2, 'counted')).toBe(
      '2 issues I read before I started saving dates aren’t counted.',
    )
  })
})
