import { describe, expect, it } from 'vitest'
import {
  LIVE_PATHS,
  livePath,
  isComicIssuesBody,
  isComicsBody,
  isMetaBody,
  isStatsBody,
} from './snapshotSchema.js'

describe('snapshotSchema', () => {
  it('reads stats for games only, and any other name at its own path', () => {
    expect(LIVE_PATHS.stats).toBe('/api/public/stats?type=game')
    expect(livePath('stats')).toBe(LIVE_PATHS.stats)
    expect(livePath('next')).toBe('/api/public/next')
    expect(livePath('constructor')).toBe('/api/public/constructor')
  })

  it('holds a stats body to both maps and a total', () => {
    const good = { total: 3, rating_histogram: {}, finishes_by_month: {} }
    expect(isStatsBody(good)).toBe(true)
    expect(isStatsBody({ ...good, total: undefined })).toBe(true)
    expect(isStatsBody({ rating_histogram: {}, finishes_by_month: {} })).toBe(
      false,
    )
    expect(isStatsBody({ ...good, rating_histogram: [] })).toBe(false)
    expect(isStatsBody([])).toBe(false)
    expect(isStatsBody(null)).toBe(false)
  })

  it('holds a meta body to a parseable fetched_at', () => {
    expect(isMetaBody({ fetched_at: '2026-12-14T00:00:00Z' })).toBe(true)
    expect(isMetaBody({ fetched_at: 'not a date' })).toBe(false)
    expect(isMetaBody({})).toBe(false)
  })

  it('holds comics reads to a list; a body from before reads stays valid', () => {
    const older = {
      series: [],
      stats: {},
      this_week: { weeks: [], later: [] },
    }
    expect(isComicsBody(older)).toBe(true)
    expect(isComicsBody({ ...older, reads: [], undated_issues_read: 0 })).toBe(
      true,
    )
    for (const reads of [{}, null, 'x', 0]) {
      expect(isComicsBody({ ...older, reads })).toBe(false)
    }
    expect(isComicsBody({ ...older, undated_issues_read: 3 })).toBe(true)
    for (const undated_issues_read of [-1, 1.5, '1', null, {}]) {
      expect(isComicsBody({ ...older, undated_issues_read })).toBe(false)
    }
  })

  it('holds comic-issues rows to an id, a title and issues; volumes optional', () => {
    const row = { item_id: 'a', series_title: 'Saga', issues: [] }
    expect(isComicIssuesBody([row])).toBe(true)
    expect(isComicIssuesBody([{ ...row, volumes: [] }])).toBe(true)
    expect(isComicIssuesBody([{ ...row, volumes: {} }])).toBe(false)
    expect(isComicIssuesBody([{ ...row, issues: undefined }])).toBe(false)
    expect(isComicIssuesBody({})).toBe(false)
  })
})
