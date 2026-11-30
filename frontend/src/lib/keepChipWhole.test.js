import { describe, expect, it } from 'vitest'
import { keepChipWhole } from './keepChipWhole.js'

function row({ left, right, scrollWidth = 600, clientWidth = 300 }) {
  return {
    scrollLeft: 100,
    scrollWidth,
    clientWidth,
    getBoundingClientRect: () => ({ left, right }),
  }
}
const chip = (left, right) => ({
  getBoundingClientRect: () => ({ left, right }),
})

describe('keepChipWhole', () => {
  it('scrolls the row left until a chip cut off on the left and its ring show', () => {
    const r = row({ left: 0, right: 300 })
    keepChipWhole({ currentTarget: r, target: chip(-10, 60) })
    expect(r.scrollLeft).toBe(100 - 16)
  })

  it('scrolls the row right for a chip cut off on the right', () => {
    const r = row({ left: 0, right: 300 })
    keepChipWhole({ currentTarget: r, target: chip(250, 340) })
    expect(r.scrollLeft).toBe(100 + 46)
  })

  it('leaves a whole chip, and a row that does not scroll, alone', () => {
    const r = row({ left: 0, right: 300 })
    keepChipWhole({ currentTarget: r, target: chip(100, 180) })
    expect(r.scrollLeft).toBe(100)
    const flat = row({ left: 0, right: 300, scrollWidth: 300 })
    keepChipWhole({ currentTarget: flat, target: chip(-10, 60) })
    expect(flat.scrollLeft).toBe(100)
  })
})
