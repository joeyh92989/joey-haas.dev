import { describe, expect, it } from 'vitest'
import {
  buildFrom,
  describeFrom,
  fromCrumb,
  isListFrom,
  listFrom,
  listFromState,
  readFrom,
  sanitizeFrom,
  withFrom,
} from './shelfFrom.js'

const params = (text) => new URLSearchParams(text)

describe('buildFrom', () => {
  it('is empty for a default list', () => {
    expect(buildFrom(params(''))).toBe('')
    expect(buildFrom(params('view=spines&show=want&game=mario&at=n64'))).toBe(
      '',
    )
    expect(buildFrom(params('sort=added&status=bogus'))).toBe('')
  })

  it('keeps the list state and drops game, at and view', () => {
    expect(
      buildFrom(
        params(
          'q=metroid&tag=play_style/shooter&sort=rating&game=mario&at=n64&view=spines',
        ),
      ),
    ).toBe('q=metroid&tag=play_style/shooter&sort=rating')
  })

  it('round-trips through readFrom', () => {
    const text = buildFrom(
      params(
        'q=zelda&status=finished&platform=Nintendo+64&tag=setting/fantasy&sort=ttb&dir=asc',
      ),
    )
    const state = readFrom(text)
    expect(state.query).toBe('zelda')
    expect(state.filters).toEqual({
      status: 'finished',
      platform: 'Nintendo 64',
      setting: 'fantasy',
    })
    expect(state.sort).toEqual({ value: 'ttb', direction: 'asc' })
    expect(buildFrom(params(text))).toBe(text)
  })

  it('leaves dim out: it changes no list', () => {
    expect(buildFrom(params('dim=1'))).toBe('')
    expect(buildFrom(params('dim=0'))).toBe('')
    expect(buildFrom(params('tag=play_style/shooter&dim=0'))).toBe(
      'tag=play_style/shooter',
    )
  })

  it('round-trips a search holding & and +', () => {
    for (const q of ['tom & jerry', 'c++', 'a+b c', '100% =x']) {
      const text = buildFrom(new URLSearchParams({ q, sort: 'title' }))
      expect(readFrom(text).query).toBe(q)
      expect(buildFrom(new URLSearchParams(text))).toBe(text)
      // And through the link a card carries: from is one encoded value.
      const link = new URLSearchParams({ from: text }).toString()
      expect(new URLSearchParams(link).get('from')).toBe(text)
    }
  })

  it('carries the seed for the random sort only', () => {
    expect(buildFrom(params('sort=random&seed=7'))).toBe('sort=random&seed=7')
    expect(buildFrom(params('seed=7'))).toBe('')
  })
})

describe('readFrom', () => {
  it('reads garbage as null', () => {
    expect(readFrom('')).toBeNull()
    expect(readFrom(null)).toBeNull()
    expect(readFrom(undefined)).toBeNull()
    expect(readFrom(42)).toBeNull()
    expect(readFrom('hello world')).toBeNull()
    expect(readFrom('game=mario&at=n64')).toBeNull()
  })

  it('falls back to defaults for unknown values', () => {
    const state = readFrom('sort=nope&status=nope&q=x')
    expect(state.sort).toEqual({ value: 'added', direction: 'desc' })
    expect(state.filters).toEqual({})
    expect(state.query).toBe('x')
  })
})

describe('withFrom', () => {
  it('adds nothing to a default list', () => {
    expect(withFrom('/shelf/mario/', params(''))).toBe('/shelf/mario/')
  })

  it('appends one URL-safe from parameter', () => {
    const to = withFrom(
      '/shelf/mario/',
      params('tag=play_style/shooter&sort=rating&view=spines'),
    )
    expect(to).toBe(
      '/shelf/mario/?from=tag%3Dplay_style%2Fshooter%26sort%3Drating',
    )
    const from = new URLSearchParams(to.split('?')[1]).get('from')
    expect(readFrom(from).filters).toEqual({ play_style: 'shooter' })
  })
})

describe('listFromState', () => {
  const games = [
    {
      id: 'a',
      type: 'game',
      title: 'A',
      rating: 5,
      tags: [{ group: 'play_style', tag: 'shooter' }],
    },
    {
      id: 'b',
      type: 'game',
      title: 'B',
      rating: 9,
      tags: [{ group: 'play_style', tag: 'shooter' }],
    },
    {
      id: 'c',
      type: 'game',
      title: 'C',
      rating: 7,
      tags: [{ group: 'play_style', tag: 'rpg' }],
    },
    {
      id: 'd',
      type: 'game',
      title: 'D',
      rating: null,
      tags: [{ group: 'play_style', tag: 'shooter' }],
    },
  ]

  it('filters by tag and sorts, nulls last', () => {
    const state = readFrom('tag=play_style/shooter&sort=rating')
    expect(listFromState(games, state).map((g) => g.id)).toEqual([
      'b',
      'a',
      'd',
    ])
  })

  it('applies the search and leaves the input alone', () => {
    const copy = [...games]
    const state = readFrom('q=c')
    expect(listFromState(games, state).map((g) => g.id)).toEqual(['c'])
    expect(games).toEqual(copy)
  })

  it('lists everything, newest first, for no state', () => {
    expect(listFromState(games)).toHaveLength(4)
  })
})

describe('describeFrom', () => {
  it('words a tag and a sort', () => {
    expect(
      describeFrom(readFrom('tag=play_style/shooter&sort=rating')),
    ).toEqual(['Shooter', 'by rating'])
  })

  it('quotes a search and names a status', () => {
    expect(describeFrom(readFrom('q=metroid&status=finished'))).toEqual([
      'Finished',
      '“metroid”',
    ])
  })

  it('words a reversed sort and the others', () => {
    expect(describeFrom(readFrom('sort=rating&dir=asc'))).toEqual([
      'by rating, lowest first',
    ])
    expect(describeFrom(readFrom('sort=ttb&dir=asc'))).toEqual([
      'by time to beat',
    ])
    expect(describeFrom(readFrom('sort=random&seed=3'))).toEqual(['shuffled'])
    expect(describeFrom(readFrom('sort=added&dir=asc&q=x'))).toEqual([
      '“x”',
      'oldest first',
    ])
  })

  it('is null for no state', () => {
    expect(describeFrom(null)).toBeNull()
    expect(describeFrom(readFrom('sort=added'))).toBeNull()
  })
})

describe('decade and studio in from', () => {
  it('builds, reads, filters and describes them', () => {
    const text = buildFrom(params('decade=1990s&studio=Rare&game=x'))
    expect(text).toBe('decade=1990s&studio=Rare')
    const state = readFrom(text)
    expect(state.filters).toEqual({ decade: '1990s', studio: 'Rare' })
    const items = [
      { id: 1, year: 1998, creator: 'Rare', title: 'A' },
      { id: 2, year: 1998, creator: 'Nintendo', title: 'B' },
      { id: 3, year: 2004, creator: 'Rare', title: 'C' },
    ]
    expect(listFromState(items, state).map((i) => i.id)).toEqual([1])
    expect(describeFrom(state)).toEqual(['1990s', 'by Rare'])
  })
})

describe('the list walk (from=list:<slug>)', () => {
  it('names the list a link on a list page walks', () => {
    expect(listFrom('best-of-2026')).toBe('list:best-of-2026')
    expect(isListFrom('list:best-of-2026')).toBe(true)
    expect(isListFrom('list:')).toBe(false)
    expect(isListFrom('list:Bad Slug')).toBe(false)
    expect(isListFrom('tag=play_style/shooter')).toBe(false)
    expect(isListFrom(null)).toBe(false)
  })

  it('reads it as a list state, not a shelf state', () => {
    expect(readFrom('list:best-of-2026')).toEqual({ list: 'best-of-2026' })
    expect(readFrom('list:../etc')).toBeNull()
  })

  it('keeps a list from through sanitizeFrom and cleans any other', () => {
    expect(sanitizeFrom('list:best-of-2026')).toBe('list:best-of-2026')
    expect(sanitizeFrom('list:<script>')).toBe('')
    expect(sanitizeFrom('sort=rating&game=mario')).toBe('sort=rating')
    expect(sanitizeFrom(null)).toBe('')
  })

  it('describes the walk by the list title, once it is known', () => {
    const state = readFrom('list:best-of-2026')
    expect(describeFrom(state, 'Best of 2026')).toEqual(['Best of 2026'])
    expect(describeFrom(state)).toBeNull()
  })

  it('points the Games crumb at the list page', () => {
    expect(fromCrumb('list:best-of-2026', 'Best of 2026')).toEqual({
      label: 'Best of 2026',
      to: '/shelf/lists/best-of-2026/',
    })
    // Still loading: the list may not exist, so the crumb goes to the index.
    expect(fromCrumb('list:best-of-2026')).toEqual({
      label: 'Lists',
      to: '/shelf/lists',
    })
    expect(fromCrumb('sort=rating')).toEqual({
      label: 'Games',
      to: '/shelf/games?sort=rating',
    })
    expect(fromCrumb('')).toEqual({ label: 'Games', to: '/shelf/games' })
  })
})
