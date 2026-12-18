import * as THREE from 'three'

/**
 * The room's two moods, ported from the mockup's `THEMES`. Dark is dusk (a cool
 * window, a warm lamp, a lit TV); light is afternoon (warm low sun, no lamp).
 * Colours are hex; `bg` is what shows beyond the walls; `exposure` is the
 * renderer's tone-mapping exposure; `env` scales the RoomEnvironment map.
 */
export const THEMES = {
  dark: {
    hemiSky: 0x7f8cf0,
    hemiGround: 0x54438f,
    hemi: 0.66,
    sun: 0xaab8ff,
    sunI: 9,
    fill: 0x4660ff,
    fillI: 9,
    lamp: 0xff9462,
    lampI: 30,
    shade: 0.85,
    bulb: 1.4,
    blind: 0x6f7ef5,
    blindI: 0.62,
    sky: [0x6f7dee, 0x3c3fa8],
    skyI: 0.9,
    tvI: 34,
    env: 0.22,
    contact: 0.5,
    bg: 0x1a1740,
    exposure: 0.76,
  },
  light: {
    hemiSky: 0xfff1dc,
    hemiGround: 0xc9a98c,
    hemi: 1.25,
    sun: 0xffd49a,
    sunI: 13,
    fill: 0xffe6c4,
    fillI: 7,
    lamp: 0xffb080,
    lampI: 0,
    shade: 0.12,
    bulb: 0.1,
    blind: 0xffe2b8,
    blindI: 0.7,
    sky: [0xfff6de, 0xffe2b0],
    skyI: 1.25,
    tvI: 6,
    env: 0.5,
    contact: 0.3,
    bg: 0xcfd6f2,
    exposure: 0.9,
  },
}

/**
 * The lamp's levels when it is on in the light theme (which has no lamp of its
 * own at `lampI: 0`). Tuned by screenshot: change them here only.
 */
export const LAMP_LIGHT_ON = { lampI: 80, shade: 1.1, bulb: 1.8 }

/** The lamp's levels when it is off, in both themes (the light theme's own look). */
export const LAMP_OFF = { lampI: 0, shade: 0.12, bulb: 0.1 }

/**
 * The lamp's `{ lampI, shade, bulb }` for a `THEMES` entry: on is the theme's
 * own values (light gets `LAMP_LIGHT_ON`), off is `LAMP_OFF`.
 */
export function lampLevels(theme, lampOn) {
  if (!lampOn) return { ...LAMP_OFF }
  if (theme === THEMES.light) return { ...LAMP_LIGHT_ON }
  return { lampI: theme.lampI, shade: theme.shade, bulb: theme.bulb }
}

/** The lamp's fade scalar when nothing was chosen: dark is on (1), light is off (0). */
export function lampDefault(theme) {
  return theme.lampI > 0 ? 1 : 0
}

/** Sets the bulb's (unlit, not tone-mapped) colour from its `bulb` level. */
export function setBulbColor(material, bulb) {
  material.color.setRGB(1, 0.86, 0.7).multiplyScalar(Math.max(0.5, bulb))
}

/** The theme definition for a site theme name; anything but `light` is dark. */
export function themeFor(name) {
  return name === 'light' ? THEMES.light : THEMES.dark
}

/** Where the sun looks: a low shaft from the window, in the mockup's units. */
export const SUN_DIR = new THREE.Vector3(0.74, -0.46, 0.49).normalize()
/** The point the sun looks at, and the shadow camera's target. */
export const SUN_AIM = new THREE.Vector3(4.5, 6, 5)

// The lamp and TV stand are later stories; their lights sit where those props will.
const FILL_AT = [-1.65, 9.2, 2.2]
const LAMP_AT = [-6.1, 7.3, 4.0]
const TV_AT = [2.7, 6.9, 5.7]

/**
 * The lighting rig for a theme: a hemisphere light, the striped sun (the only
 * shadow caster, its shadows cross the room through the blinds' bars), the
 * window's cool fill, the lamp and the TV glow. Returns `{ group, dispose }`.
 *
 * @param {typeof THEMES.dark} theme - A `THEMES` entry (see `themeFor`).
 * @param {{ shadowSize?: number }} [options]
 */
export function buildLighting(theme, { shadowSize = 2048 } = {}) {
  const group = new THREE.Group()
  group.name = 'lighting'

  const hemi = new THREE.HemisphereLight(
    theme.hemiSky,
    theme.hemiGround,
    theme.hemi,
  )
  hemi.name = 'hemi'

  const sun = new THREE.DirectionalLight(theme.sun, theme.sunI)
  sun.name = 'sun'
  sun.position.copy(SUN_AIM).addScaledVector(SUN_DIR, -34)
  sun.target.position.copy(SUN_AIM)
  sun.castShadow = true
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  Object.assign(sun.shadow.camera, {
    left: -15,
    right: 15,
    top: 13,
    bottom: -13,
    near: 4,
    far: 70,
  })
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.03
  sun.shadow.radius = 4

  const fill = new THREE.PointLight(theme.fill, theme.fillI, 16, 1.6)
  fill.name = 'fill'
  fill.position.set(...FILL_AT)

  const lamp = new THREE.PointLight(theme.lamp, theme.lampI, 15, 1.7)
  lamp.name = 'lamp'
  lamp.position.set(...LAMP_AT)

  const tv = new THREE.PointLight(0x9aa0ff, theme.tvI, 14, 1.8)
  tv.name = 'tv'
  tv.position.set(...TV_AT)

  group.add(hemi, sun, sun.target, fill, lamp, tv)

  return {
    group,
    dispose() {
      sun.dispose()
      hemi.dispose?.()
      fill.dispose?.()
      lamp.dispose?.()
      tv.dispose?.()
    },
  }
}

/** The key light's intensity at full strength, by theme name (the mockup's). */
export const KEY_INTENSITY = { dark: 11, light: 7 }

const _toCam = new THREE.Vector3()

/**
 * The key light on the shown case (E10): one unshadowed spot light that is in
 * the scene from the start at intensity 0, so raising it while a case is shown
 * never changes the light count and never recompiles a material. `set` aims it:
 * `amount` is the flight's progress (0 to 1), `at` the case's world position,
 * and `camera` the eye, above and to the left of which the light sits.
 *
 * @returns {{ group: THREE.Group, light: THREE.SpotLight, set: Function, dispose: Function }}
 */
export function buildKeyLight() {
  const group = new THREE.Group()
  group.name = 'key-light'
  const light = new THREE.SpotLight(0xfff2e6, 0, 16, 0.5, 0.8, 0.6)
  light.name = 'key'
  light.castShadow = false
  group.add(light, light.target)
  return {
    group,
    light,
    set(amount, at, camera, theme = 'dark') {
      light.intensity = (KEY_INTENSITY[theme] ?? KEY_INTENSITY.dark) * amount
      if (amount <= 0 || !at || !camera) return
      camera.updateMatrixWorld()
      _toCam.setFromMatrixColumn(camera.matrixWorld, 1)
      light.position.copy(camera.position).addScaledVector(_toCam, 3)
      _toCam.setFromMatrixColumn(camera.matrixWorld, 0)
      light.position.addScaledVector(_toCam, -2)
      light.target.position.copy(at)
    },
    dispose() {
      light.dispose?.()
    },
  }
}
