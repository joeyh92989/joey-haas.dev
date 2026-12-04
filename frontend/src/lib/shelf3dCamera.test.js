import { describe, expect, it } from 'vitest'
import {
  cameraDistance,
  ease,
  lerp3,
  panCorrection,
  panLimits,
  presetCounts,
} from './shelf3dCamera.js'

describe('shelf3dCamera', () => {
  it('measures the distance to the target', () => {
    expect(
      cameraDistance({ position: [0, 0, 5], target: [0, 0, 1] }),
    ).toBeCloseTo(4)
  })

  it('eases from 0 to 1 and clamps', () => {
    expect(ease(-1)).toBe(0)
    expect(ease(0.5)).toBe(0.5)
    expect(ease(2)).toBe(1)
  })

  it('lerps vectors', () => {
    expect(lerp3([0, 2, 4], [2, 4, 8], 0.5)).toEqual([1, 3, 6])
  })

  it('leaves an inside target alone and pulls an outside one back', () => {
    const limits = panLimits({ width: 4, height: 3 }, -0.9)
    expect(panCorrection([0, 1, -0.9], limits)).toEqual([0, 0, 0])
    const fix = panCorrection([3, -1, 5], limits)
    expect(fix[0]).toBeCloseTo(-1)
    expect(fix[1]).toBeCloseTo(1)
    expect(fix[2]).toBeCloseTo(-4.9)
  })

  it('counts the games each preset frames', () => {
    expect(
      presetCounts([
        { status: 'active', favorite: true },
        { status: 'active' },
        { favorite: true },
        {},
      ]),
    ).toEqual({ all: 4, playing: 2, favorites: 2 })
  })
})
