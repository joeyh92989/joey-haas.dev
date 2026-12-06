import { describe, expect, it } from 'vitest'
import {
  gridGames,
  linkableChips,
  neighboursOf,
  pathKeepingFrom,
  platformLink,
  tagLink,
} from './gameShelf.js'

const game = (id, extra = {}) => ({
  id,
  slug: id,
  type: 'game',
  title: id,
  status: 'finished',
  created_at: `2026-01-0${id.length}T00:00:00Z`,
  tags: [],
  ...extra,
})

describe('gridGames', () => {
  it('keeps owned and played-not-owned games, drops wants and other types', () => {
    const rows = [
      game('a'),
      game('b', { wanted: true, status: 'finished' }),
      game('c', { wanted: true, status: 'backlog' }),
      { ...game('d'), type: 'comic' },
    ]
    expect(gridGames(rows).map((row) => row.id)).toEqual(['a', 'b'])
  })
})

describe('neighboursOf', () => {
  const shooter = { group: 'play_style', tag: 'shooter' }
  const items = [
    game('a', { rating: 5, tags: [shooter] }),
    game('b', { rating: 9, tags: [shooter] }),
    game('c', { rating: 7, tags: [shooter] }),
    game('d', { rating: 8 }),
  ]

  it('walks the filtered, sorted list the from value describes', () => {
    const near = neighboursOf(items, 'tag=play_style/shooter&sort=rating', 'c')
    expect(near.position).toBe(2)
    expect(near.total).toBe(3)
    expect(near.previous.id).toBe('b')
    expect(near.next.id).toBe('a')
  })

  it('walks the whole grid when there is no from', () => {
    const near = neighboursOf(items, null, 'b')
    expect(near.total).toBe(4)
    expect(near.position).toBeGreaterThan(0)
  })

  it('is null when the game is not in the list', () => {
    expect(neighboursOf(items, 'tag=play_style/shooter', 'd')).toBeNull()
    expect(neighboursOf(items, null, 'zzz')).toBeNull()
  })

  it('has no previous at the start and no next at the end', () => {
    const first = neighboursOf(items, 'sort=rating', 'b')
    expect(first.previous).toBeNull()
    expect(first.next).not.toBeNull()
  })
})

describe('pathKeepingFrom', () => {
  it('appends from, encoded, only when there is one', () => {
    expect(pathKeepingFrom({ id: 'x', slug: 'hades' }, null)).toBe(
      '/shelf/hades/',
    )
    expect(
      pathKeepingFrom({ id: 'x', slug: 'hades' }, 'tag=play_style/shooter'),
    ).toBe('/shelf/hades/?from=tag%3Dplay_style%2Fshooter')
  })
})

describe('chip links', () => {
  const shooter = { group: 'play_style', tag: 'shooter' }
  const items = [
    game('a', { platform: 'PC', tags: [shooter] }),
    game('b', { platform: 'Switch', tags: [shooter] }),
    game('c', { platform: 'PC', tags: [] }),
    game('dd', { platform: 'PC', tags: [] }),
    game('ee', { platform: 'PC', tags: [] }),
  ]
  const links = linkableChips(items)

  it('links a tag the list draws, in the shelf URL shape', () => {
    expect(tagLink(links, 'play_style', 'shooter')).toBe(
      '/shelf/games?tag=play_style/shooter',
    )
  })

  it('leaves a tag nobody has as text', () => {
    expect(tagLink(links, 'play_style', 'rpg')).toBeNull()
  })

  it('leaves a tag over half the shelf as text', () => {
    const many = linkableChips(
      items.map((row) => ({ ...row, tags: [shooter] })),
    )
    expect(tagLink(many, 'play_style', 'shooter')).toBeNull()
  })

  it('links a platform on the shelf and leaves another as text', () => {
    expect(platformLink(links, 'PC')).toBe('/shelf/games?platform=PC')
    expect(platformLink(links, 'Nintendo 64')).toBeNull()
  })

  it('encodes a platform with spaces', () => {
    const two = linkableChips([
      game('a', { platform: 'Nintendo 64' }),
      game('b', { platform: 'PC' }),
    ])
    expect(platformLink(two, 'Nintendo 64')).toBe(
      '/shelf/games?platform=Nintendo%2064',
    )
  })
})
