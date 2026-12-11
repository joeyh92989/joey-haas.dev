import { describe, expect, it } from 'vitest'
import { finishYears, yearHighlights, yearInReview } from './yearInReview.js'

const game = (id, fields) => ({
  id,
  type: 'game',
  title: `Game ${id}`,
  wanted: false,
  favorite: false,
  rating: null,
  community_score: null,
  time_to_beat_hours: null,
  genres: [],
  finished_at: null,
  ...fields,
})

const ITEMS = [
  game('a', {
    finished_at: '2026-01-15',
    rating: 9,
    community_score: 70,
    time_to_beat_hours: 20,
    genres: ['Adventure', 'Indie'],
    favorite: true,
  }),
  game('b', {
    finished_at: '2026-03-02',
    rating: 6,
    community_score: 82,
    genres: ['Adventure'],
  }),
  game('c', { finished_at: '2026-03-20', time_to_beat_hours: 5 }),
  game('d', { finished_at: '2025-11-01', rating: 8 }),
  game('e', { finished_at: '2024-06-01', wanted: true }),
  game('f', { finished_at: '2026-04-01', type: 'movie' }),
]

describe('finishYears', () => {
  it('lists years with an owned game finished, newest first', () => {
    expect(finishYears(ITEMS)).toEqual([2026, 2025])
  })
})

describe('yearInReview', () => {
  const review = yearInReview(ITEMS, 2026)

  it('counts the year’s finished games, oldest first', () => {
    expect(review.count).toBe(3)
    expect(review.finished.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('averages the ratings it has and totals the hours it has', () => {
    expect(review.averageRating).toBe(7.5)
    expect(review.hours).toBe(25)
    expect(review.timedCount).toBe(2)
  })

  it('counts finishes per month', () => {
    expect(review.byMonth).toEqual([1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('ranks genres by finishes, then by name', () => {
    expect(review.topGenres).toEqual([
      { genre: 'Adventure', count: 2 },
      { genre: 'Indie', count: 1 },
    ])
  })

  it('compares ratings with the community on one scale', () => {
    const { versusCommunity } = review
    expect(versusCommunity).toMatchObject({ compared: 2, higher: 1, lower: 1 })
    // 9/10 against 70/100 is 20 points; 6/10 against 82/100 is 22.
    expect(versusCommunity.furthest.item.id).toBe('b')
  })

  it('is empty for a year with no finishes', () => {
    const empty = yearInReview(ITEMS, 2023)
    expect(empty.count).toBe(0)
    expect(empty.averageRating).toBeNull()
    expect(empty.versusCommunity.furthest).toBeNull()
  })
})

describe('a replay in year in review', () => {
  const replayed = game('r', {
    finishes: ['2024-03-01', '2026-02-01', '2026-10-19'],
    finished_at: '2026-10-19',
    times_completed: 3,
    rating: 8,
    favorite: true,
  })

  it('counts each finish, the game once for its rating', () => {
    const review = yearInReview([replayed], 2026)
    expect(review.count).toBe(2)
    expect(review.finished.map((row) => row.again)).toEqual([true, true])
    expect(review.byMonth[1]).toBe(1)
    expect(review.byMonth[9]).toBe(1)
    expect(review.averageRating).toBe(8)
    expect(review.favourites).toHaveLength(1)
  })

  it('lists every year it was finished in', () => {
    expect(finishYears([replayed])).toEqual([2026, 2024])
  })
})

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

  it('is empty for a year with no finishes', () => {
    expect(yearHighlights([game('a')], 2024)).toEqual({
      topFinishes: [],
      favouriteTags: [],
      biggest: null,
      takes: [],
    })
  })
})
