import { useEffect, useState } from 'react'

/**
 * The cover texture for a case, or null until it is ready.
 *
 * The cache is passed in (see `lib/coverCache.js`), so tests inject a fake
 * and the hook never imports three. It asks the cache only while `active`
 * (the case is selected or hovered), after `delayMs` (the hovered case waits
 * 150 ms so sweeping the pointer across a row requests nothing), and drops
 * the request if `active` turns false first. Without a cache or a cover URL
 * it stays null.
 *
 * @param {{ id: string|number, cover_url?: string|null }} item
 * @param {object} opts
 * @param {boolean} opts.active
 * @param {number} [opts.delayMs]
 * @param {{ get: (id: string|number, url: string) => Promise<unknown>, peek: (id: string|number) => unknown }} [opts.cache]
 * @returns {unknown} the texture, or null
 */
export function useCoverTexture(item, { active, delayMs = 0, cache } = {}) {
  const id = item?.id
  const url = item?.cover_url
  // Keyed by id so a stale texture never shows on another case.
  const [loaded, setLoaded] = useState({ id: null, texture: null })

  useEffect(() => {
    if (!active || !cache || !url) return undefined
    let cancelled = false
    const timer = setTimeout(() => {
      cache.get(id, url).then((texture) => {
        if (!cancelled) setLoaded({ id, texture })
      })
    }, delayMs)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [active, cache, id, url, delayMs])

  // Only a texture the cache still owns: an LRU eviction while the case was
  // inactive disposed it, and three would re-upload it (a leaked GPU copy).
  return active &&
    loaded.id === id &&
    cache &&
    cache.peek(id) === loaded.texture
    ? loaded.texture
    : null
}
