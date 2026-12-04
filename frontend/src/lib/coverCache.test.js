import { describe, expect, it, vi } from 'vitest'
import { createCoverCache } from './coverCache.js'

function setup(max) {
  const load = vi.fn((url) => Promise.resolve({ url }))
  const dispose = vi.fn()
  const cache = createCoverCache({ load, dispose, max })
  return { load, dispose, cache }
}

describe('createCoverCache', () => {
  it('shares one load between concurrent gets of an id', async () => {
    const { cache, load } = setup()
    const [a, b] = await Promise.all([cache.get(1, 'u1'), cache.get(1, 'u1')])
    expect(a).toBe(b)
    expect(load).toHaveBeenCalledTimes(1)
    expect(await cache.get(1, 'u1')).toBe(a)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('resolves null on failure, remembers it and stays quiet', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const load = vi.fn(() => Promise.reject(new Error('cors')))
    const cache = createCoverCache({ load, dispose: vi.fn() })
    expect(await cache.get(1, 'u')).toBeNull()
    expect(await cache.get(1, 'u')).toBeNull()
    expect(load).toHaveBeenCalledTimes(1)
    expect(err).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    err.mockRestore()
    warn.mockRestore()
  })

  it('treats a load that throws synchronously as a failure', async () => {
    const load = vi.fn(() => {
      throw new Error('boom')
    })
    const cache = createCoverCache({ load, dispose: vi.fn() })
    expect(await cache.get(1, 'u')).toBeNull()
  })

  it('resolves null for a null or empty url without loading', async () => {
    const { cache, load } = setup()
    expect(await cache.get(1, null)).toBeNull()
    expect(await cache.get(2, '')).toBeNull()
    expect(load).not.toHaveBeenCalled()
  })

  it('disposes the least recently used texture beyond the cap', async () => {
    const { cache, dispose, load } = setup(2)
    const t1 = await cache.get(1, 'u1')
    await cache.get(2, 'u2')
    await cache.get(1, 'u1') // touch 1, so 2 is now the oldest
    await cache.get(3, 'u3')
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(dispose.mock.calls[0][0]).toEqual({ url: 'u2' })
    expect(await cache.get(1, 'u1')).toBe(t1)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('caps at 24 by default', async () => {
    const { cache, dispose } = setup()
    for (let i = 0; i < 25; i++) await cache.get(i, `u${i}`)
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('clear() disposes each loaded texture exactly once', async () => {
    const { cache, dispose } = setup()
    await cache.get(1, 'u1')
    await cache.get(2, 'u2')
    cache.clear()
    cache.clear()
    expect(dispose).toHaveBeenCalledTimes(2)
  })

  it('disposes a texture that resolves after clear()', async () => {
    let resolve
    const load = vi.fn(
      () =>
        new Promise((r) => {
          resolve = r
        }),
    )
    const dispose = vi.fn()
    const cache = createCoverCache({ load, dispose })
    const p = cache.get(1, 'u')
    cache.clear()
    const tex = { url: 'u' }
    resolve(tex)
    expect(await p).toBeNull()
    expect(dispose).toHaveBeenCalledWith(tex)
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})
