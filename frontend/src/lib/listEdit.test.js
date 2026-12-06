import { describe, expect, it } from 'vitest'
import {
  HITS_SHOWN,
  entriesPayload,
  entryFrom,
  listable,
  moveEntry,
  searchListable,
} from './listEdit.js'

const item = (id, title, extra = {}) => ({
  id,
  title,
  type: 'game',
  status: 'finished',
  owned_format: 'physical',
  ...extra,
})

describe('moveEntry', () => {
  const rows = ['a', 'b', 'c']
  it('moves one place up or down', () => {
    expect(moveEntry(rows, 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveEntry(rows, 1, 1)).toEqual(['a', 'c', 'b'])
  })
  it('stays put at either end, and never mutates', () => {
    expect(moveEntry(rows, 0, -1)).toBe(rows)
    expect(moveEntry(rows, 2, 1)).toBe(rows)
    expect(moveEntry(rows, 9, 1)).toBe(rows)
    expect(rows).toEqual(['a', 'b', 'c'])
  })
})

describe('searchListable', () => {
  const items = [
    item('1', 'Metroid Prime'),
    item('2', 'Super Metroid'),
    item('3', 'Metroid Dread', { status: 'backlog', owned_format: 'none' }),
    item('4', 'Metroid Fusion', { type: 'comic' }),
    item('5', 'Metroid II', { owned_format: 'physical', status: 'backlog' }),
  ]
  it('offers listable games whose title holds the query, prefix first', () => {
    expect(searchListable(items, 'metroid', []).map((row) => row.id)).toEqual([
      '5',
      '1',
      '2',
    ])
  })
  it('leaves out games already on the list, wants and other types', () => {
    const ids = searchListable(items, 'METROID', ['1']).map((row) => row.id)
    expect(ids).not.toContain('1')
    expect(ids).not.toContain('3')
    expect(ids).not.toContain('4')
  })
  it('offers nothing for an empty query, and caps the hits', () => {
    expect(searchListable(items, '   ', [])).toEqual([])
    const many = Array.from({ length: 20 }, (_, n) =>
      item(`g${n}`, `Game ${n}`),
    )
    expect(searchListable(many, 'game', [])).toHaveLength(HITS_SHOWN)
  })
  it('knows a game I no longer own is listable', () => {
    expect(listable(item('x', 'Sold', { owned_format: 'none' }))).toBe(true)
  })
})

describe('entriesPayload', () => {
  it('sends the whole set in order, trimming notes and dropping empty ones', () => {
    expect(
      entriesPayload([
        { item_id: 'a', note: '  Best  ' },
        { item_id: 'b', note: '   ' },
        { item_id: 'c' },
      ]),
    ).toEqual({
      entries: [
        { item_id: 'a', note: 'Best' },
        { item_id: 'b' },
        { item_id: 'c' },
      ],
    })
  })
})

describe('entryFrom', () => {
  it('reads an API entry and an item row alike', () => {
    expect(
      entryFrom({
        item_id: 'a',
        title: 'A',
        cover_url: null,
        is_public: false,
        note: 'n',
      }),
    ).toEqual({
      item_id: 'a',
      title: 'A',
      cover_url: null,
      is_public: false,
      note: 'n',
    })
    expect(entryFrom(item('b', 'B'))).toMatchObject({ item_id: 'b', note: '' })
  })
})
