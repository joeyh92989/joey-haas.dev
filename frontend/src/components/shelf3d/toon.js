import {
  BackSide,
  DataTexture,
  LineBasicMaterial,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  RedFormat,
} from 'three'

const maps = new Map()

/** Band brightness, dark to lit. Wide gaps keep the bands visibly distinct. */
function ramp(steps) {
  if (steps === 2) return [96, 255]
  if (steps === 3) return [64, 153, 255]
  return Array.from({ length: steps }, (_, i) =>
    Math.round(64 + (191 * i) / Math.max(steps - 1, 1)),
  )
}

/**
 * The lighting ramp that makes MeshToonMaterial step instead of blend: one
 * texel per band, nearest-filtered. Cached per band count.
 */
export function gradientMap(steps = 3) {
  if (!maps.has(steps)) {
    const data = Uint8Array.from(ramp(steps))
    const tex = new DataTexture(data, steps, 1, RedFormat)
    tex.minFilter = NearestFilter
    tex.magFilter = NearestFilter
    tex.generateMipmaps = false
    tex.needsUpdate = true
    maps.set(steps, tex)
  }
  return maps.get(steps)
}

/** A line material for the crease accents, in the ink colour. */
export function edgeMaterial(color) {
  return new LineBasicMaterial({ color })
}

/** A cel-shaded material in a token colour. Callers dispose it on change. */
export function toonMaterial(color) {
  return new MeshToonMaterial({
    color,
    gradientMap: gradientMap(3),
    // Pushed back a hair so the crease lines drawn on its edges win.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
}

/** The ink for an inverted-hull outline: unlit, back faces only. */
export function outlineMaterial(color) {
  return new MeshBasicMaterial({
    color,
    side: BackSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
}
