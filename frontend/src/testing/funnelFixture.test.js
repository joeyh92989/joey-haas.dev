import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LITERAL_FUNNEL } from './funnelFixture.js'

// The backend test pins the same file against the real planner, so the two
// copies cannot drift apart without one of the suites failing.
// Vitest runs from frontend/.
describe('the funnel fixture', () => {
  it('is the JSON file the backend test pins', () => {
    const shared = JSON.parse(
      readFileSync(
        resolve('../backend/tests/fixtures/funnel_literal.json'),
        'utf8',
      ),
    )
    expect(LITERAL_FUNNEL).toEqual(shared)
  })
})
