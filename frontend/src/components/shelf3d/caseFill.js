import { useEffect, useMemo } from 'react'
import { toonMaterial } from './toon.js'

/** Material index of a box's +z face (BoxGeometry: +x -x +y -y +z -z). */
const SPINE_FACE = 4

/**
 * The six-face fill for a case: the plain toon colour on every face, and the
 * spine texture on the +z face (toward the camera) once it exists. +x stays
 * plain for #717's cover. Both materials are disposed when they change; the
 * texture belongs to the spine cache.
 *
 * @param {string} color - Plain face colour.
 * @param {import('three').Texture} [spine] - The spine texture, when drawn.
 * @returns {import('three').Material[]}
 */
export function useCaseFill(color, spine) {
  const plain = useMemo(() => toonMaterial(color), [color])
  const face = useMemo(() => {
    if (!spine) return null
    const material = toonMaterial('#ffffff')
    material.map = spine
    material.needsUpdate = true
    return material
  }, [spine])
  useEffect(() => () => plain.dispose(), [plain])
  useEffect(() => () => face?.dispose(), [face])
  return useMemo(() => {
    const fill = Array(6).fill(plain)
    if (face) fill[SPINE_FACE] = face
    return fill
  }, [plain, face])
}
