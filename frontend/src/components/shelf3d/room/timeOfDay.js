import * as THREE from 'three'
import { SUN_DIR } from './lighting.js'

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

// The hour mapping lives in `../lightPresets.js` (three-free, so the Light
// control and its hook import no three.js); re-exported for the scene.
export { PRESET_NAMES, presetAt } from '../lightPresets.js'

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
 * The theme's own look, as a look: its raw colours and intensities, the sun
 * along `SUN_DIR`. `RoomTime` writes it once when the light goes back to
 * `null`, so nothing of a preset stays on screen.
 *
 * @param {typeof import('./lighting.js').THEMES.dark} themeDef A `THEMES` entry.
 */
export function ownLook(themeDef) {
  return {
    elev: (Math.asin(-SUN_DIR.y) * 180) / Math.PI,
    yaw: (Math.atan2(SUN_DIR.z, SUN_DIR.x) * 180) / Math.PI,
    sun: new THREE.Color(themeDef.sun),
    sunI: themeDef.sunI,
    hemiSky: new THREE.Color(themeDef.hemiSky),
    hemiGround: new THREE.Color(themeDef.hemiGround),
    hemiI: themeDef.hemi,
    env: themeDef.env,
    bg: new THREE.Color(themeDef.bg),
    exp: themeDef.exposure,
    sky0: new THREE.Color(themeDef.sky[0]),
    sky1: new THREE.Color(themeDef.sky[1]),
    skyI: themeDef.skyI,
    blind: new THREE.Color(themeDef.blind),
    blindI: themeDef.blindI,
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
