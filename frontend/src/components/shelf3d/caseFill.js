import { useEffect, useMemo } from 'react'
import { Color, Vector3 } from 'three'
import { dimColor, hexToSrgb } from '../../lib/shelf3dMatch.js'
import { toonMaterial } from './toon.js'

/** A cover this close to the face's shape is stretched, not letterboxed. */
const STRETCH_TOLERANCE = 0.1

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
 * How to place a cover on a face so it is not distorted: `repeat` and `offset`
 * for the texture. Close shapes (a 3:4 game cover on the 1.35 x 1.70 face)
 * stretch to fill; otherwise the cover is fitted whole and centred, and the
 * uv range outside 0..1 is the letterbox.
 *
 * @param {number} imageAspect - Cover width / height.
 * @param {number} faceAspect - Face width / height.
 * @returns {{ repeat: number[], offset: number[] }}
 */
export function coverFit(imageAspect, faceAspect) {
  const ratio = imageAspect / faceAspect
  if (
    !Number.isFinite(ratio) ||
    ratio <= 0 ||
    Math.abs(ratio - 1) <= STRETCH_TOLERANCE
  ) {
    return { repeat: [1, 1], offset: [0, 0] }
  }
  if (ratio > 1) return { repeat: [1, ratio], offset: [0, (1 - ratio) / 2] }
  return { repeat: [1 / ratio, 1], offset: [(1 - 1 / ratio) / 2, 0] }
}

/** Sets a texture's fit. Outside the hook so the cached texture is not "props". */
function applyFit(texture, faceAspect) {
  const image = texture.image
  const aspect =
    image && image.width && image.height
      ? image.width / image.height
      : faceAspect
  const { repeat, offset } = coverFit(aspect, faceAspect)
  texture.repeat.set(repeat[0], repeat[1])
  texture.offset.set(offset[0], offset[1])
}

/**
 * Mixes a material's base colour (after its map) toward `fade.bg` by
 * `fade.amount` in the shader, so a textured face dims like a plain one. The
 * mix runs in sRGB (like `dimColor`, which dims the plain faces), not in the
 * shader's linear space: `fadeColor` carries the background's sRGB values, and
 * the base colour is encoded to sRGB, mixed, then decoded back.
 *
 * @param {import('three').Material} material
 * @param {{ bg: string, amount: number }} fade
 * @param {Function} [previous] - An earlier `onBeforeCompile` to run first.
 * @param {string} key - This material kind's program cache key.
 */
function fadeInShader(material, fade, previous, key) {
  const fadeColor = new Vector3(...hexToSrgb(fade.bg))
  material.onBeforeCompile = (shader) => {
    previous?.(shader)
    shader.uniforms.fadeColor = { value: fadeColor }
    shader.uniforms.fadeAmount = { value: fade.amount }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 fadeColor;\nuniform float fadeAmount;',
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        diffuseColor.rgb = sRGBTransferEOTF(vec4(mix(sRGBTransferOETF(vec4(diffuseColor.rgb, 1.0)).rgb, fadeColor, fadeAmount), 1.0)).rgb;`,
      )
  }
  // The patched closures print the same source, which is three's default
  // program key; a distinct key keeps a patched material from reusing another's.
  material.customProgramCacheKey = () => key
}

/** A cover material: the cover on the face, the case colour where it letterboxes. */
function coverMaterial(cover, color, faceAspect, fade) {
  applyFit(cover, faceAspect)
  const material = toonMaterial('#ffffff')
  material.map = cover
  const letterbox = new Color(color)
  material.onBeforeCompile = (shader) => {
    shader.uniforms.letterbox = { value: letterbox }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 letterbox;',
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        #ifdef USE_MAP
        if (vMapUv.x < 0.0 || vMapUv.x > 1.0 || vMapUv.y < 0.0 || vMapUv.y > 1.0) diffuseColor.rgb = letterbox;
        #endif`,
      )
  }
  material.customProgramCacheKey = () => 'shelf3d-cover'
  if (fade) {
    fadeInShader(material, fade, material.onBeforeCompile, 'shelf3d-cover-fade')
  }
  material.needsUpdate = true
  return material
}

/**
 * A case's three-slot fill for `Outlined`: [+x, the four plain faces, +z].
 * Slot 0 is plain until a cover texture arrives (#717), then this case's own
 * material with the cover fitted to the face (see `coverFit`), the case colour
 * where it letterboxes; slot 2 is the spine texture
 * (toward the camera) once it exists. The plain material is shared per colour
 * and never disposed; the spine face's material is this case's own and is
 * disposed when it changes. The texture belongs to the spine cache.
 *
 * @param {string} color - Plain face colour.
 * @param {import('three').Texture} [spine] - The spine texture, when drawn.
 * @param {import('three').Texture|null} [cover] - The cover texture, when loaded.
 * @param {number} [faceAspect] - The +x face's width / height (depth / height).
 * @param {{ bg: string, amount: number }|null} [fade] - Mix every face toward
 *   `bg` by `amount` (an unmatched case, #718); null leaves them as they are.
 * @returns {import('three').Material[]}
 */
export function useCaseFill(
  color,
  spine,
  cover = null,
  faceAspect = 0.8,
  fade = null,
) {
  const fadeBg = fade?.bg
  const fadeAmount = fade?.amount
  const plain = plainFor(fade ? dimColor(color, fadeBg, fadeAmount) : color)
  const face = useMemo(() => {
    if (!spine) return null
    const material = toonMaterial('#ffffff')
    material.map = spine
    material.customProgramCacheKey = () => 'shelf3d-spine'
    if (fadeBg) {
      fadeInShader(
        material,
        { bg: fadeBg, amount: fadeAmount },
        undefined,
        'shelf3d-spine-fade',
      )
    }
    material.needsUpdate = true
    return material
  }, [spine, fadeBg, fadeAmount])
  useEffect(() => () => face?.dispose(), [face])
  const front = useMemo(
    () =>
      cover
        ? coverMaterial(
            cover,
            color, // the shader fades the letterbox with the rest of the face
            faceAspect,
            fadeBg ? { bg: fadeBg, amount: fadeAmount } : null,
          )
        : null,
    [cover, color, faceAspect, fadeBg, fadeAmount],
  )
  useEffect(() => () => front?.dispose(), [front])
  return useMemo(
    () => [front ?? plain, plain, face ?? plain],
    [plain, face, front],
  )
}
