// `cx` merges nothing, so a property set by a base string and again by a
// state's string is decided by the order of the sheet (frontend/CLAUDE.md).
import { describe, expect, it } from 'vitest'
import { cn } from '../../lib/utils.js'
import {
  SANDBOX_MARK,
  SANDBOX_MARKS,
  SANDBOX_PIECE,
  SANDBOX_PIECE_STATUS,
} from './sandboxClasses.js'

const BORDER_COLOUR = /^border-(current|foreground|border|\(--)/

describe('state classes', () => {
  it('leaves the colour of a mark’s border to the state', () => {
    expect(
      SANDBOX_MARK.split(' ').filter((c) => BORDER_COLOUR.test(c)),
    ).toEqual([])
    for (const [state, classes] of Object.entries(SANDBOX_MARKS))
      expect(
        classes.split(' ').filter((c) => BORDER_COLOUR.test(c)),
        state,
      ).toHaveLength(1)
  })

  it('leaves a piece’s border colour, ground and padding to the state', () => {
    const shared = /^(bg-|p-|px-|py-|p[trbl]-)/
    expect(
      SANDBOX_PIECE.split(' ').filter(
        (c) => shared.test(c.split(']:').pop()) || BORDER_COLOUR.test(c),
      ),
    ).toEqual([])
    for (const [state, classes] of Object.entries(SANDBOX_PIECE_STATUS)) {
      const tokens = classes.split(' ')
      expect(
        tokens.filter((c) => BORDER_COLOUR.test(c)),
        state,
      ).toHaveLength(1)
      expect(
        tokens.filter((c) => c.startsWith('bg-')),
        state,
      ).toHaveLength(1)
      // Nothing is dropped by a merge, so nothing is set twice.
      const whole = `${SANDBOX_PIECE} ${classes}`
      expect(cn(whole).split(' '), state).toHaveLength(whole.split(' ').length)
    }
  })
})
