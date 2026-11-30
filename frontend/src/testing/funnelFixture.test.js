import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LITERAL_FUNNEL } from './funnelFixture.js'

// The backend test pins the same file against the real planner, so the two
// copies cannot drift apart without one of the suites failing. The path is
// relative to this file, so it holds whichever directory vitest runs from.
const SHARED = new URL(
  '../../../backend/tests/fixtures/funnel_literal.json',
  import.meta.url,
)

describe('the funnel fixture', () => {
  it('is the JSON file the backend test pins', () => {
    const shared = JSON.parse(readFileSync(SHARED, 'utf8'))
    expect(LITERAL_FUNNEL).toEqual(shared)
  })
})
