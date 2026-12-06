import { describe, expect, it } from 'vitest'
import { activityOf } from './gameActivity.js'

describe('activityOf', () => {
  it('is null with no play day and no last played', () => {
    expect(activityOf({ play_days: [] })).toBeNull()
    expect(activityOf({})).toBeNull()
  })

  it('counts days, spans inclusively and fills a square a day', () => {
    const result = activityOf({
      play_days: ['2026-10-12', '2026-10-14', '2026-11-02'],
      started_at: '2026-10-12',
      finished_at: '2026-11-02',
    })
    expect(result.last).toBe('2026-11-02')
    expect(result.days).toBe(3)
    expect(result.span).toBe(22)
    expect(result.unit).toBe('day')
    expect(result.cells).toHaveLength(22)
    expect(result.cells.filter(Boolean)).toHaveLength(3)
    expect(result.cells[0]).toBe(true)
    expect(result.cells[1]).toBe(false)
    expect(result.cells[2]).toBe(true)
    expect(result.cells[21]).toBe(true)
  })

  it('takes the later of last played and the last play day', () => {
    expect(
      activityOf({ play_days: ['2026-10-01'], last_played_on: '2026-10-05' })
        .last,
    ).toBe('2026-10-05')
  })

  it('shows the last played alone, with no strip, when there are no play days', () => {
    const result = activityOf({ play_days: [], last_played_on: '2026-10-05' })
    expect(result.days).toBe(0)
    expect(result.cells).toEqual([])
    expect(result.span).toBeNull()
  })

  it('spans only a finished game, from its start to its finish', () => {
    expect(
      activityOf({
        play_days: ['2026-10-03'],
        started_at: '2026-10-01',
        finished_at: '2026-10-05',
      }).span,
    ).toBe(5)
  })

  it('leaves the span out for a game that is not finished', () => {
    expect(
      activityOf({ play_days: ['2026-10-01'], last_played_on: '2026-10-01' })
        .span,
    ).toBeNull()
    expect(
      activityOf({
        play_days: ['2026-10-01', '2026-10-09'],
        started_at: '2026-10-01',
      }).span,
    ).toBeNull()
  })

  it('starts at the first play day when no start date is known', () => {
    expect(
      activityOf({
        play_days: ['2026-10-02', '2026-10-04'],
        finished_at: '2026-10-04',
      }).span,
    ).toBe(3)
  })

  it('does not span years from the first run of a replayed game', () => {
    expect(
      activityOf({
        play_days: ['2024-01-05', '2026-10-02'],
        started_at: '2024-01-05',
        finished_at: '2026-10-09',
        times_completed: 2,
      }).span,
    ).toBeNull()
  })

  it('draws a square a week past 120 days and a month past two years', () => {
    const weeks = activityOf({ play_days: ['2026-01-01', '2026-09-01'] })
    expect(weeks.unit).toBe('week')
    expect(weeks.cells.length).toBeLessThanOrEqual(120)
    expect(weeks.cells.filter(Boolean)).toHaveLength(2)
    const months = activityOf({ play_days: ['2020-01-15', '2026-09-01'] })
    expect(months.unit).toBe('month')
    expect(months.cells).toHaveLength(81)
    expect(months.cells.filter(Boolean)).toHaveLength(2)
  })
})
