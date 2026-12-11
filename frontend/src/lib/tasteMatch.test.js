import { describe, expect, it } from 'vitest'
import { TAG_WEIGHTS, matches, overlapScore, similarity } from './tasteMatch'

let n = 0
/** A game row shaped like a snapshot item; tags are 'group/tag' strings. */
function game(title, tags, extra = {}) {
  n += 1
  return {
    id: `id-${String(n).padStart(3, '0')}`,
    slug: title.toLowerCase().replace(/\W+/g, '-'),
    type: 'game',
    title,
    rating: 4,
    wanted: false,
    status: 'finished',
    tags: tags.map((t) => {
      const [group, tag] = t.split('/')
      return { group, tag }
    }),
    ...extra,
  }
}

describe('similarity', () => {
  it('weights shared tags by group', () => {
    const a = game('A', ['play_style/rpg', 'setting/space'])
    const b = game('B', ['play_style/rpg', 'setting/fantasy'])
    // shared 1.0; union 1.0 + 0.7 + 0.7
    expect(similarity(a, b)).toBeCloseTo(1 / 2.4)
    const c = game('C', ['tone/cozy'])
    const d = game('D', ['tone/cozy', 'tone/dark'])
    expect(similarity(c, d)).toBeCloseTo(0.5)
  })

  it('is 1 for identical tag sets and 0 for disjoint ones', () => {
    const a = game('A', ['play_style/rpg', 'tone/cozy'])
    expect(similarity(a, game('A2', ['play_style/rpg', 'tone/cozy']))).toBe(1)
    expect(similarity(a, game('Z', ['play_style/racing']))).toBe(0)
  })

  it('ignores a group with no weight', () => {
    const a = game('A', ['genre/horror', 'play_style/rpg'])
    const b = game('B', ['genre/horror', 'play_style/racing'])
    expect(similarity(a, b)).toBe(0)
    expect(TAG_WEIGHTS.genre).toBeUndefined()
  })

  it('is 0, not NaN, when neither game has weighted tags', () => {
    expect(similarity(game('A', []), game('B', ['genre/horror']))).toBe(0)
  })
})

describe('overlapScore', () => {
  const a = game('A', ['play_style/rpg'])
  const b = game('B', ['play_style/rpg'])
  const c = game('C', ['play_style/racing'])
  const d = game('D', ['play_style/rpg', 'play_style/racing'])
  const e = game('E', ['setting/space'])

  it('is null under two picks', () => {
    expect(overlapScore([])).toBeNull()
    expect(overlapScore([a])).toBeNull()
  })

  it('is the mean pairwise similarity as an integer percent', () => {
    expect(overlapScore([a, b])).toBe(100)
    expect(overlapScore([a, c])).toBe(0)
    // pairs: a-b 1, a-d .5, b-d .5 -> 2/3
    expect(overlapScore([a, b, d])).toBe(67)
    expect(overlapScore([a, b, c, d])).toBe(
      Math.round(((1 + 0.5 + 0 + 0.5 + 0 + 0.5) / 6) * 100),
    )
    // pairs: ab 1, ad .5, bd .5, cd .5, the other six 0 -> 2.5 / 10 = 25%
    expect(overlapScore([a, b, c, d, e])).toBe(25)
  })

  it('rounds a true half up, and is the same in any pick order', () => {
    expect(overlapScore([a, d])).toBe(50)
    expect(overlapScore([a, b, c])).toBe(33)
    expect(overlapScore([c, b, a])).toBe(33)
    // 1 shared of 8: 12.5 exactly, which rounds up to 13
    const x = game('X', ['play_style/p1'])
    const y = game(
      'Y',
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `play_style/p${n}`),
    )
    expect(overlapScore([x, y])).toBe(13)
    expect(overlapScore([y, x])).toBe(13)
  })
})

describe('matches', () => {
  const pick = game('Pick', ['play_style/rpg', 'setting/fantasy'])

  it('excludes the picks, unrated, unowned and tagless games', () => {
    const items = [
      pick,
      game('Unrated', ['play_style/rpg'], { rating: null }),
      game('Wanted', ['play_style/rpg'], { wanted: true, status: 'backlog' }),
      game('NoTags', []),
      game('OnlyGenre', ['genre/horror']),
      game('Film', ['play_style/rpg'], { type: 'movie' }),
      game('Good', ['play_style/rpg']),
    ]
    const out = matches([pick], items)
    expect(out.map((m) => m.item.title)).toEqual(['Good'])
  })

  it('returns similarity and shared tags, top 3 by default', () => {
    const items = [
      game('One', ['play_style/rpg', 'setting/fantasy']),
      game('Two', ['play_style/rpg']),
      game('Three', ['setting/fantasy']),
      game('Four', ['play_style/rpg', 'setting/space', 'tone/dark']),
    ]
    const out = matches([pick], items)
    expect(out).toHaveLength(3)
    expect(out[0].item.title).toBe('One')
    expect(out[0].similarity).toBe(1)
    expect(matches([pick], items, { limit: 1 })).toHaveLength(1)
  })

  it('orders ties by rating desc, title asc, then id', () => {
    const items = [
      game('Beta', ['play_style/rpg'], { rating: 3 }),
      game('Alpha', ['play_style/rpg'], { rating: 3 }),
      game('Top', ['play_style/rpg'], { rating: 5 }),
    ]
    const out = matches([pick], items, { limit: 10 })
    expect(out.map((m) => m.item.title)).toEqual(['Top', 'Alpha', 'Beta'])
    const twin1 = game('Same', ['play_style/rpg'])
    const twin2 = game('Same', ['play_style/rpg'])
    const ids = matches([pick], [twin2, twin1], { limit: 10 }).map(
      (m) => m.item.id,
    )
    expect(ids).toEqual([twin1.id, twin2.id])
  })

  it('is deterministic under shuffled input', () => {
    const items = Array.from({ length: 8 }, (_, i) =>
      game(`G${i % 4}`, i % 2 ? ['play_style/rpg'] : ['setting/fantasy'], {
        rating: 3 + (i % 2),
      }),
    )
    const a = matches([pick], items, { limit: 8 })
    const b = matches([pick], [...items].reverse(), { limit: 8 })
    expect(b).toEqual(a)
  })

  it('orders shared tags by group weight, then picks carrying, then name', () => {
    const p1 = game('P1', ['tone/cozy', 'play_style/rpg', 'setting/space'])
    const p2 = game('P2', ['tone/cozy', 'setting/space', 'setting/farm'])
    const cand = game('C', [
      'tone/cozy',
      'setting/farm',
      'setting/space',
      'play_style/rpg',
      'play_style/zzz',
    ])
    const [m] = matches([p1, p2], [cand])
    expect(m.sharedTags).toEqual([
      { group: 'play_style', tag: 'rpg' },
      { group: 'setting', tag: 'space' },
      { group: 'setting', tag: 'farm' },
      { group: 'tone', tag: 'cozy' },
    ])
  })

  it('scores against the combined profile of several picks', () => {
    const p1 = game('P1', ['play_style/rpg'])
    const p2 = game('P2', ['play_style/racing'])
    const both = game('Both', ['play_style/rpg', 'play_style/racing'])
    const one = game('One', ['play_style/rpg'])
    const out = matches([p1, p2], [one, both], { limit: 2 })
    // profile: rpg 0.5, racing 0.5; Both carries each fully: min 1 / max 2
    expect(out.map((m) => m.item.title)).toEqual(['Both', 'One'])
    expect(out[0].similarity).toBe(0.5)
    // One: min 0.5 / (max 1 + 0.5) = 1/3
    expect(out[1].similarity).toBeCloseTo(1 / 3, 12)
  })

  it('lets rating break a true tie regardless of tag or pick order', () => {
    const p1 = game('P1', ['play_style/a', 'setting/c', 'tone/e'])
    const p2 = game('P2', ['play_style/b', 'setting/c'])
    const p3 = game('P3', ['tone/f', 'setting/d', 'play_style/a'])
    const low = game('Low', ['play_style/a', 'setting/c', 'setting/d'], {
      rating: 2,
    })
    const high = game('High', ['play_style/a', 'setting/d', 'setting/c'], {
      rating: 5,
    })
    const fwd = matches([p1, p2, p3], [low, high], { limit: 2 })
    expect(fwd.map((m) => m.item.title)).toEqual(['High', 'Low'])
    expect(fwd[0].similarity).toBe(fwd[1].similarity)
    const rev = matches([p3, p2, p1], [high, low], { limit: 2 })
    expect(rev).toEqual(fwd)
  })

  it('drops candidates with similarity 0', () => {
    const out = matches(
      [pick],
      [game('Far', ['play_style/racing']), game('Near', ['setting/fantasy'])],
    )
    expect(out.map((m) => m.item.title)).toEqual(['Near'])
    expect(out.every((m) => m.sharedTags.length > 0)).toBe(true)
  })

  it('lists a tag carried twice once in sharedTags', () => {
    const cand = game('Dup', ['play_style/rpg', 'play_style/rpg'])
    const [m] = matches([pick], [cand])
    expect(m.sharedTags).toEqual([{ group: 'play_style', tag: 'rpg' }])
    expect(m.similarity).toBeCloseTo(10 / 17, 12)
  })

  it('uses no recommendation-prefixed names', () => {
    const [m] = matches([pick], [game('Good', ['play_style/rpg'])])
    expect(Object.keys(m).some((k) => k.startsWith('recommendation'))).toBe(
      false,
    )
  })

  it('ranks a synthetic real-looking shelf sensibly', () => {
    const rows = [
      game(
        'Hades',
        ['play_style/roguelike', 'play_style/action', 'setting/mythology'],
        { rating: 5 },
      ),
      game('Dead Cells', ['play_style/roguelike', 'play_style/platformer'], {
        rating: 4,
      }),
      game(
        'Stardew Valley',
        ['play_style/farming', 'tone/cozy', 'setting/rural'],
        { rating: 5 },
      ),
      game('Balan Wonderworld', ['play_style/platformer'], { rating: 2 }),
      game('Wishlist', ['play_style/roguelike'], {
        wanted: true,
        status: 'backlog',
        rating: null,
      }),
    ]
    const out = matches([rows[0]], rows)
    expect(out[0].item.title).toBe('Dead Cells')
    expect(out[0].sharedTags).toEqual([
      { group: 'play_style', tag: 'roguelike' },
    ])
    expect(out.map((m) => m.item.title)).not.toContain('Wishlist')
  })
})
