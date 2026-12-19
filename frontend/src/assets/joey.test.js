import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { inspect } from './jpegMarkers.js'

const file = resolve(dirname(fileURLToPath(import.meta.url)), 'joey.jpg')
const bytes = readFileSync(file)

/**
 * The walker this test used before #1272, kept only to prove the gap: it
 * returns at the first SOF, so a segment placed after SOF is never seen.
 */
function oldInspect(buf) {
  const apps = []
  let i = 2
  while (i < buf.length) {
    const marker = buf[i + 1]
    const len = buf.readUInt16BE(i + 2)
    if (marker >= 0xe0 && marker <= 0xef) apps.push(marker)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return { apps }
    }
    i += 2 + len
  }
  throw new Error('no SOF marker')
}

/** One marker segment: FF, id, then a length that counts itself. */
function segment(marker, payload = [0, 0, 0, 0]) {
  const len = payload.length + 2
  return [0xff, marker, len >> 8, len & 0xff, ...payload]
}

/** A minimal JPEG: SOI, APP0, SOF0 (8x8), `after` segments, SOS, scan data, EOI. */
function buildJpeg(after = []) {
  const sof = segment(0xc0, [8, 0, 8, 0, 8, 1, 1, 0x11, 0])
  const sos = segment(0xda, [1, 1, 0, 0, 0x3f, 0])
  return Buffer.from([
    0xff,
    0xd8,
    ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0]),
    ...sof,
    ...after.flatMap((m) => segment(m)),
    ...sos,
    // Scan data: a stuffed FF00 and an FFE1 pair, which the walker must not read (it stops at SOS).
    0x12,
    0xff,
    0x00,
    0xff,
    0xe1,
    0xff,
    0xd0,
    0xff,
    0xd9,
  ])
}

/** The metadata rule: JFIF only, no APP1-APP15 and no COM. */
function assertNoMetadata(buf) {
  const { markers } = inspect(buf)
  const extra = markers.filter((m) => (m >= 0xe1 && m <= 0xef) || m === 0xfe)
  expect(extra).toEqual([])
}

describe('JPEG marker walk', () => {
  const placed = [
    ['COM', 0xfe],
    ['APP1', 0xe1],
    ['APP2', 0xe2],
    ['APP13', 0xed],
  ]

  it('the old walker misses an APP1 after SOF (documents the gap)', () => {
    const buf = buildJpeg([0xe1])
    // It returns at SOF, so the APP1 behind it is never seen.
    expect(oldInspect(buf).apps).toEqual([0xe0])
    expect(inspect(buf).markers).toContain(0xe1)
  })

  it('does not read marker-like bytes in the scan data', () => {
    const { markers } = inspect(buildJpeg())
    expect(markers).toEqual([0xe0, 0xc0, 0xda])
    expect(markers).not.toContain(0xe1)
  })

  it('reads the size of a synthetic JPEG', () => {
    expect(inspect(buildJpeg())).toMatchObject({ width: 8, height: 8 })
  })

  it('reports every marker up to SOS and stops there', () => {
    const { markers } = inspect(buildJpeg([0xfe]))
    expect(markers).toEqual([0xe0, 0xc0, 0xfe, 0xda])
  })

  it.each(placed)('catches %s placed after SOF', (_name, marker) => {
    const buf = buildJpeg([marker])
    expect(inspect(buf).markers).toContain(marker)
    expect(() => assertNoMetadata(buf)).toThrow()
  })

  it('passes a clean synthetic JPEG', () => {
    expect(() => assertNoMetadata(buildJpeg())).not.toThrow()
  })

  it('skips fill bytes and standalone markers before a segment', () => {
    const head = [0xff, 0xd8, 0xff, 0xff, 0xff, 0x01, 0xff, 0xd0]
    const rest = buildJpeg([0xfe]).subarray(2)
    const { markers } = inspect(Buffer.concat([Buffer.from(head), rest]))
    expect(markers).toContain(0xfe)
  })

  it('throws on a truncated segment instead of reading past the end', () => {
    const buf = buildJpeg([0xfe])
    expect(() => inspect(buf.subarray(0, buf.length - 20))).toThrow()
    expect(() => inspect(Buffer.from([0xff, 0xd8, 0xff]))).toThrow()
  })

  it('throws on a length that runs past the buffer', () => {
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0])
    expect(() => inspect(buf)).toThrow()
  })
})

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
    const { markers } = inspect(bytes)
    expect(markers.filter((m) => m >= 0xe0 && m <= 0xef)).toEqual([0xe0]) // JFIF only
    assertNoMetadata(bytes)
    const text = bytes.toString('latin1')
    expect(text).not.toContain('Exif')
    expect(text).not.toContain('GPS')
  })
})
