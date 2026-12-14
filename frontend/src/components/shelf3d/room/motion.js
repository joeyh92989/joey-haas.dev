import * as THREE from 'three'
import { lampLevels, setBulbColor, themeLamp } from './lighting.js'
import { makeCanvas, rng } from './tracker.js'

/**
 * The `useFrame` priority of the focus pull and the light motion: after every
 * case's own frame (priority 0, including cases that mount late), before the
 * effect chain (1).
 */
export const FOCUS_PRIORITY = 0.5

/** How many dust motes float in the room's air. */
export const MOTES = 150

/** A soft white dot for the motes, or null where there is no 2D canvas (jsdom). */
function dotTexture() {
  const { canvas, context } = makeCanvas(32, 32)
  if (!context) return null
  const grad = context.createRadialGradient(16, 16, 0, 16, 16, 16)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.3, 'rgba(255,255,255,.5)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = grad
  context.fillRect(0, 0, 32, 32)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/**
 * Dust motes, from the mockup: 150 soft additive points that drift sideways
 * and rise slowly through the room, wrapping at the ceiling. Positions are a
 * pure function of the clock (`update(t)`), so a still frame is `update(0)`.
 * Not pickable. Returns `{ points, update, dispose }`.
 */
export function createMotes() {
  const random = rng(77)
  const seeds = []
  for (let i = 0; i < MOTES; i++) {
    seeds.push({
      x: -6 + random() * 16,
      y: 0.6 + random() * 11,
      z: 1 + random() * 13,
      p: random() * 6.28,
      s: 0.3 + random() * 0.7,
    })
  }
  const positions = new Float32Array(MOTES * 3)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const map = dotTexture()
  const material = new THREE.PointsMaterial({
    map,
    size: 0.2,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.5,
  })
  const points = new THREE.Points(geometry, material)
  points.name = 'motes'
  points.frustumCulled = false
  points.raycast = () => {}

  function update(t) {
    for (let i = 0; i < MOTES; i++) {
      const m = seeds[i]
      positions[i * 3] = m.x + Math.sin(t * 0.07 * m.s + m.p) * 0.9
      positions[i * 3 + 1] = 0.5 + ((m.y + t * 0.035 * m.s) % 11.5)
      positions[i * 3 + 2] = m.z + Math.cos(t * 0.05 * m.s + m.p * 2) * 0.7
    }
    geometry.attributes.position.needsUpdate = true
  }
  update(0)

  return {
    points,
    update,
    dispose() {
      geometry.dispose()
      material.dispose()
      map?.dispose()
    },
  }
}

/** The lamp's slow breath, around 1 (0 at t = 0, so a still frame is the rig as built). */
export function breathAt(t) {
  return 1 + 0.035 * Math.sin(t * 0.9) + 0.015 * Math.sin(t * 2.3)
}

/** The window light's slower swell, around 1. */
export function windowAt(t) {
  return 1 + 0.03 * Math.sin(t * 0.4)
}

/** The TV light's flicker, around 1: a fast ripple and a slower one. */
export function tvFlickerAt(t) {
  return 1 + 0.06 * Math.sin(t * 53) + 0.05 * Math.sin(t * 7.3)
}

/**
 * Drives the lamp, the window's sun and the TV light from the clock. It looks
 * the lights up by name in the scene (the rig is rebuilt on a theme flip) and
 * the lamp shade's material, and remembers them until they leave the scene.
 * `apply` writes absolute intensities from the theme, so it is safe to call
 * on any frame, and `t = 0` gives the rig exactly as `buildLighting` made it.
 * `show` (0 to 1) is the show view's pull: the TV light dims as it grows.
 * `lamp` (0 to 1) is the switch's fade position: 0 is the off levels, 1 the
 * on levels (`lampLevels`), blended linearly, then the lamp light and shade
 * breathe. Left out, the theme's own values are written (dark on, light off, as before the switch). Intensities
 * only, never `visible`, so no shader recompiles.
 */
export function createLightMotion() {
  // a removed group leaves its children parented to it, so walk to the root
  const inScene = (o, scene) => {
    for (let p = o; p; p = p.parent) if (p === scene) return true
    return false
  }
  const found = {}
  const find = (scene, name, match) => {
    const cached = found[name]
    if (cached && inScene(cached, scene)) return cached
    let hit = null
    scene.traverse((o) => {
      if (!hit && match(o)) hit = o
    })
    found[name] = hit
    return hit
  }
  const byName = (name) => (o) => o.name === name
  return {
    apply(scene, theme, t, show = 0, lamp) {
      // the lamp's light shares its name with the prop group, so match isLight
      const light = find(
        scene,
        'lampLight',
        (o) => o.isLight && o.name === 'lamp',
      )
      let mix
      if (lamp === undefined) {
        // no switch position: the theme's own values (dark on, light off)
        const own = themeLamp(theme)
        mix = (k) => own[k]
      } else {
        const on = lampLevels(theme, true)
        const off = lampLevels(theme, false)
        mix = (k) => off[k] + (on[k] - off[k]) * lamp
      }
      if (light) light.intensity = mix('lampI') * breathAt(t)
      const shade = find(scene, 'shade', byName('shade'))
      if (shade?.material) {
        shade.material.emissiveIntensity = mix('shade') * breathAt(t)
      }
      const bulb = find(scene, 'bulb', byName('bulb'))
      if (bulb?.material) setBulbColor(bulb.material, mix('bulb'))
      const sun = find(scene, 'sun', byName('sun'))
      if (sun) sun.intensity = theme.sunI * windowAt(t)
      const tv = find(scene, 'tv', byName('tv'))
      if (tv) tv.intensity = theme.tvI * tvFlickerAt(t) * (1 - 0.4 * show)
    },
  }
}
