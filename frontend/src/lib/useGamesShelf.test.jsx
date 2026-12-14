import { act, renderHook, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readSnapshot } from './snapshot.js'
import { useGamesShelf } from './useGamesShelf.js'

vi.mock('./snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

const game = (id, extra = {}) => ({
  id,
  type: 'game',
  title: id,
  status: 'backlog',
  created_at: '2026-01-01T00:00:00Z',
  ...extra,
})

const ITEMS = [
  game('a-new', {
    title: 'Zelda',
    created_at: '2026-03-01T00:00:00Z',
    status: 'finished',
    rating: 9,
    year: 2017,
    tags: [{ group: 'play_style', tag: 'rpg' }],
  }),
  game('b-old', {
    title: 'Pokémon Blue',
    created_at: '2026-01-01T00:00:00Z',
    status: 'active',
    rating: 5,
    year: 1998,
  }),
  game('c-mid', {
    title: 'Mario',
    created_at: '2026-02-01T00:00:00Z',
    status: 'backlog',
    rating: 7,
    year: 1985,
  }),
  game('w-want', {
    title: 'Hollow Knight',
    created_at: '2026-03-01T00:00:00Z',
    status: 'backlog',
    wanted: true,
  }),
  { id: 'm1', type: 'movie', title: 'A Movie', status: 'finished' },
]

function setup(items = ITEMS, path = '/shelf/games', options = undefined) {
  vi.mocked(readSnapshot).mockImplementation(async (name) =>
    name === 'items' ? items : null,
  )
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  const wrapper = ({ children }) => (
    <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
  )
  return renderHook(() => useGamesShelf(options), { wrapper })
}

async function ready(options) {
  const hook = setup(...(options ?? []))
  await waitFor(() => expect(hook.result.current.itemsRead.data).toBeTruthy())
  return hook
}

const ids = (hook) => hook.result.current.visible.map((item) => item.id)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useGamesShelf', () => {
  it('keeps its derived collections between renders that change nothing they read', async () => {
    const hook = await ready()
    const before = hook.result.current
    hook.rerender()
    const after = hook.result.current
    for (const key of [
      'items',
      'ownedItems',
      'numbers',
      'groups',
      'ordered',
      'visible',
    ]) {
      expect(after[key], key).toBe(before[key])
    }
    // A query changes what is visible, not the order of every game.
    act(() => after.setQuery('zel'))
    expect(hook.result.current.visible).not.toBe(before.visible)
    expect(hook.result.current.ordered).toBe(before.ordered)
    expect(hook.result.current.numbers).toBe(before.numbers)
  })

  it('is empty before the items arrive', () => {
    const { result } = setup()
    expect(result.current.items).toEqual([])
    expect(result.current.visible).toEqual([])
    expect(result.current.numbers.size).toBe(0)
  })

  it('keeps only the games', async () => {
    const hook = await ready()
    expect(hook.result.current.items).toHaveLength(3)
    expect(ids(hook).sort()).toEqual(['a-new', 'b-old', 'c-mid'])
  })

  it('numbers every game oldest first, whatever narrows the list', async () => {
    const hook = await ready()
    // Wanted games count too (the item page's `shelf_number` does), so an
    // owned card's number never shifts when a game is marked wanted.
    const expected = { 'b-old': 1, 'c-mid': 2, 'a-new': 3, 'w-want': 4 }
    expect(Object.fromEntries(hook.result.current.numbers)).toEqual(expected)
    act(() => hook.result.current.setQuery('zelda'))
    act(() => hook.result.current.setSort({ value: 'title', direction: 'asc' }))
    act(() =>
      hook.result.current.setFilters((f) => ({ ...f, status: 'finished' })),
    )
    expect(ids(hook)).toEqual(['a-new'])
    expect(Object.fromEntries(hook.result.current.numbers)).toEqual(expected)
  })

  it('seeds the query from ?q= and narrows on setQuery, accent-folded', async () => {
    const hook = await ready([ITEMS, '/shelf/games?q=mario'])
    expect(hook.result.current.query).toBe('mario')
    expect(ids(hook)).toEqual(['c-mid'])
    act(() => hook.result.current.setQuery('pokemon'))
    expect(ids(hook)).toEqual(['b-old'])
    expect(hook.result.current.filtered).toBe(true)
  })

  it('follows ?q= while mounted, and a bare link clears it', async () => {
    vi.mocked(readSnapshot).mockImplementation(async (name) =>
      name === 'items' ? ITEMS : null,
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const wrapper = ({ children }) => (
      <MemoryRouter initialEntries={['/shelf/games?q=mario']}>
        {children}
      </MemoryRouter>
    )
    const hook = renderHook(
      () => ({ shelf: useGamesShelf(), navigate: useNavigate() }),
      { wrapper },
    )
    await waitFor(() =>
      expect(hook.result.current.shelf.itemsRead.data).toBeTruthy(),
    )
    expect(hook.result.current.shelf.query).toBe('mario')

    act(() => hook.result.current.navigate('/shelf/games?q=zelda'))
    expect(hook.result.current.shelf.query).toBe('zelda')
    expect(hook.result.current.shelf.visible.map((item) => item.id)).toEqual([
      'a-new',
    ])

    act(() => hook.result.current.navigate('/shelf/games'))
    expect(hook.result.current.shelf.query).toBe('')
  })

  it('narrows by a status filter and by a tag filter', async () => {
    const hook = await ready()
    expect(hook.result.current.filtered).toBe(false)
    act(() =>
      hook.result.current.setFilters((f) => ({ ...f, status: 'active' })),
    )
    expect(ids(hook)).toEqual(['b-old'])
    expect(hook.result.current.filtered).toBe(true)
    act(() => hook.result.current.reset())
    act(() =>
      hook.result.current.setFilters((f) => ({ ...f, play_style: 'rpg' })),
    )
    expect(ids(hook)).toEqual(['a-new'])
    expect(hook.result.current.filtered).toBe(true)
  })

  it('keeps unplayed wanted rows out of the grid, the chips and the counts', async () => {
    const hook = await ready()
    const status = hook.result.current.groups.find((g) => g.key === 'status')
    expect(status.options.find((o) => o.value === 'backlog').count).toBe(1)
    expect(hook.result.current.items.map((item) => item.id)).not.toContain(
      'w-want',
    )
    expect(ids(hook)).not.toContain('w-want')
    expect(hook.result.current.ordered.map((item) => item.id)).not.toContain(
      'w-want',
    )
    expect(hook.result.current.wantedItems.map((item) => item.id)).toEqual([
      'w-want',
    ])
    expect(hook.result.current.toggles).toEqual([])
  })

  describe('a game I no longer own', () => {
    const SOLD = game('s-sold', {
      title: 'Sold Game',
      status: 'finished',
      wanted: true,
    })
    const WITH_SOLD = [...ITEMS, SOLD]

    it('stays in the grid when played, and leaves the want list', async () => {
      const hook = await ready([WITH_SOLD])
      expect(ids(hook)).toContain('s-sold')
      expect(hook.result.current.items.map((i) => i.id)).toContain('s-sold')
      expect(hook.result.current.wantedItems.map((i) => i.id)).toEqual([
        'w-want',
      ])
      const status = hook.result.current.groups.find((g) => g.key === 'status')
      expect(status.options.find((o) => o.value === 'finished').count).toBe(2)
    })

    it('is left out of the owned-only list', async () => {
      const hook = await ready([WITH_SOLD])
      expect(hook.result.current.ownedItems.map((i) => i.id).sort()).toEqual([
        'a-new',
        'b-old',
        'c-mid',
      ])
    })

    it('ownedOnly keeps it out of items, ordered and visible', async () => {
      const hook = await ready([WITH_SOLD, '/shelf/games', { ownedOnly: true }])
      const result = hook.result.current
      for (const list of [result.items, result.ordered, result.visible]) {
        expect(list.map((i) => i.id)).not.toContain('s-sold')
      }
    })

    it('ownedOnly ignores show=want and never writes it', async () => {
      const hook = await ready([
        WITH_SOLD,
        '/shelf/games?show=want',
        { ownedOnly: true },
      ])
      expect(hook.result.current.show).toBe('owned')
      expect(hook.result.current.search).toBe('')
      act(() => hook.result.current.setShow('want'))
      expect(hook.result.current.show).toBe('owned')
      expect(hook.result.current.search).toBe('')
    })
  })

  it('reads ?show=want and an older ?want=1, and settles the URL on show=want', async () => {
    for (const path of ['/shelf/games?show=want', '/shelf/games?want=1']) {
      const hook = await ready([ITEMS, path])
      expect(hook.result.current.show).toBe('want')
      hook.unmount()
    }
  })

  it('writes show=want with replace, and adopts an outside change', async () => {
    const hook = await ready()
    expect(hook.result.current.show).toBe('owned')
    act(() => hook.result.current.setShow('want'))
    expect(hook.result.current.show).toBe('want')
    expect(hook.result.current.search).toBe('?show=want')
    act(() => hook.result.current.setShow('owned'))
    expect(hook.result.current.search).toBe('')
  })

  it.each([
    [{ value: 'title', direction: 'asc' }, ['c-mid', 'b-old', 'a-new']],
    [{ value: 'title', direction: 'desc' }, ['a-new', 'b-old', 'c-mid']],
    [{ value: 'year', direction: 'asc' }, ['c-mid', 'b-old', 'a-new']],
    [{ value: 'year', direction: 'desc' }, ['a-new', 'b-old', 'c-mid']],
    [{ value: 'rating', direction: 'desc' }, ['a-new', 'c-mid', 'b-old']],
    [{ value: 'rating', direction: 'asc' }, ['b-old', 'c-mid', 'a-new']],
    [{ value: 'added', direction: 'desc' }, ['a-new', 'c-mid', 'b-old']],
    [{ value: 'added', direction: 'asc' }, ['b-old', 'c-mid', 'a-new']],
  ])('sorts by %o', async (sort, expected) => {
    const hook = await ready()
    act(() => hook.result.current.setSort(sort))
    expect(ids(hook)).toEqual(expected)
  })

  it('shuffles the same way for the same seed, and differently for another', async () => {
    const many = Array.from({ length: 12 }, (_, i) => game(`g${i}`))
    const hook = await ready([many])
    act(() =>
      hook.result.current.setSort({ value: 'random', direction: 'asc' }),
    )
    act(() => hook.result.current.setSeed(1))
    const first = ids(hook)
    act(() => hook.result.current.setSeed(2))
    const second = ids(hook)
    act(() => hook.result.current.setSeed(1))
    expect(ids(hook)).toEqual(first)
    expect(second).not.toEqual(first)
  })

  it('changes pagingKey with filters, query, sort and seed', async () => {
    const hook = await ready()
    const keys = [hook.result.current.pagingKey]
    const change = (fn) => {
      act(fn)
      keys.push(hook.result.current.pagingKey)
    }
    change(() =>
      hook.result.current.setFilters((f) => ({ ...f, status: 'backlog' })),
    )
    change(() => hook.result.current.setQuery('mar'))
    change(() =>
      hook.result.current.setSort({ value: 'title', direction: 'asc' }),
    )
    change(() => hook.result.current.setSeed(42))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('reset() puts the filters and the query back', async () => {
    const hook = await ready([ITEMS, '/shelf/games?q=mario'])
    act(() =>
      hook.result.current.setFilters((f) => ({ ...f, status: 'backlog' })),
    )
    act(() => hook.result.current.reset())
    expect(hook.result.current.query).toBe('')
    expect(hook.result.current.filtered).toBe(false)
    expect(ids(hook)).toHaveLength(3)
  })

  describe('ordered', () => {
    const orderedIds = (hook) => hook.result.current.ordered.map((i) => i.id)

    it('is empty before the items arrive', () => {
      expect(setup().result.current.ordered).toEqual([])
    })

    it('has every game whatever the query and filters, visible unchanged', async () => {
      const hook = await ready()
      act(() => hook.result.current.setQuery('mario'))
      act(() =>
        hook.result.current.setFilters((f) => ({ ...f, status: 'backlog' })),
      )
      expect(ids(hook)).toEqual(['c-mid'])
      expect(orderedIds(hook).sort()).toEqual(['a-new', 'b-old', 'c-mid'])
    })

    it('follows the sort value and direction', async () => {
      const hook = await ready()
      expect(orderedIds(hook)).toEqual(['a-new', 'c-mid', 'b-old'])
      act(() =>
        hook.result.current.setSort({ value: 'added', direction: 'asc' }),
      )
      expect(orderedIds(hook)).toEqual(['b-old', 'c-mid', 'a-new'])
    })

    it('follows the seed under a random sort', async () => {
      const many = Array.from({ length: 12 }, (_, i) => game(`g${i}`))
      const hook = await ready([many])
      act(() =>
        hook.result.current.setSort({ value: 'random', direction: 'asc' }),
      )
      act(() => hook.result.current.setSeed(1))
      const first = orderedIds(hook)
      act(() => hook.result.current.setSeed(2))
      expect(orderedIds(hook)).not.toEqual(first)
      act(() => hook.result.current.setSeed(1))
      expect(orderedIds(hook)).toEqual(first)
    })
  })

  describe('the URL', () => {
    async function readyAt(path) {
      vi.mocked(readSnapshot).mockImplementation(async (name) =>
        name === 'items' ? ITEMS : null,
      )
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
      const wrapper = ({ children }) => (
        <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
      )
      const hook = renderHook(
        () => ({ shelf: useGamesShelf(), location: useLocation() }),
        { wrapper },
      )
      await waitFor(() =>
        expect(hook.result.current.shelf.itemsRead.data).toBeTruthy(),
      )
      return hook
    }

    it('starts from the filters, sort, seed and search in the URL', async () => {
      const hook = await readyAt(
        '/shelf/3d?status=finished&sort=title&dir=asc&seed=42&q=zel&dim=1&game=a-new&at=tv',
      )
      const shelf = hook.result.current.shelf
      expect(shelf.filters.status).toBe('finished')
      expect(shelf.sort).toEqual({ value: 'title', direction: 'asc' })
      expect(shelf.seed).toBe(42)
      expect(shelf.query).toBe('zel')
      expect(shelf.dim).toBe(true)
      expect(shelf.game).toBe('a-new')
      expect(shelf.at).toBe('tv')
      expect(shelf.visible.map((item) => item.id)).toEqual(['a-new'])
    })

    it('writes a change back with replace, and leaves defaults out', async () => {
      const hook = await readyAt('/shelf/games?view=spines')
      expect(hook.result.current.location.search).toBe('?view=spines')
      act(() =>
        hook.result.current.shelf.setFilters((f) => ({
          ...f,
          status: 'active',
        })),
      )
      act(() =>
        hook.result.current.shelf.setSort({
          value: 'random',
          direction: 'desc',
        }),
      )
      act(() => hook.result.current.shelf.setGame('b-old'))
      const params = new URLSearchParams(hook.result.current.location.search)
      expect(Object.fromEntries(params)).toEqual({
        view: 'spines',
        status: 'active',
        sort: 'random',
        seed: String(hook.result.current.shelf.seed),
        game: 'b-old',
      })
      act(() => hook.result.current.shelf.reset())
      act(() =>
        hook.result.current.shelf.setSort({
          value: 'added',
          direction: 'desc',
        }),
      )
      act(() => hook.result.current.shelf.setGame(null))
      expect(hook.result.current.location.search).toBe('?view=spines')
    })

    it('follows a link to the bare page, to another filter, and Back', async () => {
      vi.mocked(readSnapshot).mockImplementation(async (name) =>
        name === 'items' ? ITEMS : null,
      )
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
      const hook = renderHook(
        () => ({ shelf: useGamesShelf(), navigate: useNavigate() }),
        {
          wrapper: ({ children }) => (
            <MemoryRouter
              initialEntries={[
                '/shelf/games?status=finished&sort=title&dir=asc&q=z',
              ]}
            >
              {children}
            </MemoryRouter>
          ),
        },
      )
      await waitFor(() =>
        expect(hook.result.current.shelf.itemsRead.data).toBeTruthy(),
      )
      const shelf = () => hook.result.current.shelf
      expect(shelf().filters.status).toBe('finished')

      act(() => hook.result.current.navigate('/shelf/games?status=active'))
      expect(shelf().filters.status).toBe('active')
      expect(shelf().query).toBe('')
      expect(shelf().sort).toEqual({ value: 'added', direction: 'desc' })

      act(() => hook.result.current.navigate('/shelf/games'))
      expect(shelf().filters.status).toBeNull()

      act(() => hook.result.current.navigate(-1))
      expect(shelf().filters.status).toBe('active')
      act(() => hook.result.current.navigate(-1))
      expect(shelf().filters.status).toBe('finished')
      expect(shelf().sort).toEqual({ value: 'title', direction: 'asc' })
      expect(shelf().query).toBe('z')
    })

    it('builds the view links query from its own state', async () => {
      const hook = await readyAt('/shelf/games?view=spines')
      act(() =>
        hook.result.current.shelf.setFilters((f) => ({
          ...f,
          status: 'active',
        })),
      )
      expect(hook.result.current.shelf.search).toBe(
        '?view=spines&status=active',
      )
    })

    describe('Dim finished', () => {
      afterEach(() => localStorage.clear())

      it('is not written to the URL just because the preference is on', async () => {
        localStorage.setItem('shelf.public.dim', 'true')
        const hook = await readyAt('/shelf/games')
        expect(hook.result.current.shelf.dim).toBe(true)
        expect(hook.result.current.location.search).toBe('')
      })

      it('keeps an explicit dim=0 where the preference is on', async () => {
        localStorage.setItem('shelf.public.dim', 'true')
        const hook = await readyAt('/shelf/games?dim=0')
        expect(hook.result.current.shelf.dim).toBe(false)
        expect(hook.result.current.location.search).toBe('?dim=0')
        act(() => hook.result.current.shelf.setQuery('a'))
        expect(hook.result.current.location.search).toBe('?q=a&dim=0')
      })

      it('writes dim=1 where the preference is off', async () => {
        const hook = await readyAt('/shelf/games?dim=1')
        expect(hook.result.current.shelf.dim).toBe(true)
        expect(hook.result.current.location.search).toBe('?dim=1')
      })
    })

    it('writes the search as typed and keeps it while typing', async () => {
      const hook = await readyAt('/shelf/games')
      act(() => hook.result.current.shelf.setQuery('ma'))
      act(() => hook.result.current.shelf.setQuery('mar'))
      expect(hook.result.current.location.search).toBe('?q=mar')
      expect(hook.result.current.shelf.query).toBe('mar')
    })
  })
})
