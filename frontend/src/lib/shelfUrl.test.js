import { describe, expect, it } from 'vitest'
import { parseShelfParams, writeShelfParams } from './shelfUrl.js'

const parse = (text) => parseShelfParams(new URLSearchParams(text))
const NONE = {
  query: '',
  filters: {},
  sort: { value: 'added', direction: 'desc' },
  seed: 5,
  dim: false,
  game: null,
  at: null,
}
const write = (state, current = '') =>
  writeShelfParams(new URLSearchParams(current), {
    ...NONE,
    ...state,
  }).toString()

describe('parseShelfParams', () => {
  it('reads the defaults from an empty query', () => {
    expect(parse('')).toEqual({
      query: null,
      filters: {},
      sort: { value: 'added', direction: 'desc' },
      seed: null,
      dim: null,
      game: null,
      at: null,
      show: 'owned',
    })
  })

  it('reads every param', () => {
    expect(
      parse(
        'q=zelda&status=finished&platform=Nintendo+64&tag=play_style/rpg&show=want&sort=title&dir=asc&seed=7&dim=1&game=mario&at=n64',
      ),
    ).toEqual({
      query: 'zelda',
      filters: {
        status: 'finished',
        platform: 'Nintendo 64',
        play_style: 'rpg',
      },
      sort: { value: 'title', direction: 'asc' },
      seed: 7,
      dim: true,
      game: 'mario',
      at: 'n64',
      show: 'want',
    })
  })

  it('treats a value the shelf does not know as the default', () => {
    const read = parse(
      'status=lost&sort=sideways&seed=abc&tag=play_style/nope&dim=maybe',
    )
    expect(read.filters).toEqual({})
    expect(read.sort.value).toBe('added')
    expect(read.seed).toBeNull()
    expect(read.dim).toBeNull()
  })

  it('reads show=want, and an older ?want=1 or want=true as the same tab', () => {
    expect(parse('show=want').show).toBe('want')
    expect(parse('want=1').show).toBe('want')
    expect(parse('want=true').show).toBe('want')
  })

  it('reads an unknown show as owned, and no longer filters on want', () => {
    expect(parse('show=lost').show).toBe('owned')
    expect(parse('want=0').show).toBe('owned')
    expect(parse('want=1').filters).toEqual({})
  })

  it('reads dim=0 as an explicit off', () => {
    expect(parse('dim=0').dim).toBe(false)
  })
})

describe('writeShelfParams', () => {
  it('writes dim only where it differs from the stored preference', () => {
    expect(write({ dim: true, dimPref: true })).toBe('')
    expect(write({ dim: false, dimPref: true })).toBe('dim=0')
    expect(write({ dim: true, dimPref: false })).toBe('dim=1')
    expect(parse('dim=0').dim).toBe(false)
  })

  it('drops an older want key and writes show=want in its place', () => {
    expect(write({ show: 'want' }, 'want=1')).toBe('show=want')
    expect(write({ show: 'owned' }, 'show=want&want=1')).toBe('')
  })

  it('writes nothing for the defaults', () => {
    expect(write({})).toBe('')
  })

  it('writes each non-default value', () => {
    const text = write({
      query: 'zelda',
      filters: {
        status: 'finished',
        platform: 'Nintendo 64',
        play_style: 'rpg',
      },
      show: 'want',
      sort: { value: 'random', direction: 'desc' },
      seed: 9,
      dim: true,
      game: 'mario',
      at: 'tv',
    })
    expect(Object.fromEntries(new URLSearchParams(text))).toEqual({
      q: 'zelda',
      status: 'finished',
      platform: 'Nintendo 64',
      tag: 'play_style/rpg',
      show: 'want',
      sort: 'random',
      seed: '9',
      dim: '1',
      game: 'mario',
      at: 'tv',
    })
  })

  it('writes the seed only for Random, and dir only when ascending', () => {
    expect(write({ sort: { value: 'title', direction: 'asc' } })).toBe(
      'sort=title&dir=asc',
    )
  })

  it('keeps params it does not own and drops stale ones it does', () => {
    expect(write({}, 'view=spines&quality=low&status=active&seed=3')).toBe(
      'view=spines&quality=low',
    )
  })

  it('round-trips through parse', () => {
    const state = {
      query: 'a b',
      filters: { status: 'active' },
      show: 'want',
      sort: { value: 'rating', direction: 'asc' },
      seed: 5,
      dim: true,
      game: 'x',
      at: null,
    }
    const read = parse(write(state))
    expect(read.query).toBe('a b')
    expect(read.filters).toEqual(state.filters)
    expect(read.sort).toEqual(state.sort)
    expect(read.dim).toBe(true)
    expect(read.game).toBe('x')
  })
})

describe('the time-to-beat sort', () => {
  it('is read from the URL', () => {
    expect(parse('sort=ttb&dir=asc').sort).toEqual({
      value: 'ttb',
      direction: 'asc',
    })
  })
})

describe('decade and studio filters', () => {
  it('reads them, and drops a decade that is not one', () => {
    expect(parse('decade=1990s&studio=Rare').filters).toEqual({
      decade: '1990s',
      studio: 'Rare',
    })
    expect(parse('decade=nineties').filters).toEqual({})
    expect(parse('decade=&studio=').filters).toEqual({})
  })

  it('writes them and round-trips', () => {
    const filters = { decade: '1990s', studio: 'Rare Ltd' }
    const text = write({ filters })
    expect(text).toBe('decade=1990s&studio=Rare+Ltd')
    expect(parse(text).filters).toEqual(filters)
  })
})
