import { describe, expect, it } from 'vitest'
import {
  drawCaseFront,
  drawCaseSpine,
  hashId,
  spineArtSize,
  tintFor,
} from './roomCaseArt.js'

/** A context that records every call and property write. */
function recorder() {
  const log = []
  const ctx = new Proxy(
    {},
    {
      get(_, name) {
        if (name === 'measureText')
          return (t) => ({ width: String(t).length * 6 })
        if (
          name === 'createLinearGradient' ||
          name === 'createRadialGradient'
        ) {
          return () => ({ addColorStop() {} })
        }
        return (...args) => log.push([name, ...args])
      },
      set(_, name, value) {
        log.push([`set ${name}`, value])
        return true
      },
    },
  )
  return { ctx, log }
}

const item = {
  id: 'a',
  title: 'A Long Game Title',
  year: 1998,
  status: 'active',
}
const texts = (log) => log.filter(([n]) => n === 'fillText').map(([, t]) => t)

describe('roomCaseArt', () => {
  it('hashes and tints stably', () => {
    expect(hashId('abc')).toBe(hashId('abc'))
    expect(hashId('abc')).not.toBe(hashId('abd'))
    expect(tintFor('abc')).toMatch(/^hsl\(\d+, 58%, 42%\)$/)
  })

  it('sizes a spine in proportion, at least 32 wide and even', () => {
    const s = spineArtSize('switch', 0.101, 1.711)
    expect(s.height).toBe(768)
    expect(s.width % 2).toBe(0)
    expect(s.width).toBeGreaterThanOrEqual(32)
    expect(spineArtSize('n64', 0.334, 1.274).height).toBe(512)
  })

  it('writes the inventory label on every kind of spine', () => {
    for (const kind of ['switch', 'switch2', 'n64', 'disc']) {
      const { ctx, log } = recorder()
      drawCaseSpine(ctx, {
        kind,
        item,
        number: 7,
        tint: '#336',
        width: 50,
        height: 768,
      })
      const t = texts(log)
      expect(t.some((x) => String(x).includes('007'))).toBe(true)
      expect(t).toContain('1998')
    }
  })

  it('draws the foil dot only for a favourite', () => {
    const arcs = (favorite) => {
      const { ctx, log } = recorder()
      drawCaseSpine(ctx, {
        kind: 'switch',
        item: { ...item, favorite },
        number: 7,
        tint: '#336',
        width: 50,
        height: 768,
      })
      return log.filter(([n]) => n === 'arc').length
    }
    expect(arcs(true)).toBe(1)
    expect(arcs(false)).toBe(0)
  })

  it('draws a front with and without a cover', () => {
    for (const kind of ['switch', 'switch2', 'n64']) {
      const plain = recorder()
      drawCaseFront(plain.ctx, {
        kind,
        item,
        number: 7,
        tint: '#336',
        width: 128,
        height: 200,
      })
      expect(texts(plain.log).length).toBeGreaterThan(0)
      const covered = recorder()
      drawCaseFront(covered.ctx, {
        kind,
        item,
        number: 7,
        tint: '#336',
        width: 128,
        height: 200,
        image: { width: 90, height: 120 },
      })
      expect(covered.log.some(([n]) => n === 'drawImage')).toBe(true)
    }
  })
})
