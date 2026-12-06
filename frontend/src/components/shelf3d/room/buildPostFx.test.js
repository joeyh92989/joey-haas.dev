import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { composers } = vi.hoisted(() => ({ composers: [] }))

vi.mock('three/examples/jsm/postprocessing/EffectComposer.js', () => ({
  EffectComposer: class {
    constructor() {
      this.passes = []
      this.setSize = vi.fn()
      this.setPixelRatio = vi.fn()
      this.render = vi.fn()
      this.dispose = vi.fn()
      composers.push(this)
    }
    addPass(pass) {
      this.passes.push(pass)
    }
  },
}))

import { GRADES, ROOM_FOCUS, buildPostFx } from './buildPostFx.js'
import { TIERS } from '../useQuality.js'

const renderer = () => ({
  info: { autoReset: true, reset: vi.fn() },
})
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(17, 16 / 9, 6, 140)
const size = { width: 1280, height: 720, dpr: 1 }
const build = (tier, extra = {}) =>
  buildPostFx({
    renderer: extra.renderer ?? renderer(),
    scene,
    camera,
    tier: TIERS[tier],
    theme: 'dark',
    size,
  })

beforeEach(() => {
  composers.length = 0
})

describe('buildPostFx', () => {
  it('chains scene, depth of field, bloom, grade and output on high', () => {
    const fx = build(0)
    expect(fx.passes.map((p) => p.constructor.name)).toEqual([
      'ScenePass',
      'ShaderPass',
      'UnrealBloomPass',
      'ShaderPass',
      'OutputPass',
    ])
    expect(composers[0].passes).toEqual(fx.passes)
    expect(fx.sceneTarget.samples).toBe(4)
    expect(fx.sceneTarget.depthTexture).toBeTruthy()
    expect(fx.dof.material.defines.TAPS).toBe(44)
  })

  it('takes the blur taps, MSAA and bloom from the tier', () => {
    const medium = build(1)
    expect(medium.dof.material.defines.TAPS).toBe(16)
    expect(medium.sceneTarget.samples).toBe(2)
    expect(medium.bloom).toBeTruthy()
    // Medium's bloom is half size.
    expect(medium.bloom.renderTargetBright.width).toBe(320)
    const low = build(2)
    expect(low.dof.material.defines.TAPS).toBe(0)
    expect(low.bloom).toBeNull()
    expect(low.passes.map((p) => p.constructor.name)).not.toContain(
      'UnrealBloomPass',
    )
  })

  it('counts its render targets: 14 with bloom, 3 without', () => {
    expect(build(0).targetCount).toBe(14)
    expect(build(1).targetCount).toBe(14)
    expect(build(2).targetCount).toBe(3)
  })

  it('resizes with the canvas and the pixel ratio', () => {
    const fx = build(0)
    expect(composers[0].setPixelRatio).toHaveBeenCalledWith(1)
    fx.setSize({ width: 800, height: 600, dpr: 2 })
    expect(composers[0].setPixelRatio).toHaveBeenLastCalledWith(2)
    expect(composers[0].setSize).toHaveBeenLastCalledWith(800, 600)
    expect(fx.dof.uniforms.texel.value.x).toBeCloseTo(1 / 1600)
    expect(fx.grade.uniforms.res.value.y).toBe(1200)
  })

  it('uses a gentler blur on a portrait stage', () => {
    const fx = build(0)
    const wide = fx.dof.uniforms.maxBlur.value / (720 / 666)
    fx.setSize({ width: 390, height: 520, dpr: 1 })
    const tall = fx.dof.uniforms.maxBlur.value / (520 / 666)
    expect(wide).toBeCloseTo(15)
    expect(tall).toBeCloseTo(9)
  })

  it('retunes the grade for each theme in place', () => {
    const fx = build(0)
    expect(fx.bloom.strength).toBe(GRADES.dark.bloom)
    fx.setTheme('light')
    expect(fx.bloom.strength).toBe(GRADES.light.bloom)
    expect(fx.bloom.threshold).toBe(GRADES.light.threshold)
    expect(fx.grade.uniforms.vig.value).toBe(GRADES.light.vig)
    expect(fx.dof.uniforms.dim.value).toBe(GRADES.light.dim)
  })

  describe('the focus pull', () => {
    it('keeps the whole room sharp at rest', () => {
      const fx = build(0)
      fx.render(0.016, { amount: 0, dist: 11 })
      const u = fx.dof.uniforms
      expect(u.focus.value).toBe(ROOM_FOCUS)
      expect(u.range.value).toBe(4)
      expect(u.show.value).toBe(0)
    })

    it('moves the focus onto the shown case and dims what is behind it', () => {
      const fx = build(0)
      fx.render(0.016, { amount: 1, dist: 10 })
      const u = fx.dof.uniforms
      expect(u.focus.value).toBe(10)
      expect(u.range.value).toBeCloseTo(0.8)
      expect(u.show.value).toBe(1)
      expect(u.showZ.value).toBe(12)
    })

    it('eases between the two as the case flies', () => {
      const fx = build(0)
      fx.render(0.016, { amount: 0.5, dist: 10 })
      expect(fx.dof.uniforms.focus.value).toBe(23)
      expect(fx.dof.uniforms.show.value).toBe(0.5)
    })

    it('pulls the bloom down while the cover wall is up, and back after', () => {
      const fx = build(0)
      fx.render(0.016, { amount: 1, dist: 36, wall: 1 })
      expect(fx.bloom.strength).toBeCloseTo(GRADES.dark.bloom * 0.3)
      fx.render(0.016, { amount: 0.5, dist: 36, wall: 0.5 })
      expect(fx.bloom.strength).toBeCloseTo(GRADES.dark.bloom * 0.65)
      fx.render(0.016, { amount: 0, dist: 36 })
      expect(fx.bloom.strength).toBe(GRADES.dark.bloom)
      fx.setTheme('light')
      fx.render(0.016, { amount: 1, dist: 36, wall: 1 })
      expect(fx.bloom.strength).toBeCloseTo(GRADES.light.bloom * 0.3)
    })

    it('dims the room behind the wall deeper where there is no blur', () => {
      const low = build(2)
      low.render(0.016, { amount: 1, dist: 36, wall: 1 })
      expect(low.dof.uniforms.dim.value).toBeCloseTo(GRADES.dark.dim * 0.7)
      low.render(0.016, { amount: 0, dist: 36, wall: 0 })
      expect(low.dof.uniforms.dim.value).toBe(GRADES.dark.dim)
      const high = build(0)
      high.render(0.016, { amount: 1, dist: 36, wall: 1 })
      expect(high.dof.uniforms.dim.value).toBe(GRADES.dark.dim)
    })

    it('still dims on the low tier, which has no blur taps', () => {
      const fx = build(2)
      fx.render(0.016, { amount: 1, dist: 10 })
      expect(fx.dof.uniforms.show.value).toBe(1)
      expect(fx.dof.material.defines.TAPS).toBe(0)
    })
  })

  it('draws a frame through the composer, resetting the info counters by hand', () => {
    const r = renderer()
    const fx = build(0, { renderer: r })
    expect(r.info.autoReset).toBe(false)
    fx.render(0.016, { seed: 7 })
    expect(r.info.reset).toHaveBeenCalledOnce()
    expect(composers[0].render).toHaveBeenCalledWith(0.016)
    expect(fx.grade.uniforms.seed.value).toBe(7)
  })

  it('keeps the grain still when nothing draws: the seed is only set by a render', () => {
    const fx = build(0)
    fx.render(0.016, { seed: 3 })
    const before = fx.grade.uniforms.seed.value
    // No render, no change: there is no clock uniform to advance.
    expect(fx.grade.uniforms.seed.value).toBe(before)
    expect(Object.keys(fx.grade.uniforms)).not.toContain('time')
  })

  it('frees every target and pass on dispose, and restores the info counters', () => {
    const r = renderer()
    const fx = build(0, { renderer: r })
    const spies = fx.passes.map((p) => vi.spyOn(p, 'dispose'))
    const target = vi.spyOn(fx.sceneTarget, 'dispose')
    const depth = vi.spyOn(fx.sceneTarget.depthTexture, 'dispose')
    const bright = vi.spyOn(fx.bloom.renderTargetBright, 'dispose')
    fx.dispose()
    for (const spy of spies) expect(spy).toHaveBeenCalledOnce()
    expect(target).toHaveBeenCalled()
    expect(depth).toHaveBeenCalled()
    expect(bright).toHaveBeenCalled()
    expect(composers[0].dispose).toHaveBeenCalledOnce()
    expect(r.info.autoReset).toBe(true)
  })
})
