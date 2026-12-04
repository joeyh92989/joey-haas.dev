import { describe, expect, it, vi } from 'vitest'
import { createSpineCache } from './spineCache.js'

function setup() {
  let n = 0
  const live = new Set()
  const make = vi.fn((input, id, theme) => {
    const tex = { n: (n += 1), id, theme, input }
    live.add(tex)
    return tex
  })
  const dispose = vi.fn((tex) => live.delete(tex))
  return { cache: createSpineCache({ make, dispose }), make, dispose, live }
}

describe('createSpineCache', () => {
  it('makes a texture once per id and theme', () => {
    const { cache, make } = setup()
    const a = cache.get(1, 'dark', 'x')
    expect(cache.get(1, 'dark', 'x')).toBe(a)
    expect(make).toHaveBeenCalledTimes(1)
    expect(make).toHaveBeenCalledWith('x', 1, 'dark')
    expect(cache.get(2, 'dark')).not.toBe(a)
    expect(cache.size).toBe(2)
  })

  it('disposes every old texture when the theme changes', () => {
    const { cache, dispose, live } = setup()
    cache.get(1, 'dark')
    cache.get(2, 'dark')
    cache.get(1, 'light')
    expect(dispose).toHaveBeenCalledTimes(2)
    expect(cache.size).toBe(1)
    expect(live.size).toBe(1)
  })

  it('leaves the live count at the item count after ten theme toggles', () => {
    const { cache, live } = setup()
    const ids = Array.from({ length: 20 }, (_, i) => i)
    let theme = 'dark'
    for (let t = 0; t < 11; t += 1) {
      for (const id of ids) cache.get(id, theme)
      theme = theme === 'dark' ? 'light' : 'dark'
    }
    expect(live.size).toBe(20)
    expect(cache.size).toBe(20)
  })

  it('peek returns only a texture of the current theme', () => {
    const { cache } = setup()
    const a = cache.get(1, 'dark')
    expect(cache.peek(1, 'dark')).toBe(a)
    expect(cache.peek(1, 'light')).toBeUndefined()
    expect(cache.peek(9, 'dark')).toBeUndefined()
  })

  it('setTheme disposes the old theme eagerly', () => {
    const { cache, live } = setup()
    cache.get(1, 'dark')
    cache.setTheme('light')
    expect(live.size).toBe(0)
    cache.setTheme('light')
    expect(cache.size).toBe(0)
  })

  it('prune disposes ids that are no longer on the shelf', () => {
    const { cache, live } = setup()
    cache.get(1, 'dark')
    cache.get(2, 'dark')
    cache.prune([2])
    expect(cache.size).toBe(1)
    expect(live.size).toBe(1)
    expect(cache.peek(2, 'dark')).toBeDefined()
  })

  it('clear disposes everything and the cache stays usable', () => {
    const { cache, dispose, live } = setup()
    cache.get(1, 'dark')
    cache.get(2, 'dark')
    cache.clear()
    expect(dispose).toHaveBeenCalledTimes(2)
    expect(live.size).toBe(0)
    expect(cache.size).toBe(0)
    cache.get(1, 'dark')
    expect(cache.size).toBe(1)
  })

  it('redraws and disposes the old texture when the signature changes', () => {
    const { cache, make, dispose, live } = setup()
    const a = cache.get(1, 'dark', 'x', 'A|2020|active|1')
    expect(cache.get(1, 'dark', 'x', 'A|2020|active|1')).toBe(a)
    const b = cache.get(1, 'dark', 'y', 'A|2020|finished|1')
    expect(b).not.toBe(a)
    expect(make).toHaveBeenCalledTimes(2)
    expect(dispose).toHaveBeenCalledWith(a)
    expect(live.size).toBe(1)
    expect(cache.peek(1, 'dark')).toBe(b)
  })

  it('counts every make and dispose in version', () => {
    const { cache } = setup()
    expect(cache.version).toBe(0)
    cache.get(1, 'dark', null, 'a')
    cache.get(1, 'dark', null, 'a')
    expect(cache.version).toBe(1)
    cache.get(1, 'dark', null, 'b')
    expect(cache.version).toBe(3)
    cache.prune([])
    expect(cache.version).toBe(4)
  })
})
