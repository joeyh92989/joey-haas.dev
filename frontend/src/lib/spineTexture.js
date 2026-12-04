/**
 * Canvas2D drawing for a 3D-shelf spine texture (#714).
 *
 * `drawSpine` takes the 2D context as an argument and reads only CSS-token
 * values passed in, so it runs against a recording fake in tests (jsdom has no
 * 2D context) and against a real canvas in the scene.
 */
import { fitTitle, padNumber } from './spineText.js'

/** Canvas width in pixels (the spine's short side). */
export const SPINE_WIDTH = 128
/** Canvas height in pixels (the spine's long side, vertical). */
export const SPINE_HEIGHT = 512

const PAD = 12
const TOP_BAND = 64
const BOTTOM_BAND = 88
const SQUARE = 20

/**
 * Draw one spine onto a 128 x 512 canvas context: surface background, a 1 px
 * border, the catalogue number on top, the title rotated to read bottom to top
 * in the middle, then the year and a status square at the foot. The square is
 * filled with the status colour for `active`, with the text colour for
 * `finished`, and outlined otherwise (the rule of `StatusMark`).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} spec
 * @param {{ title?: string, status?: string, year?: number|null }} spec.item
 * @param {number|string} spec.number Catalogue number; padded to three digits.
 * @param {{ surface: string, line: string, text: string, muted?: string,
 *   statusActive: string }} spec.tokens Resolved colours; `muted` falls back
 *   to `text` when absent.
 * @param {{ mono: string, display: string }} spec.fonts Font family names.
 */
export function drawSpine(ctx, { item, number, tokens, fonts }) {
  const w = SPINE_WIDTH
  const h = SPINE_HEIGHT
  const cx = w / 2
  const muted = tokens.muted ?? tokens.text

  ctx.fillStyle = tokens.surface
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = tokens.line
  ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // Top: catalogue number.
  ctx.fillStyle = tokens.text
  ctx.font = `600 28px "${fonts.mono}"`
  ctx.fillText(padNumber(number), cx, TOP_BAND / 2)

  // Centre: the title, rotated so it reads bottom to top.
  const bandTop = TOP_BAND
  const bandHeight = h - TOP_BAND - BOTTOM_BAND
  const measure = (text, size) => {
    ctx.font = `600 ${size}px "${fonts.display}"`
    return ctx.measureText(text).width
  }
  const { lines, size } = fitTitle(item.title, {
    measure,
    maxWidth: bandHeight - PAD * 2,
    maxLines: 2,
  })
  if (lines.length > 0) {
    const lineHeight = size * 1.15
    ctx.save()
    ctx.translate(cx, bandTop + bandHeight / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillStyle = tokens.text
    ctx.font = `600 ${size}px "${fonts.display}"`
    lines.forEach((line, i) => {
      const y = (i - (lines.length - 1) / 2) * lineHeight
      ctx.fillText(line, 0, y)
    })
    ctx.restore()
  }

  // Bottom: year and status square.
  if (item.year !== null && item.year !== undefined) {
    ctx.fillStyle = muted
    ctx.font = `500 22px "${fonts.mono}"`
    ctx.fillText(String(item.year), cx, h - BOTTOM_BAND + 22)
  }
  const sx = cx - SQUARE / 2
  const sy = h - PAD - SQUARE - 8
  if (item.status === 'active' || item.status === 'finished') {
    ctx.fillStyle = item.status === 'active' ? tokens.statusActive : tokens.text
    ctx.fillRect(sx, sy, SQUARE, SQUARE)
  } else {
    ctx.strokeStyle = tokens.line
    ctx.lineWidth = 2
    ctx.strokeRect(sx, sy, SQUARE, SQUARE)
  }
}
