import { describe, expect, it } from 'vitest'
import { SNAPSHOTS } from '../../scripts/fetch-snapshot.mjs'
import {
  LIVE_PATHS,
  livePath,
  isComicIssuesBody,
  isComicsBody,
  isListsBody,
  isMetaBody,
  isNextBody,
  isPickForMeBody,
  isSiteStatsBody,
  isStatsBody,
  isStatusBody,
} from './snapshotSchema.js'

describe('snapshotSchema', () => {
  it('is the one copy: the build script checks each snapshot with it', () => {
    expect(SNAPSHOTS.items.valid).toBe(Array.isArray)
    expect(SNAPSHOTS.stats.valid).toBe(isStatsBody)
    expect(SNAPSHOTS.next.valid).toBe(isNextBody)
    expect(SNAPSHOTS.status.valid).toBe(isStatusBody)
    expect(SNAPSHOTS.comics.valid).toBe(isComicsBody)
    expect(SNAPSHOTS.lists.valid).toBe(isListsBody)
    expect(SNAPSHOTS['site-stats'].valid).toBe(isSiteStatsBody)
    expect(SNAPSHOTS['pick-for-me'].valid).toBe(isPickForMeBody)
    expect(SNAPSHOTS['comic-issues'].valid).toBe(isComicIssuesBody)
  })

  it('fetches stats for games only, where the live read asks too', () => {
    expect(LIVE_PATHS.stats).toBe('/api/public/stats?type=game')
    expect(SNAPSHOTS.stats.path).toBe(LIVE_PATHS.stats)
    expect(livePath('stats')).toBe('/api/public/stats?type=game')
  })

  it('reads every other snapshot at its own name, as the build fetches it', () => {
    for (const [name, snapshot] of Object.entries(SNAPSHOTS)) {
      expect(livePath(name)).toBe(snapshot.path)
    }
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

  it('holds comic-issues rows to an id, a title and issues; volumes optional', () => {
    const row = { item_id: 'a', series_title: 'Saga', issues: [] }
    expect(isComicIssuesBody([row])).toBe(true)
    expect(isComicIssuesBody([{ ...row, volumes: [] }])).toBe(true)
    expect(isComicIssuesBody([{ ...row, volumes: {} }])).toBe(false)
    expect(isComicIssuesBody([{ ...row, issues: undefined }])).toBe(false)
    expect(isComicIssuesBody({})).toBe(false)
  })
})
