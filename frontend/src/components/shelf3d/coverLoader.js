import { SRGBColorSpace, TextureLoader } from 'three'

/**
 * Loads a cover image as a texture. IGDB sends `access-control-allow-origin: *`,
 * so an anonymous cross-origin request keeps WebGL untainted.
 *
 * @param {string} url
 * @returns {Promise<import('three').Texture>} Rejects when the image fails.
 */
export function loadCover(url) {
  const loader = new TextureLoader().setCrossOrigin('anonymous')
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (texture) => {
        texture.colorSpace = SRGBColorSpace
        texture.anisotropy = 4
        resolve(texture)
      },
      undefined,
      reject,
    )
  })
}

/** @param {import('three').Texture} texture */
export function disposeCover(texture) {
  texture.dispose()
}

/**
 * Loads a cover as a decoded image, for callers that only paint it onto a 2D
 * canvas (the room's spines, fronts, TV and cartridge label). No three.js
 * `Texture` wraps it: that allocated a GPU-bound object nobody sampled (#979).
 * Anonymous cross-origin, as `loadCover`, so a canvas it is drawn on stays
 * readable.
 *
 * @param {string} url
 * @returns {Promise<HTMLImageElement>} Rejects when the image fails.
 */
export function loadCoverImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`cover failed to load: ${url}`))
    image.src = url
  })
}

/** An image owns no GPU memory: dropping the reference frees it. */
export function disposeCoverImage() {}
