import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSnapshot } from './snapshot.js'
import {
  gridGames,
  resetGridGames,
  resetListWalks,
  useGridGames,
  useListWalk,
  linkableChips,
  neighboursOf,
  pathKeepingFrom,
  platformLink,
  tagLink,
} from './gameShelf.js'

vi.mock('./snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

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

describe('useGridGames', () => {
  const live = [game('a'), game('b')]
  const answer = (rows) =>
    vi.fn(async () => ({ ok: true, status: 200, json: async () => rows }))
  const itemReads = (fetchMock) =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/api/public/items'),
    )

  beforeEach(() => {
    resetGridGames()
    vi.mocked(readSnapshot).mockReset()
    vi.mocked(readSnapshot).mockResolvedValue([game('s')])
  })
  afterEach(() => vi.unstubAllGlobals())

  it('reads the live shelf once for every page mounted in the tab', async () => {
    const fetchMock = answer(live)
    vi.stubGlobal('fetch', fetchMock)
    const first = renderHook(() => useGridGames())
    await waitFor(() => expect(first.result.current.items).toHaveLength(2))
    first.unmount()
    const second = renderHook(() => useGridGames())
    // Starts from the live answer: no snapshot flash, no second download.
    expect(second.result.current.items.map((row) => row.id)).toEqual(['a', 'b'])
    expect(itemReads(fetchMock)).toHaveLength(1)
  })

  it('shares one in-flight read between pages mounted together', async () => {
    const fetchMock = answer(live)
    vi.stubGlobal('fetch', fetchMock)
    const first = renderHook(() => useGridGames())
    first.unmount()
    const second = renderHook(() => useGridGames())
    await waitFor(() => expect(second.result.current.items).toHaveLength(2))
    expect(itemReads(fetchMock)).toHaveLength(1)
  })

  it('retries on a later mount after a failed read', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(readSnapshot).mockResolvedValue(null)
    const first = renderHook(() => useGridGames())
    await waitFor(() => expect(first.result.current.failed).toBe(true))
    first.unmount()
    vi.stubGlobal('fetch', answer(live))
    const second = renderHook(() => useGridGames())
    await waitFor(() => expect(second.result.current.items).toHaveLength(2))
    expect(second.result.current.failed).toBe(false)
  })
})

describe('the list walk', () => {
  const body = {
    slug: 'best',
    title: 'Best of 2026',
    description: null,
    entries: [
      { position: 1, entry_note: null, item: game('c') },
      { position: 2, entry_note: null, item: game('a') },
      { position: 3, entry_note: null, item: game('b') },
    ],
  }
  const answer = (value, ok = true) =>
    vi.fn(async () => ({ ok, status: ok ? 200 : 404, json: async () => value }))

  beforeEach(() => resetListWalks())
  afterEach(() => vi.unstubAllGlobals())

  it('walks the list in its own order, not the shelf’s', () => {
    const items = body.entries.map((entry) => entry.item)
    const around = neighboursOf([], 'list:best', 'a', items)
    expect(around.position).toBe(2)
    expect(around.total).toBe(3)
    expect(around.previous.id).toBe('c')
    expect(around.next.id).toBe('b')
  })

  it('has nothing to walk until the list arrives, or for a game not on it', () => {
    expect(neighboursOf([game('a')], 'list:best', 'a', null)).toBeNull()
    expect(neighboursOf([], 'list:best', 'zzz', [game('a')])).toBeNull()
  })

  it('reads the list once per tab and hands back its title and games', async () => {
    const fetchMock = answer(body)
    vi.stubGlobal('fetch', fetchMock)
    const first = renderHook(() => useListWalk('list:best'))
    await waitFor(() => expect(first.result.current.ready).toBe(true))
    expect(first.result.current.title).toBe('Best of 2026')
    expect(first.result.current.items.map((row) => row.id)).toEqual([
      'c',
      'a',
      'b',
    ])
    first.unmount()
    const second = renderHook(() => useListWalk('list:best'))
    expect(second.result.current.ready).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/public/lists/best',
    )
  })

  it('reads nothing for another kind of from, and is ready at once', () => {
    const fetchMock = answer(body)
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useListWalk('sort=rating'))
    expect(result.current).toMatchObject({ ready: true, items: null })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails on a 404 and retries on a later mount', async () => {
    vi.stubGlobal('fetch', answer(null, false))
    const first = renderHook(() => useListWalk('list:gone'))
    await waitFor(() => expect(first.result.current.failed).toBe(true))
    expect(first.result.current.ready).toBe(false)
    first.unmount()
    vi.stubGlobal('fetch', answer({ ...body, slug: 'gone' }))
    const second = renderHook(() => useListWalk('list:gone'))
    await waitFor(() => expect(second.result.current.ready).toBe(true))
  })
})
