import { describe, expect, it } from 'vitest'
import { finishedBy, finishedByLink } from './finishedBy.js'

const game = (id, extra) => ({
  id,
  type: 'game',
  status: 'backlog',
  platform: 'Nintendo 64',
  year: 1998,
  creator: 'Rare',
  tags: [],
  ...extra,
})

const ITEMS = [
  game('1', {
    status: 'finished',
    tags: [{ group: 'play_style', tag: 'shooter' }],
  }),
  game('2', { status: 'finished', year: 2003 }),
  game('3', { platform: 'Nintendo Switch', year: 2021, creator: 'Nintendo' }),
  game('4', {
    status: 'finished',
    platform: 'Nintendo Switch',
    year: 2024,
    creator: 'Nintendo',
    tags: [{ group: 'play_style', tag: 'shooter' }],
  }),
  game('5', { platform: 'Nintendo Switch', year: null, creator: null }),
]

describe('finishedBy', () => {
  it('counts finished of all per platform, biggest group first', () => {
    expect(finishedBy(ITEMS, 'platform')).toEqual([
      {
        value: 'Nintendo Switch',
        label: 'Nintendo Switch',
        finished: 1,
        total: 3,
      },
      { value: 'Nintendo 64', label: 'Nintendo 64', finished: 2, total: 2 },
    ])
  })

  it('groups by release decade and skips a game with no year', () => {
    const rows = finishedBy(ITEMS, 'decade')
    expect(rows.map((r) => [r.value, r.finished, r.total])).toEqual(
      [
        ['1990s', 1, 1],
        ['2000s', 1, 1],
        ['2020s', 1, 2],
      ].sort((a, b) => b[2] - a[2] || b[1] - a[1] || a[0].localeCompare(b[0])),
    )
  })

  it('groups by studio on the exact creator', () => {
    expect(finishedBy(ITEMS, 'studio').map((r) => r.value)).toEqual([
      'Rare',
      'Nintendo',
    ])
  })

  it('words play styles with the curated label', () => {
    const [row] = finishedBy(ITEMS, 'play_style')
    expect(row).toMatchObject({ value: 'shooter', finished: 2, total: 2 })
    expect(row.label).not.toBe('')
    expect(row.label).not.toBe('shooter_')
  })

  it('keeps at most the limit', () => {
    expect(finishedBy(ITEMS, 'studio', 1)).toHaveLength(1)
  })
})

describe('finishedByLink', () => {
  it('writes each filter as the list reads it', () => {
    expect(finishedByLink('platform', 'Nintendo 64')).toBe(
      '/shelf/games?platform=Nintendo%2064',
    )
    expect(finishedByLink('play_style', 'shooter')).toBe(
      '/shelf/games?tag=play_style/shooter',
    )
    expect(finishedByLink('decade', '1990s')).toBe('/shelf/games?decade=1990s')
    expect(finishedByLink('studio', 'Rare')).toBe('/shelf/games?studio=Rare')
  })
})
