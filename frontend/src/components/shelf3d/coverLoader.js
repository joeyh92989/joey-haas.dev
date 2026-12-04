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
