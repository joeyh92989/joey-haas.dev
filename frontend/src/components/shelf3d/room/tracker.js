import * as THREE from 'three'

/**
 * Remembers the geometries, materials, textures and instanced meshes a builder
 * creates, so the builder's `dispose()` calls `dispose()` on exactly those (an
 * instanced mesh's dispose frees its instance buffers). A resource is disposed once.
 */
export function createTracker() {
  const owned = new Set()
  const keep = (resource) => {
    owned.add(resource)
    return resource
  }
  return {
    geometry: keep,
    material: keep,
    texture: keep,
    /** An `InstancedMesh`: its `dispose()` frees the instance matrix buffer. */
    instanced: keep,
    /** A canvas texture; `srgb` is false for data maps (bump). */
    canvasTexture(canvas, { srgb = true, anisotropy = 4 } = {}) {
      const texture = keep(new THREE.CanvasTexture(canvas))
      if (srgb) texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = anisotropy
      return texture
    },
    dispose() {
      for (const resource of owned) resource.dispose()
      owned.clear()
    },
  }
}

/**
 * A 2D canvas, or null where there is no 2D context (jsdom). Callers paint only
 * when a context came back, so builders still run in tests.
 */
export function makeCanvas(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    return { canvas, context: canvas.getContext('2d') }
  } catch {
    return { canvas, context: null }
  }
}

/** Seeded random numbers in [0, 1), so the carpet noise is the same every build. */
export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A grey noise canvas between `lo` and `hi` (0-255). */
export function noiseCanvas(size, seed, lo, hi) {
  const { canvas, context } = makeCanvas(size, size)
  if (!context) return canvas
  const data = context.createImageData(size, size)
  const random = rng(seed)
  for (let i = 0; i < size * size; i++) {
    const v = lo + (hi - lo) * (random() * 0.6 + random() * 0.4)
    data.data[i * 4] = data.data[i * 4 + 1] = data.data[i * 4 + 2] = v
    data.data[i * 4 + 3] = 255
  }
  context.putImageData(data, 0, 0)
  return canvas
}
