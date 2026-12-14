import { afterEach, describe, expect, it, vi } from 'vitest'
import { disposeCoverImage, loadCoverImage } from './coverLoader.js'

/** A stand-in for `Image` that settles when the test says so. */
const images = []
class FakeImage {
  constructor() {
    images.push(this)
  }
  set src(value) {
    this.url = value
  }
}

afterEach(() => {
  images.length = 0
  vi.unstubAllGlobals()
})

describe('loadCoverImage', () => {
  it('resolves the decoded image itself, asked for anonymously (#979)', async () => {
    vi.stubGlobal('Image', FakeImage)
    const done = loadCoverImage('https://img/a.jpg')
    const [image] = images
    expect(image.crossOrigin).toBe('anonymous')
    expect(image.url).toBe('https://img/a.jpg')
    image.onload()
    // A plain image: no three.js Texture wraps it.
    await expect(done).resolves.toBe(image)
  })

  it('rejects when the image fails', async () => {
    vi.stubGlobal('Image', FakeImage)
    const done = loadCoverImage('https://img/bad.jpg')
    images[0].onerror()
    await expect(done).rejects.toThrow(/bad\.jpg/)
  })

  it('has nothing to dispose', () => {
    expect(() => disposeCoverImage({})).not.toThrow()
  })
})
