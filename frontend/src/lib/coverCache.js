// @ts-check
/**
 * An on-demand cache of cover textures for the 3D shelf.
 *
 * Pure and injectable: the caller supplies `load(url) -> Promise<texture>`
 * and `dispose(texture)`, so this file imports no three and tests run
 * without WebGL. A failed load is remembered as `null` for the session
 * (no retry loop, no console output); the case keeps its procedural front.
 */

/** How many loaded covers are kept before the least recently used goes. */
export const COVER_CACHE_MAX = 24

/**
 * @template T
 * @param {object} opts
 * @param {(url: string) => Promise<T>} opts.load
 * @param {(texture: T) => void} opts.dispose
 * @param {number|(() => number)} [opts.max] LRU cap on loaded textures; a
 * function is read on each trim, for a cap that follows a changing count
 * @returns {{
 *   get: (id: string|number, url: string|null|undefined) => Promise<T|null>,
 *   peek: (id: string|number) => T|undefined,
 *   clear: () => void,
 * }}
 */
export function createCoverCache({ load, dispose, max = COVER_CACHE_MAX }) {
  /** @type {Map<string|number, T>} insertion order is recency, oldest first */
  const loaded = new Map()
  /** @type {Map<string|number, Promise<T|null>>} */
  const pending = new Map()
  /** @type {Set<string|number>} */
  const failed = new Set()
  let epoch = 0

  function trim() {
    // Assumes one active case at a time (hover is suppressed while a case is
    // selected), so the most recent entry is the one on screen and LRU never
    // reaches it before COVER_CACHE_MAX newer loads. No refcount.
    const cap = typeof max === 'function' ? max() : max
    while (loaded.size > cap) {
      const oldest = loaded.keys().next().value
      dispose(loaded.get(oldest))
      loaded.delete(oldest)
    }
  }

  function start(id, url) {
    const born = epoch
    const settle = new Promise((resolve) => resolve(load(url)))
    const p = settle.then(
      (texture) => {
        pending.delete(id)
        if (born !== epoch) {
          // cleared while loading: nobody owns this texture any more
          if (texture) dispose(texture)
          return null
        }
        if (!texture) {
          failed.add(id)
          return null
        }
        loaded.set(id, texture)
        trim()
        return texture
      },
      () => {
        if (born === epoch) {
          pending.delete(id)
          failed.add(id)
        }
        return null
      },
    )
    pending.set(id, p)
    return p
  }

  return {
    /**
     * The texture for an id, loading it once however many callers ask.
     * Resolves `null` for no URL or a failed load.
     */
    get(id, url) {
      if (!url) return Promise.resolve(null)
      if (loaded.has(id)) {
        const texture = loaded.get(id)
        loaded.delete(id)
        loaded.set(id, texture)
        return Promise.resolve(texture)
      }
      if (failed.has(id)) return Promise.resolve(null)
      return pending.get(id) ?? start(id, url)
    },

    /**
     * The loaded texture if the cache still holds it, else undefined.
     * Does not touch recency.
     */
    peek(id) {
      return loaded.get(id)
    },

    /** Dispose every loaded texture once and forget everything. */
    clear() {
      epoch += 1
      for (const texture of loaded.values()) dispose(texture)
      loaded.clear()
      pending.clear()
      failed.clear()
    },
  }
}
