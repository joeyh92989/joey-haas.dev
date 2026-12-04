import { useEffect, useMemo } from 'react'
import { toonMaterial } from './toon.js'

/**
 * Plain face materials, shared per colour: a shelf has a handful of case
 * colours and hundreds of cases. Small, live for the page, never disposed.
 */
const plains = new Map()

function plainFor(color) {
  if (!plains.has(color)) plains.set(color, toonMaterial(color))
  return plains.get(color)
}

/**
 * A case's three-slot fill for `Outlined`: [+x, the four plain faces, +z].
 * Slot 0 is plain until #717 swaps in a cover; slot 2 is the spine texture
 * (toward the camera) once it exists. The plain material is shared per colour
 * and never disposed; the spine face's material is this case's own and is
 * disposed when it changes. The texture belongs to the spine cache.
 *
 * @param {string} color - Plain face colour.
 * @param {import('three').Texture} [spine] - The spine texture, when drawn.
 * @returns {import('three').Material[]}
 */
export function useCaseFill(color, spine) {
  const plain = plainFor(color)
  const face = useMemo(() => {
    if (!spine) return null
    const material = toonMaterial('#ffffff')
    material.map = spine
    material.needsUpdate = true
    return material
  }, [spine])
  useEffect(() => () => face?.dispose(), [face])
  return useMemo(() => [plain, plain, face ?? plain], [plain, face])
}
