import * as THREE from 'three'

/** How far a preset pulls the site theme's colours (0 is the theme, 1 the preset). */
export const MIX = 0.75

/** The base sun's heading in degrees (`SUN_DIR` in `lighting.js`: 0.74, 0.49 in x, z). */
export const BASE_YAW = 33.5

/**
 * The four times of day (#856), tuned by screenshot. `elev` is degrees below
 * the horizon the sun's light travels, `yaw` an offset from `BASE_YAW`. The
 * `*M` and `env`/`exp`/`skyI`/`blindI` fields multiply the theme's own
 * intensities; every colour is pulled `MIX` of the way from the theme's own.
 */
export const PRESETS = {
  morning: {
    elev: 27,
    yaw: -4,
    sun: 0xffeccc,
    sunM: 0.95,
    hemiSky: 0xcfe6ff,
    hemiGround: 0xb9ad9c,
    hemiM: 1,
    env: 0.9,
    bg: 0xb8d4f5,
    exp: 1.02,
    sky: [0x9fd0ff, 0xffeccf],
    skyI: 1.1,
    blind: 0xfff2d8,
    blindI: 0.8,
  },
  golden: {
    elev: 12,
    yaw: 2,
    sun: 0xff8a24,
    sunM: 1.25,
    hemiSky: 0xffc888,
    hemiGround: 0xa8643c,
    hemiM: 0.85,
    env: 0.75,
    bg: 0xe8a870,
    exp: 1.02,
    sky: [0xffb860, 0xff7a30],
    skyI: 1.15,
    blind: 0xffb060,
    blindI: 0.9,
  },
  dusk: {
    elev: 4,
    yaw: 16,
    sun: 0xff4f78,
    sunM: 0.6,
    hemiSky: 0x8a5fc8,
    hemiGround: 0x5a2f60,
    hemiM: 0.55,
    env: 0.5,
    bg: 0x33245c,
    exp: 0.9,
    sky: [0x4a3f9a, 0xff6a70],
    skyI: 0.85,
    blind: 0xd0608a,
    blindI: 0.55,
  },
  night: {
    elev: 30,
    yaw: 4,
    sun: 0x9db4ff,
    sunM: 0.4,
    hemiSky: 0x3a4cb0,
    hemiGround: 0x1e1e50,
    hemiM: 0.34,
    env: 0.28,
    bg: 0x080b22,
    exp: 0.85,
    sky: [0x070b24, 0x18245e],
    skyI: 0.5,
    blind: 0x3a48b0,
    blindI: 0.3,
  },
}

/** The preset names, in the order of the day. */
export const PRESET_NAMES = ['morning', 'golden', 'dusk', 'night']

/**
 * The preset for a local hour (fixed hours, no network): 06:00-14:59 morning,
 * 15:00-17:59 golden, 18:00-20:59 dusk, 21:00-05:59 night. Takes a whole or
 * fractional hour 0 to 24.
 *
 * @param {number} hour
 * @returns {'morning' | 'golden' | 'dusk' | 'night'}
 */
export function presetAt(hour) {
  if (hour >= 6 && hour < 15) return 'morning'
  if (hour >= 15 && hour < 18) return 'golden'
  if (hour >= 18 && hour < 21) return 'dusk'
  return 'night'
}

const COLOURS = ['sun', 'hemiSky', 'hemiGround', 'bg', 'sky0', 'sky1', 'blind']
const NUMBERS = ['elev', 'yaw', 'sunI', 'hemiI', 'env', 'exp', 'skyI', 'blindI']

/** A theme colour pulled `MIX` of the way to the preset's. */
const mixed = (a, b) => new THREE.Color(a).lerp(new THREE.Color(b), MIX)

/**
 * The look of a preset on a theme: the theme's own colours pulled `MIX` toward
 * the preset's, the theme's intensities multiplied by the preset's. A look is
 * plain numbers and `THREE.Color`s (`elev` and `yaw` in degrees, `yaw`
 * absolute), so `lerpLook` can blend two of them.
 *
 * @param {typeof import('./lighting.js').THEMES.dark} themeDef A `THEMES` entry.
 * @param {typeof PRESETS.morning} preset A `PRESETS` entry.
 */
export function lookFor(themeDef, preset) {
  return {
    elev: preset.elev,
    yaw: BASE_YAW + preset.yaw,
    sun: mixed(themeDef.sun, preset.sun),
    sunI: themeDef.sunI * preset.sunM,
    hemiSky: mixed(themeDef.hemiSky, preset.hemiSky),
    hemiGround: mixed(themeDef.hemiGround, preset.hemiGround),
    hemiI: themeDef.hemi * preset.hemiM,
    env: themeDef.env * preset.env,
    bg: mixed(themeDef.bg, preset.bg),
    exp: themeDef.exposure * preset.exp,
    sky0: mixed(themeDef.sky[0], preset.sky[0]),
    sky1: mixed(themeDef.sky[1], preset.sky[1]),
    skyI: themeDef.skyI * preset.skyI,
    blind: mixed(themeDef.blind, preset.blind),
    blindI: themeDef.blindI * preset.blindI,
  }
}

/**
 * Blends two looks: `k` 0 is `a`, 1 is `b`. Writes into `out` (a look, made
 * by `lookFor` or a previous call) and returns it, or makes a new look.
 */
export function lerpLook(a, b, k, out = null) {
  out ??= lookFor(DUMMY_THEME, PRESETS.morning)
  for (const key of NUMBERS) out[key] = a[key] * (1 - k) + b[key] * k
  for (const key of COLOURS) {
    // exact at both ends, so a settled fade is the goal itself
    if (k <= 0) out[key].copy(a[key])
    else if (k >= 1) out[key].copy(b[key])
    else out[key].copy(a[key]).lerp(b[key], k)
  }
  return out
}

// A shape-only theme so `lerpLook` can allocate an output look; every field is overwritten.
const DUMMY_THEME = {
  sun: 0,
  sunI: 0,
  hemi: 0,
  hemiSky: 0,
  hemiGround: 0,
  env: 0,
  bg: 0,
  exposure: 0,
  sky: [0, 0],
  skyI: 0,
  blind: 0,
  blindI: 0,
}
