import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const file = resolve(dirname(fileURLToPath(import.meta.url)), 'joey.jpg')
const bytes = readFileSync(file)

/** Walks the JPEG markers; returns the SOF size and the APPn marker ids. */
function inspect(buf) {
  expect(buf[0]).toBe(0xff)
  expect(buf[1]).toBe(0xd8)
  const apps = []
  let i = 2
  while (i < buf.length) {
    expect(buf[i]).toBe(0xff)
    const marker = buf[i + 1]
    const len = buf.readUInt16BE(i + 2)
    if (marker >= 0xe0 && marker <= 0xef) apps.push(marker)
    // SOF0, SOF1, SOF2: height then width follow precision.
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return {
        height: buf.readUInt16BE(i + 5),
        width: buf.readUInt16BE(i + 7),
        apps,
      }
    }
    i += 2 + len
  }
  throw new Error('no SOF marker')
}

describe('About photo asset', () => {
  it('is a 288x288 square', () => {
    const { width, height } = inspect(bytes)
    expect(width).toBe(288)
    expect(height).toBe(288)
  })

  it('stays small', () => {
    expect(bytes.length).toBeLessThan(40000)
  })

  // The repo is public: no camera or location metadata may ship.
  it('carries no EXIF, GPS or ICC metadata', () => {
    const { apps } = inspect(bytes)
    expect(apps).toEqual([0xe0]) // JFIF only
    const text = bytes.toString('latin1')
    expect(text).not.toContain('Exif')
    expect(text).not.toContain('GPS')
  })
})
