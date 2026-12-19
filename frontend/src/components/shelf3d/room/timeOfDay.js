import * as THREE from 'three'
import { SUN_DIR } from './lighting.js'

/** How far a preset pulls the site theme's colours (0 is the theme, 1 the preset); a preset's `mix` overrides it. */
export const MIX = 0.75

/** The base sun's heading in degrees (`SUN_DIR` in `lighting.js`: 0.74, 0.49 in x, z). */
export const BASE_YAW = 33.5

/**
 * The four times of day (#856), tuned by screenshot, with a set of values for
 * each site theme (#1257). `elev` is degrees below the horizon the sun's light
 * travels, `yaw` an offset from `BASE_YAW`. The `*M` and `env`/`exp`/`skyI`/
 * `blindI` fields multiply the theme's own intensities; every colour is pulled
 * `mix` (default `MIX`) of the way from the theme's own. `light` is the
 * original afternoon look and does not move. `dark` is tuned on its own: the
 * dark theme's base intensities are dim and violet, so a dark preset pulls
 * further (`mix`) and lifts them (the multipliers above 1) until the room
 * reads as its hour, while staying below the light theme's exposure. `fill`
 * and `fillM` (optional) recolour and scale the window's fill light, which in
 * the dark theme is a strong blue that tints every wall, and `tvM` scales the
 * TV's blue glow; absent, they are the theme's own.
 */
export const PRESETS = {
  morning: {
    light: {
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
    dark: {
      mix: 1,
      elev: 27,
      yaw: -4,
      sun: 0xffe8c0,
      sunM: 1.1,
      hemiSky: 0xffe9cc,
      hemiGround: 0xb9ad9c,
      hemiM: 1.7,
      env: 1.5,
      bg: 0xcfdff5,
      exp: 1,
      sky: [0xb4d8ff, 0xfff0d8],
      skyI: 0.85,
      blind: 0xfff4dc,
      blindI: 0.55,
      fill: 0xffe6c4,

      fillM: 0.8,
      tvM: 0.45,
    },
  },
  golden: {
    light: {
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
    dark: {
      mix: 1,
      elev: 12,
      yaw: 2,
      sun: 0xff8a24,
      sunM: 1.5,
      hemiSky: 0xffa860,
      hemiGround: 0xb86a38,
      hemiM: 1.6,
      env: 0.5,
      bg: 0xe8a870,
      exp: 1.05,
      sky: [0xffb860, 0xff7a30],
      skyI: 1.3,
      blind: 0xffa850,
      blindI: 1,
      fill: 0xff8a40,

      fillM: 0.8,
      tvM: 0.5,
    },
  },
  dusk: {
    light: {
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
    dark: {
      mix: 1,
      elev: 4,
      yaw: 16,
      sun: 0xff4f78,
      sunM: 1.1,
      hemiSky: 0xa064c8,
      hemiGround: 0x5a2f60,
      hemiM: 0.9,
      env: 0.8,
      bg: 0x33245c,
      exp: 1,
      sky: [0x4a3f9a, 0xff6a70],
      skyI: 1,
      blind: 0xd0608a,
      blindI: 0.9,
      fill: 0xff5a8a,

      fillM: 0.8,
      tvM: 0.7,
    },
  },
  night: {
    light: {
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
    dark: {
      mix: 1,
      elev: 30,
      yaw: 4,
      sun: 0x6f8cff,
      sunM: 0.5,
      hemiSky: 0x1f40f0,
      hemiGround: 0x1a2060,
      hemiM: 0.45,
      env: 0.35,
      bg: 0x060a2a,
      exp: 0.8,
      sky: [0x050a2c, 0x14246e],
      skyI: 0.6,
      blind: 0x2f48c8,
      blindI: 0.45,
      fill: 0x2040ff,

      fillM: 0.7,
      tvM: 0.6,
    },
  },
}

// The hour mapping lives in `../lightPresets.js` (three-free, so the Light
// control and its hook import no three.js); re-exported for the scene.
export { PRESET_NAMES, presetAt } from '../lightPresets.js'

const COLOURS = [
  'sun',
  'hemiSky',
  'hemiGround',
  'bg',
  'sky0',
  'sky1',
  'blind',
  'fill',
]
const NUMBERS = [
  'elev',
  'yaw',
  'sunI',
  'hemiI',
  'env',
  'exp',
  'skyI',
  'blindI',
  'fillI',
  'tvI',
]

/** A theme colour pulled `mix` of the way to the preset's. */
const mixed = (a, b, mix) => new THREE.Color(a).lerp(new THREE.Color(b), mix)

/**
 * The look of a preset on a theme: the theme's own colours pulled `mix` toward
 * the preset's, the theme's intensities multiplied by the preset's. A look is
 * plain numbers and `THREE.Color`s (`elev` and `yaw` in degrees, `yaw`
 * absolute), so `lerpLook` can blend two of them.
 *
 * @param {typeof import('./lighting.js').THEMES.dark} themeDef A `THEMES` entry.
 * @param {typeof PRESETS.morning} entry A `PRESETS` entry (both themes).
 * @param {'light' | 'dark'} theme Which of the entry's two value sets to use.
 */
export function lookFor(themeDef, entry, theme) {
  const preset = entry[theme]
  const mix = preset.mix ?? MIX
  return {
    elev: preset.elev,
    yaw: BASE_YAW + preset.yaw,
    sun: mixed(themeDef.sun, preset.sun, mix),
    sunI: themeDef.sunI * preset.sunM,
    hemiSky: mixed(themeDef.hemiSky, preset.hemiSky, mix),
    hemiGround: mixed(themeDef.hemiGround, preset.hemiGround, mix),
    hemiI: themeDef.hemi * preset.hemiM,
    env: themeDef.env * preset.env,
    bg: mixed(themeDef.bg, preset.bg, mix),
    exp: themeDef.exposure * preset.exp,
    sky0: mixed(themeDef.sky[0], preset.sky[0], mix),
    sky1: mixed(themeDef.sky[1], preset.sky[1], mix),
    skyI: themeDef.skyI * preset.skyI,
    blind: mixed(themeDef.blind, preset.blind, mix),
    blindI: themeDef.blindI * preset.blindI,
    // no `fill` in a preset: the theme's own window fill, as before (#1257)
    fill:
      preset.fill === undefined
        ? new THREE.Color(themeDef.fill)
        : mixed(themeDef.fill, preset.fill, mix),
    fillI: themeDef.fillI * (preset.fillM ?? 1),
    tvI: themeDef.tvI * (preset.tvM ?? 1),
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
    fill: new THREE.Color(themeDef.fill),
    fillI: themeDef.fillI,
    tvI: themeDef.tvI,
  }
}

/**
 * Blends two looks: `k` 0 is `a`, 1 is `b`. Writes into `out` (a look, made
 * by `lookFor` or a previous call) and returns it, or makes a new look.
 */
export function lerpLook(a, b, k, out = null) {
  out ??= lookFor(DUMMY_THEME, PRESETS.morning, 'light')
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
  fill: 0,
  fillI: 0,
  tvI: 0,
}
