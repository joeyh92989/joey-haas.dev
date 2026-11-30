import { describe, expect, it } from 'vitest'
import shared from '../../../backend/tests/fixtures/whatif.json'
import { WHATIF } from './whatIfFixture.js'

// The backend test pins the same JSON file against the real route, so the
// two copies cannot drift apart without one of the suites failing.
describe('the what-if fixture', () => {
  it('is the JSON file the backend test pins', () => {
    expect(WHATIF).toEqual(shared)
  })
})
