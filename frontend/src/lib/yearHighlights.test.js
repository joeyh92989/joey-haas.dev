import { describe, expect, it } from 'vitest'
import { yearHighlights } from './yearHighlights.js'

describe('yearHighlights', () => {
  const game = (id, extra = {}) => ({
    id,
    type: 'game',
    title: id.toUpperCase(),
    wanted: false,
    favorite: false,
    rating: null,
    tags: [],
    time_to_beat_hours: null,
    take: null,
    finished_at: '2026-05-01',
    ...extra,
  })
  const ids = (list) => list.map((row) => row.id)

  it('orders top finishes by rating, favourite, date, then title', () => {
    const items = [
      game('a', { rating: 8, finished_at: '2026-01-01' }),
      game('b', { rating: 9, finished_at: '2026-01-01' }),
      game('c', { rating: 8, favorite: true, finished_at: '2026-01-01' }),
      game('d', { rating: 8, finished_at: '2026-03-01' }),
      game('e', { rating: 8, finished_at: '2026-03-01' }),
      game('f'),
    ]
    const { topFinishes } = yearHighlights(items, 2026)
    expect(ids(topFinishes)).toEqual(['b', 'c', 'd'])
    expect(ids(yearHighlights(items.slice(0, 5), 2026).topFinishes)).toEqual([
      'b',
      'c',
      'd',
    ])
  })

  it('sorts an unrated finish after the rated ones', () => {
    const { topFinishes } = yearHighlights(
      [game('a'), game('b', { rating: 3 })],
      2026,
    )
    expect(ids(topFinishes)).toEqual(['b', 'a'])
  })

  it('counts only the year, owned games, and each game once', () => {
    const items = [
      game('a', { rating: 5, finished_at: '2025-05-01' }),
      game('b', { rating: 5, wanted: true }),
      game('c', { rating: 5, finishes: ['2026-02-01', '2026-06-01'] }),
    ]
    expect(ids(yearHighlights(items, 2026).topFinishes)).toEqual(['c'])
  })

  it('counts tags over the finishes with their words, most first', () => {
    const tag = (group, name) => ({ group, tag: name })
    const items = [
      game('a', { tags: [tag('play_style', 'rpg'), tag('setting', 'sci-fi')] }),
      game('b', { tags: [tag('play_style', 'rpg')] }),
      game('c', { tags: [tag('setting', 'sci-fi'), tag('tone', 'comedy')] }),
      game('d', { tags: [tag('play_style', 'shooter')] }),
    ]
    expect(yearHighlights(items, 2026).favouriteTags).toEqual([
      { key: 'rpg', label: 'RPG', count: 2 },
      { key: 'sci-fi', label: 'Sci-fi', count: 2 },
      { key: 'comedy', label: 'Comedy', count: 1 },
      { key: 'shooter', label: 'Shooter', count: 1 },
    ])
  })

  it('names the game with the longest time to beat', () => {
    const items = [
      game('a', { time_to_beat_hours: 12 }),
      game('b', { time_to_beat_hours: 50 }),
      game('c'),
    ]
    expect(yearHighlights(items, 2026).biggest).toMatchObject({
      id: 'b',
      time_to_beat_hours: 50,
    })
  })

  it('has no biggest game when no finish has a time to beat', () => {
    expect(yearHighlights([game('a')], 2026).biggest).toBeNull()
  })

  it('lists takes only for finishes that have one', () => {
    expect(yearHighlights([game('a')], 2026).takes).toEqual([])
    const { takes } = yearHighlights(
      [game('a', { take: 'Loved it.' }), game('b', { take: '  ' }), game('c')],
      2026,
    )
    expect(takes.map((row) => [row.id, row.take])).toEqual([['a', 'Loved it.']])
  })

  it('breaks a time-to-beat tie by title, then id', () => {
    const tied = [
      game('z', { title: 'Beta', time_to_beat_hours: 20 }),
      game('y', { title: 'Alpha', time_to_beat_hours: 20 }),
    ]
    expect(yearHighlights(tied, 2026).biggest.id).toBe('y')
    expect(yearHighlights([...tied].reverse(), 2026).biggest.id).toBe('y')
    const same = [
      game('b', { title: 'Same', time_to_beat_hours: 20 }),
      game('a', { title: 'Same', time_to_beat_hours: 20 }),
    ]
    expect(yearHighlights(same, 2026).biggest.id).toBe('a')
  })

  it('counts a replay twice in tags', () => {
    const replayed = game('a', {
      tags: [{ group: 'play_style', tag: 'rpg' }],
      finishes: ['2026-02-01', '2026-06-01'],
      times_completed: 2,
    })
    expect(yearHighlights([replayed], 2026).favouriteTags).toEqual([
      { key: 'rpg', label: 'RPG', count: 2 },
    ])
  })

  it('ranks a replayed game by its latest finish in the year', () => {
    const items = [
      game('a', { rating: 8, finishes: ['2026-01-01', '2026-09-01'] }),
      game('b', { rating: 8, finished_at: '2026-05-01' }),
    ]
    const { topFinishes } = yearHighlights(items, 2026)
    expect(ids(topFinishes)).toEqual(['a', 'b'])
    expect(topFinishes[0].finished_at).toBe('2026-09-01')
  })

  it('is empty for a year with no finishes', () => {
    expect(yearHighlights([game('a')], 2024)).toEqual({
      topFinishes: [],
      favouriteTags: [],
      biggest: null,
      takes: [],
    })
  })
})
