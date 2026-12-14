/**
 * Loads a cover as a decoded image, for callers that only paint it onto a 2D
 * canvas (the room's spines, fronts, TV and cartridge label). No three.js
 * `Texture` wraps it: that allocated a GPU-bound object nobody sampled (#979).
 * Anonymous cross-origin (IGDB sends `access-control-allow-origin: *`), so a canvas it is drawn on stays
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
