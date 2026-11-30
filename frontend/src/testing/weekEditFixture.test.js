import { describe, expect, it } from 'vitest'
import shared from '../../../backend/tests/fixtures/week_edit.json'
import { WEEK_EDIT } from './weekEditFixture.js'

// The backend test pins the same JSON file against the real routes.
describe('the week edit fixture', () => {
  it('has the same keys as the JSON file the backend test pins', () => {
    expect(Object.keys(WEEK_EDIT)).toEqual(Object.keys(shared))
    expect(WEEK_EDIT).toEqual(shared)
  })
})
