// @ts-check
/**
 * A texture cache for the 3D shelf's spines (#714), free of `three` so it
 * tests as plain JavaScript: the scene passes the factory and the disposer.
 */

/**
 * @template T
 * @param {object} options
 * @param {(input: any, id: any, theme: string) => T} options.make Builds the
 *   texture for one item; `input` is whatever the caller handed to `get`.
 * @param {(texture: T) => void} options.dispose Frees a texture's GPU memory.
 * @returns {{
 *   get: (id: any, theme: string, input?: any, sig?: string) => T,
 *   peek: (id: any, theme: string) => T | undefined,
 *   setTheme: (theme: string) => void,
 *   prune: (ids: Iterable<any>) => void,
 *   clear: () => void,
 *   readonly size: number,
 *   readonly version: number,
 * }} The cache is keyed `${id}:${theme}` and holds one theme at a time:
 *   asking for, or switching to, another theme disposes every texture of the
 *   old one, so a theme toggle never grows the live count. `get` takes a
 *   signature of what the texture shows (title, year, status, number): a
 *   different one disposes the old texture and makes a new one. `version`
 *   goes up whenever a texture is made or disposed, so a caller can tell
 *   that something changed.
 */
export function createSpineCache({ make, dispose }) {
  /** @type {Map<string, { texture: any, sig: string|undefined }>} */
  const map = new Map()
  let current = null
  let version = 0

  function drop(key, entry) {
    dispose(entry.texture)
    map.delete(key)
    version += 1
  }

  function clear() {
    for (const [key, entry] of [...map]) drop(key, entry)
  }

  function setTheme(theme) {
    if (theme !== current) {
      clear()
      current = theme
    }
  }

  return {
    get(id, theme, input, sig) {
      setTheme(theme)
      const key = `${id}:${theme}`
      const entry = map.get(key)
      if (entry && entry.sig === sig) return entry.texture
      if (entry) drop(key, entry)
      const texture = make(input, id, theme)
      map.set(key, { texture, sig })
      version += 1
      return texture
    },
    peek(id, theme) {
      return theme === current ? map.get(`${id}:${theme}`)?.texture : undefined
    },
    setTheme,
    prune(ids) {
      const keep = new Set([...ids].map((id) => `${id}:${current}`))
      for (const [key, entry] of [...map]) {
        if (!keep.has(key)) drop(key, entry)
      }
    },
    clear,
    get size() {
      return map.size
    },
    get version() {
      return version
    },
  }
}
