// @ts-check
/**
 * Canvas2D drawing for a 3D-shelf spine texture (#714).
 *
 * `drawSpine` takes the 2D context as an argument and reads only CSS-token
 * values passed in, so it runs against a recording fake in tests (jsdom has no
 * 2D context) and against a real canvas in the scene.
 */
import { SHAPES } from './shelf3dLayout.js'
import { fitTitle, padNumber, TITLE_SIZES } from './spineText.js'

/** Canvas height in pixels (the spine's long side, vertical), every shape. */
export const SPINE_HEIGHT = 512

const PAD = 12
const TOP_BAND = 64
const BOTTOM_BAND = 88
/** Mono glyph advance, in em: JetBrains Mono is 0.6. */
const MONO_EM = 0.6
const WEIGHT = 500

/**
 * The canvas size for a case shape: 512 tall, as wide as the spine face is in
 * proportion (thickness / height), so the texture is not squashed on a thin
 * case. Rounded up to an even number, at least 32.
 *
 * @param {'switch'|'n64'|'disc'|'default'} [shape]
 * @returns {{ width: number, height: number }}
 */
export function spineSize(shape = 'default') {
  const [thickness, height] = (SHAPES[shape] ?? SHAPES.default).size
  const raw = Math.ceil((SPINE_HEIGHT * thickness) / height)
  return { width: Math.max(32, raw + (raw % 2)), height: SPINE_HEIGHT }
}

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
 * @param {{ width: number, height: number }} [spec.size] The canvas size
 *   (`spineSize` of the case shape); defaults to the default shape's.
 */
export function drawSpine(
  ctx,
  { item, number, tokens, fonts, size = spineSize('default') },
) {
  const { width: w, height: h } = size
  const cx = w / 2
  const muted = tokens.muted ?? tokens.text

  ctx.fillStyle = tokens.surface
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = tokens.line
  ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // Top: catalogue number, as large as the face is wide.
  const numberSize = Math.max(
    9,
    Math.min(28, Math.floor((w - 6) / (3 * MONO_EM * 1.05))),
  )
  ctx.fillStyle = tokens.text
  ctx.font = `${WEIGHT} ${numberSize}px "${fonts.mono}"`
  ctx.fillText(padNumber(number), cx, TOP_BAND / 2)

  // Centre: the title, rotated so it reads bottom to top. Two lines stack
  // across the width, so the size cap follows it.
  const bandTop = TOP_BAND
  const bandHeight = h - TOP_BAND - BOTTOM_BAND
  const cap = Math.max(8, (w - 8) / 2.3)
  const sizes = [
    ...new Set(TITLE_SIZES.map((s) => Math.floor(Math.min(s, cap)))),
  ]
  const measure = (text, px) => {
    ctx.font = `${WEIGHT} ${px}px "${fonts.display}"`
    return ctx.measureText(text).width
  }
  const { lines, size: titleSize } = fitTitle(item.title, {
    measure,
    maxWidth: bandHeight - PAD * 2,
    maxLines: 2,
    sizes,
  })
  if (lines.length > 0) {
    const lineHeight = titleSize * 1.15
    ctx.save()
    ctx.translate(cx, bandTop + bandHeight / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillStyle = tokens.text
    ctx.font = `${WEIGHT} ${titleSize}px "${fonts.display}"`
    lines.forEach((line, i) => {
      const y = (i - (lines.length - 1) / 2) * lineHeight
      ctx.fillText(line, 0, y)
    })
    ctx.restore()
  }

  // Bottom: year and status square.
  const yearSize = Math.max(
    8,
    Math.min(22, Math.floor((w - 4) / (4 * MONO_EM * 1.05))),
  )
  if (item.year !== null && item.year !== undefined) {
    ctx.fillStyle = muted
    ctx.font = `${WEIGHT} ${yearSize}px "${fonts.mono}"`
    ctx.fillText(String(item.year), cx, h - BOTTOM_BAND + 22)
  }
  const square = Math.min(20, Math.round(w * 0.5))
  const sx = cx - square / 2
  const sy = h - PAD - square - 8
  if (item.status === 'active' || item.status === 'finished') {
    ctx.fillStyle = item.status === 'active' ? tokens.statusActive : tokens.text
    ctx.fillRect(sx, sy, square, square)
  } else {
    ctx.strokeStyle = tokens.line
    ctx.lineWidth = 2
    ctx.strokeRect(sx, sy, square, square)
  }
}
