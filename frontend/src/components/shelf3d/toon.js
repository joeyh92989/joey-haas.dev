import {
  BackSide,
  DataTexture,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  RedFormat,
} from 'three'

const maps = new Map()

/**
 * The lighting ramp that makes MeshToonMaterial step instead of blend: one
 * texel per band, nearest-filtered. Cached per band count.
 */
export function gradientMap(steps = 3) {
  if (!maps.has(steps)) {
    const data = new Uint8Array(steps)
    for (let i = 0; i < steps; i += 1) {
      data[i] = Math.round(((i + 1) / steps) * 255)
    }
    const tex = new DataTexture(data, steps, 1, RedFormat)
    tex.minFilter = NearestFilter
    tex.magFilter = NearestFilter
    tex.generateMipmaps = false
    tex.needsUpdate = true
    maps.set(steps, tex)
  }
  return maps.get(steps)
}

/** A cel-shaded material in a token colour. Callers dispose it on change. */
export function toonMaterial(color) {
  return new MeshToonMaterial({ color, gradientMap: gradientMap(3) })
}

/** The ink for an inverted-hull outline: unlit, back faces only. */
export function outlineMaterial(color) {
  return new MeshBasicMaterial({ color, side: BackSide })
}
