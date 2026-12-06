import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  activeFilterCount,
  countBy,
  filterItems,
  NO_FILTER,
  readShelfPref,
  runWords,
  searchItems,
  statusLabel,
  sortItems,
  STATUS_LABEL,
  STATUS_ORDER,
  topFavourites,
  writeShelfPref,
  decadeGroup,
  decadeOf,
  studioGroup,
} from './shelf.js'
import { useMediaQuery } from './useMediaQuery.js'

const A = {
  id: 'a',
  type: 'game',
  title: 'Alpha 10',
  status: 'finished',
  rating: 8,
  year: 2020,
  created_at: '2026-01-01T00:00:00Z',
  finished_at: '2026-03-01',
  wanted: false,
}
const B = {
  id: 'b',
  type: 'movie',
  title: 'alpha 9',
  status: 'backlog',
  rating: 3,
  year: 1999,
  created_at: '2026-02-01T00:00:00Z',
  finished_at: null,
  wanted: true,
}
const C = {
  id: 'c',
  type: 'game',
  title: 'Beta',
  status: 'finished',
  rating: null,
  year: null,
  created_at: null,
  finished_at: '2026-05-01',
  wanted: false,
}
const ITEMS = [A, B, C]

const ids = (items) => items.map((item) => item.id)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('sortItems', () => {
  // Every key in both directions, with a null in each: nulls go last whichever
  // way the sort runs, so an unrated item never tops a "lowest rated" list.
  it.each([
    ['added', 'desc', ['b', 'a', 'c']],
    ['added', 'asc', ['a', 'b', 'c']],
    ['finished', 'desc', ['c', 'a', 'b']],
    ['finished', 'asc', ['a', 'c', 'b']],
    ['rating', 'desc', ['a', 'b', 'c']],
    ['rating', 'asc', ['b', 'a', 'c']],
    ['year', 'desc', ['a', 'b', 'c']],
    ['year', 'asc', ['b', 'a', 'c']],
  ])('sorts by %s %s with nulls last', (key, direction, expected) => {
    expect(ids(sortItems(ITEMS, key, direction, 1))).toEqual(expected)
  })

  // Numeric collation: "Alpha 9" before "Alpha 10", and case does not matter.
  it('sorts titles numerically and case-insensitively', () => {
    expect(ids(sortItems(ITEMS, 'title', 'asc', 1))).toEqual(['b', 'a', 'c'])
    expect(ids(sortItems(ITEMS, 'title', 'desc', 1))).toEqual(['c', 'a', 'b'])
  })

  it('puts a missing title last in both directions', () => {
    const untitled = { ...A, id: 'u', title: null }
    expect(ids(sortItems([untitled, A, C], 'title', 'asc', 1))).toEqual([
      'a',
      'c',
      'u',
    ])
    expect(ids(sortItems([untitled, A, C], 'title', 'desc', 1))).toEqual([
      'c',
      'a',
      'u',
    ])
  })

  it('reproduces the same shuffle from the same seed', () => {
    const many = Array.from({ length: 20 }, (_, n) => ({ ...A, id: `${n}` }))
    const first = ids(sortItems(many, 'random', 'asc', 42))
    const again = ids(sortItems(many, 'random', 'desc', 42))
    // Direction is ignored for random.
    expect(again).toEqual(first)
    expect([...first].sort()).toEqual(ids(many).sort())
  })

  it('shuffles differently from a different seed', () => {
    const many = Array.from({ length: 20 }, (_, n) => ({ ...A, id: `${n}` }))
    expect(ids(sortItems(many, 'random', 'asc', 42))).not.toEqual(
      ids(sortItems(many, 'random', 'asc', 43)),
    )
  })

  it('never mutates its input', () => {
    const input = [...ITEMS]
    sortItems(input, 'rating', 'asc', 1)
    sortItems(input, 'random', 'asc', 7)
    expect(input).toEqual(ITEMS)
  })
})

describe('sortItems by time to beat', () => {
  const rows = [
    { id: 'long', title: 'Long', time_to_beat_hours: 40 },
    { id: 'none', title: 'None', time_to_beat_hours: null },
    { id: 'tieB', title: 'B', time_to_beat_hours: 10 },
    { id: 'short', title: 'Short', time_to_beat_hours: 2 },
    { id: 'tieA', title: 'A', time_to_beat_hours: 10 },
  ]
  it('puts the shortest first, unknown last, ties by title', () => {
    expect(ids(sortItems(rows, 'ttb', 'asc', 1))).toEqual([
      'short',
      'tieA',
      'tieB',
      'long',
      'none',
    ])
  })
  it('keeps unknown last when reversed', () => {
    expect(ids(sortItems(rows, 'ttb', 'desc', 1))).toEqual([
      'long',
      'tieA',
      'tieB',
      'short',
      'none',
    ])
  })
})

describe('searchItems', () => {
  const rows = [
    { id: 1, title: 'Pokémon Legends: Z-A', platform: 'Nintendo Switch 2' },
    { id: 2, title: 'Dune', creator: 'Denis Villeneuve' },
    { id: 3, title: 'Hades II', platform: 'Nintendo Switch' },
  ]
  const ids = (query) => searchItems(rows, query).map((row) => row.id)

  it('matches every word in title, creator or platform, ignoring case and accents', () => {
    expect(ids('pokemon')).toEqual([1])
    expect(ids('VILLENEUVE')).toEqual([2])
    expect(ids('switch hades')).toEqual([3])
    expect(ids('switch')).toEqual([1, 3])
  })

  it('matches curated tag labels and the release year', () => {
    const tagged = [
      {
        id: 1,
        type: 'game',
        title: 'Metroid Prime',
        year: 2002,
        tags: [{ group: 'play_style', tag: 'shooter' }],
      },
      {
        id: 2,
        type: 'game',
        title: 'Hades',
        year: 2020,
        tags: [{ group: 'play_style', tag: 'roguelike' }],
      },
      { id: 3, type: 'game', title: 'Old row', year: 2002 },
      { id: 4, type: 'game', title: 'Sequel', year: 12002 },
    ]
    const found = (query) => searchItems(tagged, query).map((row) => row.id)
    expect(found('shooter')).toEqual([1])
    expect(found('ROGUELIKE')).toEqual([2])
    expect(found('2002')).toEqual([1, 3])
    expect(found('metroid shooter 2002')).toEqual([1])
    expect(found('metroid roguelike')).toEqual([])
    // A year is matched whole, not as a piece of another number.
    expect(found('2002')).not.toContain(4)
    expect(found('200')).toEqual([])
    expect(found('202')).toEqual([])
  })

  it('returns everything for an empty query and nothing for a miss', () => {
    expect(ids('   ')).toEqual([1, 2, 3])
    expect(ids('zelda')).toEqual([])
  })
})

describe('filterItems', () => {
  const ALL = {
    type: null,
    status: null,
    platform: null,
    decade: null,
    studio: null,
    wanted: false,
    unrated: false,
    private: false,
  }

  it('matches NO_FILTER', () => {
    expect(NO_FILTER).toEqual(ALL)
  })

  it('filters by platform, alone and with other selections', () => {
    const rows = [
      { ...A, platform: 'Nintendo Switch 2' },
      { ...B, platform: 'Nintendo Switch' },
      { ...C, platform: 'Nintendo Switch 2' },
    ]
    expect(
      ids(filterItems(rows, { ...ALL, platform: 'Nintendo Switch 2' })),
    ).toEqual(['a', 'c'])
    expect(
      ids(
        filterItems(rows, {
          ...ALL,
          platform: 'Nintendo Switch 2',
          unrated: true,
        }),
      ),
    ).toEqual(['c'])
  })

  it('passes everything with nothing selected', () => {
    expect(ids(filterItems(ITEMS, ALL))).toEqual(['a', 'b', 'c'])
  })

  it('filters by type', () => {
    expect(ids(filterItems(ITEMS, { ...ALL, type: 'game' }))).toEqual([
      'a',
      'c',
    ])
  })

  it('filters by status', () => {
    expect(ids(filterItems(ITEMS, { ...ALL, status: 'backlog' }))).toEqual([
      'b',
    ])
  })

  it('filters to the want list', () => {
    expect(ids(filterItems(ITEMS, { ...ALL, wanted: true }))).toEqual(['b'])
  })

  it('filters to private rows, which only admin rows can be', () => {
    const rows = [
      { id: 'p', is_public: false },
      { id: 'q', is_public: true },
      // A public row has no is_public field and is never private.
      { id: 'r' },
    ]
    expect(ids(filterItems(rows, { ...ALL, private: true }))).toEqual(['p'])
  })

  it('filters to finished and unrated', () => {
    expect(ids(filterItems(ITEMS, { ...ALL, unrated: true }))).toEqual(['c'])
  })

  it('ANDs every selection together', () => {
    expect(
      ids(filterItems(ITEMS, { ...ALL, type: 'game', status: 'finished' })),
    ).toEqual(['a', 'c'])
    expect(
      ids(filterItems(ITEMS, { ...ALL, type: 'game', unrated: true })),
    ).toEqual(['c'])
    expect(filterItems(ITEMS, { ...ALL, type: 'game', wanted: true })).toEqual(
      [],
    )
  })
})

describe('countBy', () => {
  it('counts each value of a field', () => {
    expect(countBy(ITEMS, 'type')).toEqual({ game: 2, movie: 1 })
    expect(countBy(ITEMS, 'status')).toEqual({ finished: 2, backlog: 1 })
  })

  it('is empty for no items', () => {
    expect(countBy([], 'type')).toEqual({})
  })
})

describe('shelf preferences', () => {
  it('round-trips a value', () => {
    writeShelfPref('shelf.public.size', 'compact')
    expect(readShelfPref('shelf.public.size', 'comfortable')).toBe('compact')
    writeShelfPref('shelf.public.dim', true)
    expect(readShelfPref('shelf.public.dim', false)).toBe(true)
  })

  it('returns the fallback when nothing is stored', () => {
    expect(readShelfPref('shelf.public.size', 'comfortable')).toBe(
      'comfortable',
    )
  })

  // A hand-edited or stale value of the wrong kind must not reach the page.
  it('returns the fallback for a value of the wrong type or bad JSON', () => {
    localStorage.setItem('shelf.public.dim', '"yes"')
    expect(readShelfPref('shelf.public.dim', false)).toBe(false)
    localStorage.setItem('shelf.public.size', '{not json')
    expect(readShelfPref('shelf.public.size', 'comfortable')).toBe(
      'comfortable',
    )
  })

  // Storage throws outright in some private-browsing modes.
  it('falls back, and never throws, when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })

    expect(() => writeShelfPref('shelf.public.size', 'compact')).not.toThrow()
    expect(readShelfPref('shelf.public.size', 'comfortable')).toBe(
      'comfortable',
    )
  })
})

describe('status vocabulary', () => {
  it('labels every status in shelf order', () => {
    expect(STATUS_ORDER).toEqual([
      'backlog',
      'active',
      'paused',
      'finished',
      'abandoned',
    ])
    expect(STATUS_ORDER.map((status) => STATUS_LABEL[status])).toEqual([
      'Backlog',
      'Playing',
      'Paused',
      'Finished',
      'Abandoned',
    ])
  })
})

// Kept beside the helpers it serves: the hook is what makes viewport-dependent
// rendering testable at all, since jsdom has no matchMedia.
describe('useMediaQuery', () => {
  it('is false when matchMedia does not exist', () => {
    vi.stubGlobal('matchMedia', undefined)
    const { result } = renderHook(() => useMediaQuery('(hover: hover)'))
    expect(result.current).toBe(false)
  })

  it('reads and follows the query when matchMedia exists', () => {
    const listeners = new Set()
    const list = {
      matches: true,
      addEventListener: (_, listener) => listeners.add(listener),
      removeEventListener: (_, listener) => listeners.delete(listener),
    }
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => list),
    )

    const { result, unmount } = renderHook(() =>
      useMediaQuery('(hover: hover)'),
    )
    expect(result.current).toBe(true)

    list.matches = false
    act(() => listeners.forEach((listener) => listener()))
    expect(result.current).toBe(false)

    unmount()
    expect(listeners.size).toBe(0)
  })
})

describe('topFavourites', () => {
  const rows = [
    { id: 'a', title: 'Axiom', favorite: true, rating: 7 },
    { id: 'b', title: 'Bastion', favorite: true, rating: 10 },
    { id: 'c', title: 'Celeste', favorite: false, rating: 10 },
    { id: 'd', title: 'Dredge', favorite: true, rating: null },
    { id: 'e', title: 'Echo', favorite: true, rating: 7 },
  ]

  it('keeps favourites, highest rated first, unrated last, ties by title', () => {
    expect(topFavourites(rows).map((row) => row.id)).toEqual([
      'b',
      'a',
      'e',
      'd',
    ])
  })

  it('stops at the limit', () => {
    expect(topFavourites(rows, 2).map((row) => row.id)).toEqual(['b', 'a'])
  })

  it('never mutates its input', () => {
    const copy = structuredClone(rows)
    topFavourites(rows, 1)
    expect(rows).toEqual(copy)
  })
})

describe('words follow the item type', () => {
  it('reads an active comic as Reading and everything else as before', () => {
    expect(statusLabel('active', 'comic')).toBe('Reading')
    expect(statusLabel('active', 'game')).toBe('Playing')
    expect(statusLabel('active')).toBe('Playing')
    expect(statusLabel('paused', 'comic')).toBe('Paused')
    expect(statusLabel('finished', 'comic')).toBe('Finished')
    expect(statusLabel('nope', 'comic')).toBeUndefined()
  })

  it('names the runs for a comic and a game', () => {
    expect(runWords('comic')).toMatchObject({
      runs: 'Reads',
      addPast: 'Add a past read',
      journalOn: 'Read on',
    })
    expect(runWords('game')).toMatchObject({
      runs: 'Playthroughs',
      addPast: 'Add a past playthrough',
      journalOn: 'Played on',
    })
    expect(runWords(undefined).runs).toBe('Playthroughs')
  })
})

describe('activeFilterCount', () => {
  it('counts chosen groups and pressed toggles, not empty ones', () => {
    expect(activeFilterCount({ status: null, wanted: false, tone: null })).toBe(
      0,
    )
    expect(
      activeFilterCount({ status: 'active', wanted: true, tone: null }),
    ).toBe(2)
  })
})

describe('decade and studio', () => {
  const rows = [
    { year: 1998, creator: 'Rare' },
    { year: 1999, creator: 'Rare' },
    { year: 2021, creator: 'Nintendo' },
    { year: null, creator: null },
  ]
  it('words a decade from the year', () => {
    expect(decadeOf(1998)).toBe('1990s')
    expect(decadeOf(2000)).toBe('2000s')
    expect(decadeOf(null)).toBeNull()
  })
  it('filters on both, exactly', () => {
    expect(filterItems(rows, { decade: '1990s' })).toHaveLength(2)
    expect(filterItems(rows, { studio: 'Nintendo' })).toHaveLength(1)
    expect(filterItems(rows, { studio: 'Rar' })).toHaveLength(0)
  })
  it('builds counted chip groups, none for a single value', () => {
    expect(decadeGroup(rows).options).toEqual([
      { value: '1990s', label: '1990s', count: 2 },
      { value: '2020s', label: '2020s', count: 1 },
    ])
    expect(studioGroup(rows).options.map((o) => o.value)).toEqual([
      'Rare',
      'Nintendo',
    ])
    expect(studioGroup(rows).limit).toBeGreaterThan(0)
    expect(decadeGroup(rows.slice(0, 2))).toBeNull()
  })
})
