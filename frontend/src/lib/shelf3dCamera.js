// @ts-check
/**
 * Pure camera helpers for the 3D shelf: orbit limits, pan clamping, preset
 * tweens and which presets have games. No three import; the scene applies
 * the numbers.
 */

/** Orbit limits in radians (front hemisphere) and the closest zoom. */
export const ORBIT_LIMITS = {
  minAzimuthAngle: -0.6,
  maxAzimuthAngle: 0.6,
  minPolarAngle: 1.1,
  maxPolarAngle: 1.9,
  minDistance: 4,
}

/** Seconds a preset tween takes. */
export const PRESET_SECONDS = 0.7

/** The farthest the camera may sit, as a multiple of the fit distance. */
export const MAX_DISTANCE_FACTOR = 1.2

/**
 * Distance between a camera preset's position and its target.
 *
 * @param {{position: number[], target: number[]}} camera
 * @returns {number}
 */
export function cameraDistance({ position, target }) {
  return Math.hypot(
    position[0] - target[0],
    position[1] - target[1],
    position[2] - target[2],
  )
}

/**
 * Smoothstep easing, clamped to 0..1.
 *
 * @param {number} t
 * @returns {number}
 */
export function ease(t) {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

/**
 * Linear interpolation of two 3-vectors.
 *
 * @param {number[]} a
 * @param {number[]} b
 * @param {number} t
 * @returns {number[]}
 */
export function lerp3(a, b, t) {
  return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t)
}

/**
 * The box the orbit target may move in (pan): the bookcase's width and
 * height, a little depth either side of the plank centre.
 *
 * @param {{width: number, height: number}} bounds
 * @param {number} centerZ
 * @returns {{min: number[], max: number[]}}
 */
export function panLimits(bounds, centerZ) {
  return {
    min: [-bounds.width / 2, 0, centerZ - 1],
    max: [bounds.width / 2, bounds.height, centerZ + 1],
  }
}

/**
 * How far a pan target sits outside the limits, as the vector that moves it
 * back in (zeros when it is inside). Apply it to the target and the camera.
 *
 * @param {number[]} target
 * @param {{min: number[], max: number[]}} limits
 * @returns {number[]}
 */
export function panCorrection(target, { min, max }) {
  return target.map((v, i) => Math.min(max[i], Math.max(min[i], v)) - v)
}

/**
 * How many games each preset would frame.
 *
 * @param {Array<{status?: string, favorite?: boolean}>} items
 * @returns {{all: number, playing: number, favorites: number}}
 */
export function presetCounts(items) {
  return {
    all: items.length,
    playing: items.filter((i) => i.status === 'active').length,
    favorites: items.filter((i) => i.favorite).length,
  }
}
