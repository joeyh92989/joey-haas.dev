import { describe, expect, it } from 'vitest'
import shared from '../../../backend/tests/fixtures/funnel_literal.json'
import { LITERAL_FUNNEL } from './funnelFixture.js'

// The backend test pins the same JSON file against the real planner, so the
// two copies cannot drift apart without one of the suites failing. The import
// is resolved from this file, so it holds whichever directory vitest runs from.
describe('the funnel fixture', () => {
  it('is the JSON file the backend test pins', () => {
    expect(LITERAL_FUNNEL).toEqual(shared)
  })
})
