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
 *   get: (id: any, theme: string, input?: any) => T,
 *   peek: (id: any, theme: string) => T | undefined,
 *   setTheme: (theme: string) => void,
 *   prune: (ids: Iterable<any>) => void,
 *   clear: () => void,
 *   readonly size: number,
 * }} The cache is keyed `${id}:${theme}` and holds one theme at a time:
 *   asking for, or switching to, another theme disposes every texture of the
 *   old one, so a theme toggle never grows the live count.
 */
export function createSpineCache({ make, dispose }) {
  /** @type {Map<string, any>} */
  const map = new Map()
  let current = null

  function clear() {
    for (const tex of map.values()) dispose(tex)
    map.clear()
  }

  function setTheme(theme) {
    if (theme !== current) {
      clear()
      current = theme
    }
  }

  return {
    get(id, theme, input) {
      setTheme(theme)
      const key = `${id}:${theme}`
      if (!map.has(key)) map.set(key, make(input, id, theme))
      return map.get(key)
    },
    peek(id, theme) {
      return theme === current ? map.get(`${id}:${theme}`) : undefined
    },
    setTheme,
    prune(ids) {
      const keep = new Set([...ids].map((id) => `${id}:${current}`))
      for (const [key, tex] of map) {
        if (!keep.has(key)) {
          dispose(tex)
          map.delete(key)
        }
      }
    },
    clear,
    get size() {
      return map.size
    },
  }
}
