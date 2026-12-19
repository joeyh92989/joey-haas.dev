import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { THEMES } from './lighting.js'
import {
  BASE_YAW,
  MIX,
  PRESETS,
  PRESET_NAMES,
  lerpLook,
  lookFor,
  ownLook,
  presetAt,
} from './timeOfDay.js'

describe('presetAt', () => {
  it.each([
    [0, 'night'],
    [5, 'night'],
    [5.99, 'night'],
    [6, 'morning'],
    [14, 'morning'],
    [14.99, 'morning'],
    [15, 'golden'],
    [17, 'golden'],
    [18, 'dusk'],
    [20, 'dusk'],
    [21, 'night'],
    [23, 'night'],
  ])('hour %s is %s', (hour, name) => {
    expect(presetAt(hour)).toBe(name)
  })

  it('only names presets that exist', () => {
    expect(PRESET_NAMES).toEqual(Object.keys(PRESETS))
    for (let h = 0; h < 24; h++) expect(PRESETS[presetAt(h)]).toBeTruthy()
  })
})

describe('lookFor', () => {
  const look = lookFor(THEMES.dark, PRESETS.golden, 'dark')

  it('pulls the theme colours MIX of the way to the preset', () => {
    const p = PRESETS.golden.dark
    const mix = p.mix ?? MIX
    const expected = new THREE.Color(THEMES.dark.sun).lerp(
      new THREE.Color(p.sun),
      mix,
    )
    expect(look.sun.equals(expected)).toBe(true)
    expect(
      look.sky0.equals(
        new THREE.Color(THEMES.dark.sky[0]).lerp(
          new THREE.Color(p.sky[0]),
          mix,
        ),
      ),
    ).toBe(true)
  })

  it('multiplies the theme intensities by the preset factors', () => {
    expect(look.sunI).toBeCloseTo(THEMES.dark.sunI * PRESETS.golden.dark.sunM)
    expect(look.hemiI).toBeCloseTo(THEMES.dark.hemi * PRESETS.golden.dark.hemiM)
    expect(look.env).toBeCloseTo(THEMES.dark.env * PRESETS.golden.dark.env)
    expect(look.exp).toBeCloseTo(THEMES.dark.exposure * PRESETS.golden.dark.exp)
    expect(look.skyI).toBeCloseTo(THEMES.dark.skyI * PRESETS.golden.dark.skyI)
    expect(look.blindI).toBeCloseTo(
      THEMES.dark.blindI * PRESETS.golden.dark.blindI,
    )
  })

  it('takes the sun angle from the preset, the yaw from the base heading', () => {
    expect(look.elev).toBe(PRESETS.golden.dark.elev)
    expect(look.yaw).toBe(BASE_YAW + PRESETS.golden.dark.yaw)
  })

  it('defaults the mix to MIX and takes the preset own', () => {
    expect(PRESETS.golden.light.mix).toBeUndefined()
    const own = { ...PRESETS.golden, dark: { ...PRESETS.golden.dark, mix: 0 } }
    const flat = lookFor(THEMES.dark, own, 'dark')
    expect(flat.bg.equals(new THREE.Color(THEMES.dark.bg))).toBe(true)
  })

  it('keeps the theme in the look (dark and light differ)', () => {
    const light = lookFor(THEMES.light, PRESETS.golden, 'light')
    expect(light.sunI).not.toBe(look.sunI)
    expect(light.bg.equals(look.bg)).toBe(false)
  })
})

const LIGHT_TODAY = {
  morning: {
    elev: 27,
    yaw: 29.5,
    sun: '#ffe6c1',
    sunI: 12.35,
    hemiSky: '#dce9f7',
    hemiGround: '#bdac98',
    hemiI: 1.25,
    env: 0.45,
    bg: '#bed5f4',
    exp: 0.918,
    sky0: '#bddaf7',
    sky1: '#ffeac8',
    skyI: 1.375,
    blind: '#ffeed1',
    blindI: 0.56,
  },
  golden: {
    elev: 12,
    yaw: 35.5,
    sun: '#ffa156',
    sunI: 16.25,
    hemiSky: '#ffd3a2',
    hemiGround: '#b17a59',
    hemiI: 1.0625,
    env: 0.375,
    bg: '#e2b59e',
    exp: 0.918,
    sky0: '#ffca8e',
    sky1: '#ff9d65',
    skyI: 1.4375,
    blind: '#ffbe7e',
    blindI: 0.63,
  },
  dusk: {
    elev: 4,
    yaw: 49.5,
    sun: '#ff8282',
    sunI: 7.8,
    hemiSky: '#b196cd',
    hemiGround: '#82616d',
    hemiI: 0.6875,
    env: 0.25,
    bg: '#767695',
    exp: 0.81,
    sky0: '#958dae',
    sky1: '#ff9484',
    skyI: 1.0625,
    blind: '#dd9097',
    blindI: 0.385,
  },
  night: {
    elev: 30,
    yaw: 37.5,
    sun: '#bcbdeb',
    sunI: 5.2,
    hemiSky: '#918fbc',
    hemiGround: '#6e5d63',
    hemiI: 0.425,
    env: 0.14,
    bg: '#6f7385',
    exp: 0.765,
    sky0: '#89857a',
    sky1: '#8b7d79',
    skyI: 0.625,
    blind: '#9186b2',
    blindI: 0.21,
  },
}

const DARK_MORNING_BEFORE = {
  elev: 27,
  yaw: 29.5,
  sun: '#ede0da',
  sunI: 8.55,
  hemiSky: '#bfd4fb',
  hemiGround: '#a79b99',
  hemiI: 0.66,
  env: 0.198,
  bg: '#a2bbda',
  exp: 0.7752,
  sky0: '#95c0fb',
  sky1: '#e2d2c6',
  skyI: 0.99,
  blind: '#e6dce0',
  blindI: 0.496,
}

const hex = (c) => c.getHexString()
/** Relative luminance of a colour (linear components, Rec. 709 weights). */
const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
/** Blue over red: above 1 is a blue (lavender) cast, below 1 a warm one. */
const blueOverRed = (c) => c.b / c.r
const COLOUR_KEYS = [
  'sun',
  'hemiSky',
  'hemiGround',
  'bg',
  'sky0',
  'sky1',
  'blind',
]

describe('light theme presets are unchanged (#1257)', () => {
  for (const name of PRESET_NAMES) {
    it(`${name} matches today's numbers`, () => {
      const look = lookFor(THEMES.light, PRESETS[name], 'light')
      const want = LIGHT_TODAY[name]
      for (const [key, value] of Object.entries(want)) {
        if (COLOUR_KEYS.includes(key))
          expect(hex(look[key])).toBe(value.slice(1))
        else expect(look[key]).toBeCloseTo(value, 3)
      }
    })
  }
})

describe('dark theme presets read as their time of day (#1257)', () => {
  const look = (name) => lookFor(THEMES.dark, PRESETS[name], 'dark')
  const before = DARK_MORNING_BEFORE

  it('dark morning is brighter than before, with a lit sky and bg', () => {
    const m = look('morning')
    expect(m.hemiI).toBeGreaterThan(before.hemiI * 1.5)
    expect(m.env).toBeGreaterThan(before.env * 1.5)
    expect(m.hemiI * m.exp).toBeGreaterThan(before.hemiI * before.exp * 1.5)
    expect(luma(m.bg)).toBeGreaterThan(luma(new THREE.Color(before.bg)))
    expect(luma(m.hemiSky)).toBeGreaterThan(
      luma(new THREE.Color(before.hemiSky)),
    )
  })

  it('dark morning is warm white: the blue cast of the lavender is gone', () => {
    const m = look('morning')
    for (const key of ['sun', 'hemiSky', 'sky1', 'blind']) {
      expect(blueOverRed(m[key])).toBeLessThan(
        blueOverRed(new THREE.Color(before[key])),
      )
    }
    expect(blueOverRed(m.sun)).toBeLessThan(1)
    expect(blueOverRed(m.hemiSky)).toBeLessThan(1.2)
    // the bg stays a pale sky blue, but well short of the old violet cast
    expect(blueOverRed(m.bg)).toBeLessThan(
      blueOverRed(new THREE.Color(before.bg)),
    )
  })

  it('golden is orange, dusk is rose and violet, night is deep blue', () => {
    const g = look('golden')
    expect(g.sun.r).toBeGreaterThan(g.sun.g)
    expect(g.sun.g).toBeGreaterThan(g.sun.b)
    expect(blueOverRed(g.hemiSky)).toBeLessThan(0.6)
    const d = look('dusk')
    expect(d.sun.r).toBeGreaterThan(d.sun.b)
    expect(d.hemiSky.b).toBeGreaterThan(d.hemiSky.g)
    const n = look('night')
    expect(n.hemiSky.b).toBeGreaterThan(n.hemiSky.r * 2)
    expect(n.bg.b).toBeGreaterThan(n.bg.r * 2)
  })

  it('every dark preset stays darker than the same preset in light', () => {
    for (const name of PRESET_NAMES) {
      const d = look(name)
      const l = lookFor(THEMES.light, PRESETS[name], 'light')
      expect(d.exp).toBeLessThan(l.exp)
      expect(d.hemiI * d.exp).toBeLessThan(l.hemiI * l.exp)
    }
  })

  it('night is darker than dusk, and dusk darker than the day', () => {
    const lit = (name) => look(name).hemiI * look(name).exp
    expect(lit('dusk')).toBeGreaterThan(lit('night'))
    expect(lit('morning')).toBeGreaterThan(lit('night'))
  })
})

describe('the window fill light follows the preset (#1257)', () => {
  it('light presets keep the theme own fill', () => {
    for (const name of PRESET_NAMES) {
      const look = lookFor(THEMES.light, PRESETS[name], 'light')
      expect(look.fill.equals(new THREE.Color(THEMES.light.fill))).toBe(true)
      expect(look.fillI).toBeCloseTo(THEMES.light.fillI)
      expect(look.tvI).toBeCloseTo(THEMES.light.tvI)
    }
  })

  it('dark presets recolour and rescale it, so the blue fill stops tinting the room', () => {
    const own = new THREE.Color(THEMES.dark.fill)
    const morning = lookFor(THEMES.dark, PRESETS.morning, 'dark')
    const golden = lookFor(THEMES.dark, PRESETS.golden, 'dark')
    expect(blueOverRed(morning.fill)).toBeLessThan(blueOverRed(own) / 3)
    expect(blueOverRed(golden.fill)).toBeLessThan(blueOverRed(own) / 3)
    expect(morning.fillI).toBeLessThan(THEMES.dark.fillI)
    // the TV's blue glow does not fight the daylight
    expect(morning.tvI).toBeLessThan(THEMES.dark.tvI)
  })

  it('is part of a look: own look, lerp', () => {
    const a = ownLook(THEMES.dark)
    expect(a.fill.equals(new THREE.Color(THEMES.dark.fill))).toBe(true)
    expect(a.fillI).toBe(THEMES.dark.fillI)
    const b = lookFor(THEMES.dark, PRESETS.golden, 'dark')
    expect(lerpLook(a, b, 1).fill.equals(b.fill)).toBe(true)
    expect(lerpLook(a, b, 0.5).fillI).toBeCloseTo((a.fillI + b.fillI) / 2)
  })
})

describe('lerpLook', () => {
  const a = lookFor(THEMES.dark, PRESETS.morning, 'dark')
  const b = lookFor(THEMES.dark, PRESETS.night, 'dark')

  it('is a at 0 and b at 1', () => {
    expect(lerpLook(a, b, 0)).toEqual(a)
    expect(lerpLook(a, b, 1)).toEqual(b)
  })

  it('blends numbers and colours halfway', () => {
    const mid = lerpLook(a, b, 0.5)
    expect(mid.sunI).toBeCloseTo((a.sunI + b.sunI) / 2)
    expect(mid.bg.r).toBeCloseTo((a.bg.r + b.bg.r) / 2)
  })

  it('writes into the output look and returns it, leaving the inputs alone', () => {
    const out = lerpLook(a, a, 0)
    const before = a.sun.clone()
    expect(lerpLook(a, b, 1, out)).toBe(out)
    expect(out.sun.equals(b.sun)).toBe(true)
    expect(a.sun.equals(before)).toBe(true)
  })
})
