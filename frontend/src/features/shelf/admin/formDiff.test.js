import { describe, expect, it } from 'vitest'
import { changedPayload } from './formDiff.js'

describe('changedPayload', () => {
  it('keeps only the keys whose value changed', () => {
    expect(
      changedPayload(
        { title: 'A', rating: 7, notes: null },
        { title: 'A', rating: 8, notes: null },
      ),
    ).toEqual({ rating: 8 })
  })

  it('compares arrays and nulls by value', () => {
    expect(
      changedPayload(
        { tags: ['a', 'b'], notes: null },
        { tags: ['a', 'b'], notes: null },
      ),
    ).toEqual({})
    expect(changedPayload({ tags: ['a'] }, { tags: ['a', 'b'] })).toEqual({
      tags: ['a', 'b'],
    })
    expect(changedPayload({ notes: null }, { notes: '' })).toEqual({
      notes: '',
    })
  })

  it('looks only at the keys it is given', () => {
    expect(changedPayload({ a: 1, b: 1 }, { a: 2, b: 2 }, ['b'])).toEqual({
      b: 2,
    })
  })

  it('takes the keys from the new payload by default', () => {
    expect(changedPayload({ a: 1, gone: 1 }, { a: 1, added: 1 })).toEqual({
      added: 1,
    })
  })
})
