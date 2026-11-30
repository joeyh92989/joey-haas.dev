import { describe, expect, it } from 'vitest'
import shared from '../../../backend/tests/fixtures/week_read.json'
import { WEEK_READ } from './weekFixture.js'

// The backend test pins the same JSON file against the real route, so the
// two copies cannot drift apart without one of the suites failing.
describe('the week fixture', () => {
  it('is the JSON file the backend test pins', () => {
    expect(WEEK_READ).toEqual(shared)
  })
})
