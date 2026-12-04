import { describe, expect, it } from 'vitest'
import { aspectBucket } from './useElementAspect.js'

describe('aspectBucket', () => {
  it('rounds to a tenth', () => {
    expect(aspectBucket(1136, 675, 1)).toBe(1.7)
    expect(aspectBucket(350, 467, 1)).toBe(0.7)
  })
  it('falls back when the element has no size', () => {
    expect(aspectBucket(0, 0, 1.3)).toBe(1.3)
    expect(aspectBucket(100, 0, 1.3)).toBe(1.3)
  })
})
