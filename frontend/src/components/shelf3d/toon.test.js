import { describe, expect, it } from 'vitest'
import { NearestFilter } from 'three'
import { gradientMap, outlineMaterial, toonMaterial } from './toon.js'

describe('toon helpers', () => {
  it('builds a three-texel nearest-filtered gradient, cached per step count', () => {
    const map = gradientMap(3)
    expect(map.image.width).toBe(3)
    expect(map.image.data.length).toBe(3)
    expect(Array.from(map.image.data)).toEqual([64, 153, 255])
    expect(map.minFilter).toBe(NearestFilter)
    expect(map.magFilter).toBe(NearestFilter)
    expect(gradientMap(3)).toBe(map)
    expect(gradientMap(4).image.width).toBe(4)
  })

  it('makes a toon material that uses the gradient', () => {
    const m = toonMaterial('#ff9900')
    expect(m.color.getHexString()).toBe('ff9900')
    expect(m.gradientMap).toBe(gradientMap(3))
  })

  it('makes a back-face, unlit outline material', () => {
    const m = outlineMaterial('#000000')
    expect(m.side).toBe(1) // BackSide
    expect(m.type).toBe('MeshBasicMaterial')
    expect(m.polygonOffset).toBe(true)
    expect(m.polygonOffsetFactor).toBe(1)
    expect(m.polygonOffsetUnits).toBe(1)
  })
})
