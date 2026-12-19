/**
 * Walks the header markers of a JPEG, from SOI up to SOS (0xDA), after which
 * entropy-coded data follows and no more headers exist. Test support for
 * `joey.test.js`; not shipped to the browser.
 *
 * Standalone markers without a length (SOI, EOI, RSTn 0xD0-0xD7, TEM 0x01) and
 * 0xFF fill bytes are skipped. Every other marker reads a 2-byte length that
 * counts itself. Any read past the buffer throws.
 *
 * @param {Buffer} buf
 * @returns {{ width: number, height: number, markers: number[] }} the SOF
 *   size and every marker id seen before SOS (SOS included)
 */
export function inspect(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG (no SOI)')
  const markers = []
  let size = null
  let i = 2
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error(`expected a marker at byte ${i}`)
    const marker = buf[i + 1]
    if (marker === undefined) throw new Error('truncated marker')
    if (marker === 0xff) {
      i += 1 // fill byte: the next 0xFF may start the marker
      continue
    }
    if (
      marker === 0x01 ||
      marker === 0xd8 ||
      marker === 0xd9 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      i += 2
      continue
    }
    if (i + 4 > buf.length) throw new Error('truncated segment length')
    const len = buf.readUInt16BE(i + 2)
    if (len < 2 || i + 2 + len > buf.length)
      throw new Error(`bad segment length at byte ${i}`)
    markers.push(marker)
    // SOF0, SOF1, SOF2: height then width follow the precision byte.
    if (
      size === null &&
      (marker === 0xc0 || marker === 0xc1 || marker === 0xc2)
    ) {
      if (len < 7) throw new Error('short SOF segment')
      size = { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
    }
    if (marker === 0xda) {
      if (size === null) throw new Error('no SOF marker')
      return { ...size, markers }
    }
    i += 2 + len
  }
  throw new Error('no SOS marker')
}
