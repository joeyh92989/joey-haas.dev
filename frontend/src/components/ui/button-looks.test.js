import { describe, expect, it } from 'vitest'
import * as closet from '../closetClasses.js'
import * as looks from './button-looks.js'
import * as garment from './garment-text.js'

describe('closetClasses re-exports the public looks (#729)', () => {
  it('gives the same class strings as the public modules', () => {
    expect(closet.chipBtn).toBe(looks.chipBtn)
    expect(closet.GARMENT_NAME_TEXT).toBe(garment.GARMENT_NAME_TEXT)
    expect(closet.GARMENT_STAT).toBe(garment.GARMENT_STAT)
    for (const kind of ['primary', 'plain', 'ghost', 'danger'])
      for (const size of ['default', 'sm', 'xs'])
        expect(closet.btn(kind, size)).toBe(looks.btn(kind, size))
    expect(closet.btn).toBe(looks.btn)
  })

  it('keeps the phone tap height on the buttons that had it', () => {
    expect(looks.btn('plain')).toContain(looks.TAP)
    expect(looks.btn('plain', 'xs')).not.toContain(looks.TAP)
    expect(looks.chipBtn).toContain(looks.TAP)
  })
})
