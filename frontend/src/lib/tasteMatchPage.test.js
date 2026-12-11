import { describe, expect, it } from 'vitest'
import {
  band,
  facts,
  gridRows,
  ownedGames,
  parsePicks,
  picksSearch,
  searchGames,
  tagsText,
} from './tasteMatchPage.js'

const game = (slug, title, tags = [], extra = {}) => ({
  id: `id-${slug}`,
  slug,
  type: 'game',
  title,
  wanted: false,
  tags: tags.map((t) => {
    const [group, tag] = t.split('/')
    return { group, tag }
  }),
  ...extra,
})

const ITEMS = [
  game('the-zeta', 'The Zeta', ['play_style/rpg', 'setting/fantasy']),
  game('alpha', 'Alpha', ['play_style/rpg', 'tone/comedy']),
  game('beta', 'Beta', ['play_style/platformer']),
  game('gamma', 'Gamma', []),
  game('delta', 'Delta', ['play_style/rpg'], { wanted: true }),
  { ...game('book', 'A Book'), type: 'comic' },
  game('eps', 'Eps', ['play_style/puzzle']),
  game('zed', 'Zed', ['play_style/puzzle']),
  game('eta', 'Eta', ['play_style/racing']),
]
const OWNED = ownedGames(ITEMS)

describe('ownedGames', () => {
  it('keeps owned games only, sorted by title without a leading The', () => {
    expect(OWNED.map((g) => g.title)).toEqual([
      'Alpha',
      'Beta',
      'Eps',
      'Eta',
      'Gamma',
      'Zed',
      'The Zeta',
    ])
  })

  it('treats a missing snapshot as no games', () => {
    expect(ownedGames(null)).toEqual([])
  })
})

describe('parsePicks', () => {
  it('reads known keys in order', () => {
    const out = parsePicks('?picks=beta,alpha', OWNED)
    expect(out.picks.map((p) => p.slug)).toEqual(['beta', 'alpha'])
    expect(out).toMatchObject({ dropped: 0, extra: 0, asked: 2 })
  })

  it('drops unknown, wanted and non-game keys and counts them', () => {
    const out = parsePicks('?picks=alpha,nope,delta,book,beta', OWNED)
    expect(out.picks.map((p) => p.slug)).toEqual(['alpha', 'beta'])
    expect(out.dropped).toBe(3)
  })

  it('collapses repeats', () => {
    const out = parsePicks('?picks=alpha,alpha,beta', OWNED)
    expect(out.picks).toHaveLength(2)
    expect(out.dropped).toBe(0)
  })

  it('keeps the first five and counts the rest as extra', () => {
    const out = parsePicks(
      '?picks=alpha,beta,gamma,eps,eta,zed,the-zeta',
      OWNED,
    )
    expect(out.picks.map((p) => p.slug)).toEqual([
      'alpha',
      'beta',
      'gamma',
      'eps',
      'eta',
    ])
    expect(out.extra).toBe(2)
  })

  it('reads a game by id when it has no slug', () => {
    const bare = ownedGames([{ ...game('x', 'Bare'), slug: undefined }])
    expect(parsePicks('?picks=id-x', bare).picks).toHaveLength(1)
  })

  it('reads a game by its id too, and counts it once with its slug', () => {
    const alpha = OWNED.find((g) => g.slug === 'alpha')
    const out = parsePicks(`?picks=${alpha.id},alpha,beta`, OWNED)
    expect(out.picks.map((p) => p.slug)).toEqual(['alpha', 'beta'])
    expect(out.dropped).toBe(0)
    expect(picksSearch(out.picks.map((p) => p.slug))).toBe('?picks=alpha,beta')
  })

  it('is empty without the parameter', () => {
    expect(parsePicks('', OWNED)).toMatchObject({ picks: [], asked: 0 })
    expect(parsePicks('?picks=', OWNED).asked).toBe(0)
    expect(parsePicks(undefined, OWNED).picks).toEqual([])
  })
})

describe('picksSearch', () => {
  it('writes readable commas and nothing for no picks', () => {
    expect(picksSearch(['a', 'b-c'])).toBe('?picks=a,b-c')
    expect(picksSearch([])).toBe('')
  })

  it('round-trips through parsePicks', () => {
    const keys = ['alpha', 'beta', 'gamma']
    expect(
      parsePicks(picksSearch(keys), OWNED).picks.map((p) => p.slug),
    ).toEqual(keys)
  })
})

describe('band', () => {
  it.each([
    [100, 'close', 'Close picks'],
    [45, 'close', 'Close picks'],
    [44, 'some', 'Some common ground'],
    [20, 'some', 'Some common ground'],
    [19, 'eclectic', 'Eclectic picks'],
    [1, 'eclectic', 'Eclectic picks'],
    [0, 'none', 'Eclectic picks'],
  ])('%i is %s', (score, id, title) => {
    expect(band(score)).toMatchObject({ id, title })
  })

  it('says a zero score shares no tags', () => {
    expect(band(0).line).toMatch(/share no tags/)
    expect(band(10).line).toMatch(/share few tags/)
  })
})

describe('tagsText and facts', () => {
  it('words the tags in group order, or says there are none', () => {
    expect(tagsText(OWNED.find((g) => g.slug === 'the-zeta'))).toBe(
      'RPG, Fantasy',
    )
    expect(tagsText(OWNED.find((g) => g.slug === 'gamma'))).toBe('No tags')
  })

  it('joins the year and platform that exist', () => {
    expect(facts({ year: 1998, platform: 'N64' })).toBe('1998, N64')
    expect(facts({ platform: 'N64' })).toBe('N64')
    expect(facts({})).toBe('')
  })
})

describe('gridRows', () => {
  const picks = ['alpha', 'the-zeta', 'beta'].map((s) =>
    OWNED.find((g) => g.slug === s),
  )
  const groups = gridRows(picks)

  it('groups in Play style, Setting, Tone order with each weight', () => {
    expect(groups.map((g) => [g.label, g.weight])).toEqual([
      ['Play style', '1.0'],
      ['Setting', '0.7'],
      ['Tone', '0.5'],
    ])
  })

  it('sorts rows by how many picks share them, then vocabulary order', () => {
    expect(groups[0].rows.map((r) => [r.label, r.count])).toEqual([
      ['RPG', 2],
      ['Platformer', 1],
    ])
  })

  it('marks which picks carry a tag, in pick order', () => {
    expect(groups[0].rows[0].has).toEqual([true, true, false])
  })

  it('flags a row every pick shares, but never with one pick', () => {
    const two = gridRows([picks[0], picks[1]])
    expect(two[0].rows[0]).toMatchObject({ label: 'RPG', all: true })
    expect(two[1].rows[0].all).toBe(false)
    expect(gridRows([picks[0]])[0].rows[0].all).toBe(false)
  })

  it('leaves out a group the picks have no tag in', () => {
    expect(gridRows([picks[2]]).map((g) => g.group)).toEqual(['play_style'])
  })

  it('has no groups for untagged picks or none', () => {
    expect(gridRows([OWNED.find((g) => g.slug === 'gamma')])).toEqual([])
    expect(gridRows([])).toEqual([])
  })

  it('ignores a tag group the score does not count', () => {
    const odd = { ...picks[0], tags: [{ group: 'mood', tag: 'x' }] }
    expect(gridRows([odd])).toEqual([])
  })
})

describe('searchGames', () => {
  it('matches title, tag and platform words, all of them', () => {
    expect(searchGames(OWNED, 'alp').map((g) => g.slug)).toEqual(['alpha'])
    expect(searchGames(OWNED, 'puzzle').map((g) => g.slug)).toEqual([
      'eps',
      'zed',
    ])
    expect(searchGames(OWNED, 'rpg fantasy').map((g) => g.slug)).toEqual([
      'the-zeta',
    ])
  })

  it('returns everything for a blank query, minus the picked', () => {
    expect(searchGames(OWNED, '  ', ['alpha'])).toHaveLength(OWNED.length - 1)
  })

  it('finds nothing for a word no game has', () => {
    expect(searchGames(OWNED, 'zzz')).toEqual([])
  })
})
