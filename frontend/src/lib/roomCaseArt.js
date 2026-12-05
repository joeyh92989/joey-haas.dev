/**
 * Canvas2D art for the cozy room's cases (#741): spines and front covers per
 * platform, ported from the mockup's `shared/caseart.js`. Every function takes
 * the 2D context as an argument and reads no globals, so tests run it against
 * a recording fake (jsdom has no 2D context) and the scene runs it on a real
 * canvas. No `three` import.
 *
 * The art is the objects' own colours (a red Switch spine, a black N64 box), so
 * it does not follow the site theme; see the design's decision 6.
 */
import { padNumber } from './spineText.js'

/** The Switch red. A plain colour, not a logo. */
export const SWITCH_RED = '#e4000f'
const N64_RED = '#c9211c'
const PAPER = '#f4f0e6'
const INK = '#231f1a'
const FOIL = ['#fff3b0', '#e8b923', '#9a6a08']
/** Dark card colours for a game with no cover colour of its own. */
export const TINTS = [
  '#1d1d22',
  '#1e2a4a',
  '#3a1f4d',
  '#16402f',
  '#5a1a1a',
  '#3d3320',
]

/** FNV-1a hash of a string: a stable per-game seed. */
export function hashId(id) {
  let h = 2166136261
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h >>> 0
}

/** The cover-colour stand-in for a game: a stable, fairly saturated hue. */
export function tintFor(id) {
  const hue = hashId(id) % 360
  return `hsl(${hue}, 58%, 42%)`
}

const mono = (px) => `500 ${px}px "JetBrains Mono"`
const sans = (px, weight = 700) => `${weight} ${px}px "Inter"`
const serif = (px) => `500 ${px}px "Source Serif 4"`

/** The fonts the art uses, as `document.fonts.load` strings. */
export const ART_FONTS = [sans(20, 700), mono(14), serif(20)]

/**
 * The title as one or two lines at the largest size that fits `maxLen`, or
 * cut with an ellipsis at the smallest size.
 */
function fitLines(ctx, text, maxLen, sizes, font, twoLinesUpTo) {
  const width = (t) => ctx.measureText(t).width
  for (const size of sizes) {
    ctx.font = font(size)
    if (width(text) <= maxLen) return { lines: [text], size }
    if (size <= twoLinesUpTo) {
      const words = text.split(' ')
      let best = null
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' ')
        const b = words.slice(i).join(' ')
        const widest = Math.max(width(a), width(b))
        if (widest <= maxLen && (!best || widest < best.widest)) {
          best = { widest, lines: [a, b] }
        }
      }
      if (best) return { lines: best.lines, size }
    }
  }
  const size = sizes[sizes.length - 1]
  ctx.font = font(size)
  let t = text
  while (t.length > 3 && width(`${t}…`) > maxLen) t = t.slice(0, -1)
  return { lines: [`${t.trimEnd()}…`], size }
}

/**
 * The inventory label: the catalogue number, the year and the status mark, on
 * a paper patch. The mark follows `StatusMark`: filled green for active, filled
 * ink for finished, an outline for anything else. Returns the label's top y.
 */
function drawLabel(ctx, w, h, item, number, wide, bottom) {
  const labelH = wide ? 122 : 104
  const x = wide ? 9 : 3
  const labelW = w - x * 2
  const y = h - labelH - bottom
  ctx.fillStyle = PAPER
  ctx.fillRect(x, y, labelW, labelH)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  const numberSize = wide ? 22 : Math.min(15, Math.floor((labelW - 4) / 1.8))
  ctx.font = mono(numberSize)
  const digits = padNumber(number)
  ctx.fillText(wide ? `No. ${digits}` : digits, w / 2, y + labelH * 0.23)
  if (item.year != null) {
    ctx.fillStyle = '#57534d'
    ctx.font = mono(wide ? 18 : Math.min(12, Math.floor((labelW - 2) / 2.4)))
    ctx.fillText(String(item.year), w / 2, y + labelH * 0.5)
  }
  const square = wide ? 20 : 13
  const sx = w / 2 - square / 2
  const sy = y + labelH * 0.78 - square / 2
  if (item.status === 'active' || item.status === 'finished') {
    ctx.fillStyle = item.status === 'active' ? '#2a8556' : '#2b2f35'
    ctx.fillRect(sx, sy, square, square)
  } else {
    ctx.strokeStyle = '#5b616a'
    ctx.lineWidth = wide ? 2.5 : 2
    ctx.strokeRect(sx + 1, sy + 1, square - 2, square - 2)
  }
  return y
}

/** The title down the spine, reading bottom to top. */
function drawSpineTitle(
  ctx,
  w,
  top,
  bottom,
  title,
  sizes,
  font,
  color,
  twoUpTo,
) {
  const length = bottom - top
  const { lines, size } = fitLines(
    ctx,
    title,
    length - 16,
    sizes,
    font,
    twoUpTo,
  )
  ctx.save()
  ctx.translate(w / 2, top + length / 2)
  ctx.rotate(Math.PI / 2)
  ctx.font = font(size)
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((line, i) =>
    ctx.fillText(
      line,
      0,
      (i - (lines.length - 1) / 2) * size * 1.12 + size * 0.04,
    ),
  )
  ctx.restore()
}

/** A gold foil dot, the mark of a favourite, centred at (x, y). */
function drawFoilDot(ctx, x, y, radius) {
  const grad = ctx.createRadialGradient(
    x - radius * 0.3,
    y - radius * 0.3,
    radius * 0.1,
    x,
    y,
    radius,
  )
  grad.addColorStop(0, FOIL[0])
  grad.addColorStop(0.55, FOIL[1])
  grad.addColorStop(1, FOIL[2])
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fill()
}

/**
 * A saturated, mid-tone CSS colour from a cover image's average, for the N64
 * strip and card. `scratch(w, h)` makes a small canvas; null without one.
 */
export function coverTint(image, scratch) {
  const small = scratch?.(4, 4)
  if (!small?.context || !image?.width) return null
  small.context.drawImage(image, 0, 0, 4, 4)
  const d = small.context.getImageData(0, 0, 4, 4).data
  let r = 0
  let g = 0
  let b = 0
  for (let i = 0; i < d.length; i += 4) {
    r += d[i]
    g += d[i + 1]
    b += d[i + 2]
  }
  const n = d.length / 4
  const max = Math.max(r, g, b) / n / 255
  const min = Math.min(r, g, b) / n / 255
  const l0 = (max + min) / 2
  const delta = max - min
  let h = 0
  if (delta > 0) {
    if (max === r / n / 255) h = ((g - b) / n / 255 / delta + 6) % 6
    else if (max === g / n / 255) h = (b - r) / n / 255 / delta + 2
    else h = (r - g) / n / 255 / delta + 4
  }
  const sat0 = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l0 - 1))
  const s = Math.min(0.75, sat0 * 1.9 + 0.12)
  const l = Math.min(0.5, Math.max(0.3, l0))
  return `hsl(${Math.round(h * 60)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
}

const TITLE_SIZES = [23, 21, 19, 17, 15, 13]
const N64_TITLE_SIZES = [40, 36, 32, 28, 25, 22]

/**
 * The texture-space size of a spine tile: as tall as the kind's art is
 * (768, or 512 for an N64 box) and as wide as the face is in proportion,
 * rounded up to an even number, at least 32.
 *
 * @param {'switch'|'switch2'|'n64'|'disc'} kind
 * @param {number} spineW The spine face width (a case's thickness, less insets).
 * @param {number} spineH The spine face height.
 * @returns {{ width: number, height: number }}
 */
export function spineArtSize(kind, spineW, spineH) {
  const height = kind === 'n64' ? 512 : 768
  const raw = Math.ceil((height * spineW) / spineH)
  return { width: Math.max(32, raw + (raw % 2)), height }
}

/**
 * Draws one spine into a `width` x `height` art space (the caller scales the
 * context). Switch: red, with the title in white. Switch 2: a dark ground
 * tinted by the cover colour with a red head and foot, the art across the
 * spine. N64: a black box spine with a red head band, a strip of the cover's
 * colour under it and the title down the length. Disc: a black keep case.
 * Every spine has the inventory label, and a favourite gets a foil dot in the
 * head.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} spec
 * @param {'switch'|'switch2'|'n64'|'disc'} spec.kind
 * @param {{ title: string, year?: number|null, status?: string, favorite?: boolean }} spec.item
 * @param {number|string} spec.number Catalogue number.
 * @param {string} spec.tint A CSS colour standing for the cover's colour.
 * @param {number} spec.width Art-space width.
 * @param {number} spec.height Art-space height.
 */
export function drawCaseSpine(
  ctx,
  { kind, item, number, tint, width, height, image = null, scratch },
) {
  const w = width
  const h = height
  if (kind === 'switch') {
    ctx.fillStyle = SWITCH_RED
    ctx.fillRect(0, 0, w, h)
    const top = drawLabel(ctx, w, h, item, number, false, 10)
    drawSpineTitle(
      ctx,
      w,
      40,
      top - 8,
      item.title,
      TITLE_SIZES,
      sans,
      '#fff',
      0,
    )
    if (item.favorite) drawFoilDot(ctx, w / 2, 21, Math.min(9, w * 0.3))
  } else if (kind === 'switch2') {
    ctx.fillStyle = '#26262b'
    ctx.fillRect(0, 0, w, h)
    // The art runs across the spine: the cover's left edge, stretched.
    const strip = image ? scratch?.(4, 24) : null
    if (strip?.context) {
      strip.context.drawImage(
        image,
        0,
        0,
        image.width * 0.2,
        image.height,
        0,
        0,
        4,
        24,
      )
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(strip.canvas, 0, 0, w, h)
    } else {
      ctx.fillStyle = tint
      ctx.fillRect(0, 0, w, h)
    }
    ctx.fillStyle = 'rgba(0,0,0,.3)'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = SWITCH_RED
    ctx.fillRect(0, 0, w, 34)
    ctx.fillRect(0, h - 16, w, 16)
    const top = drawLabel(ctx, w, h, item, number, false, 24)
    drawSpineTitle(
      ctx,
      w,
      46,
      top - 8,
      item.title,
      TITLE_SIZES,
      sans,
      '#fff',
      0,
    )
    if (item.favorite) drawFoilDot(ctx, w / 2, 17, Math.min(8, w * 0.28))
  } else if (kind === 'n64') {
    ctx.fillStyle = '#15151a'
    ctx.fillRect(0, 0, w, h)
    const shade = ctx.createLinearGradient(0, 0, w, 0)
    shade.addColorStop(0, 'rgba(255,255,255,.07)')
    shade.addColorStop(0.5, 'rgba(0,0,0,0)')
    shade.addColorStop(1, 'rgba(0,0,0,.2)')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = N64_RED
    ctx.fillRect(0, 0, w, 46)
    ctx.fillStyle = tint
    ctx.fillRect(0, 46, w, 12)
    const top = drawLabel(ctx, w, h, item, number, true, 14)
    drawSpineTitle(
      ctx,
      w,
      66,
      top - 6,
      item.title,
      N64_TITLE_SIZES,
      sans,
      '#fff',
      40,
    )
    if (item.favorite) drawFoilDot(ctx, w / 2, 23, 12)
  } else {
    ctx.fillStyle = '#202024'
    ctx.fillRect(0, 0, w, h)
    const top = drawLabel(ctx, w, h, item, number, false, 10)
    drawSpineTitle(
      ctx,
      w,
      30,
      top - 8,
      item.title,
      [26, 23, 20, 17, 15],
      (s) => sans(s, 600),
      PAPER,
      26,
    )
    if (item.favorite) drawFoilDot(ctx, w / 2, 15, Math.min(8, w * 0.28))
  }
}

/** Draws `img` to cover the rectangle, cropping the long side. */
function coverFit(ctx, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height)
  const sw = w / s
  const sh = h / s
  ctx.drawImage(
    img,
    (img.width - sw) / 2,
    (img.height - sh) / 2,
    sw,
    sh,
    x,
    y,
    w,
    h,
  )
}

/** A typeset title card for a game with no cover loaded: tint, a quiet shape, the title. */
function drawPlaceholder(ctx, item, number, tint, x, y, w, h) {
  const grad = ctx.createLinearGradient(x, y, x + w * 0.4, y + h)
  grad.addColorStop(0, tint)
  grad.addColorStop(1, '#14121c')
  ctx.fillStyle = grad
  ctx.fillRect(x, y, w, h)
  const seed = hashId(item.id ?? item.title)
  ctx.globalAlpha = 0.16
  ctx.fillStyle = PAPER
  ctx.beginPath()
  ctx.arc(
    x + w * (0.25 + (seed % 50) / 100),
    y + h * (0.68 + (seed % 12) / 100),
    w * (0.22 + (seed % 16) / 100),
    0,
    Math.PI * 2,
  )
  ctx.fill()
  ctx.fillRect(
    x + w * 0.08,
    y + h * (0.1 + (seed % 6) / 100),
    w * 0.84,
    Math.max(2, h * 0.006),
  )
  ctx.globalAlpha = 1
  ctx.fillStyle = PAPER
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const size = Math.round(w * 0.105)
  ctx.font = serif(size)
  const lines = []
  let line = ''
  for (const word of String(item.title).split(' ')) {
    const t = line ? `${line} ${word}` : word
    if (ctx.measureText(t).width > w * 0.84 && line) {
      lines.push(line)
      line = word
    } else line = t
  }
  lines.push(line)
  lines
    .slice(0, 6)
    .forEach((l, i, all) =>
      ctx.fillText(
        l,
        x + w / 2,
        y + h * 0.4 + (i - (all.length - 1) / 2) * size * 1.2,
      ),
    )
  ctx.font = mono(Math.max(9, Math.round(w * 0.045)))
  ctx.fillStyle = 'rgba(244,240,230,.75)'
  ctx.fillText(
    `No. ${padNumber(number)}${item.year ? `  ${item.year}` : ''}`,
    x + w / 2,
    y + h - Math.round(h * 0.07),
  )
}

/**
 * Draws a case's front (the face the cover shows on) into a `width` x
 * `height` art space. With `image` (a loaded cover, any `drawImage` source
 * with `width` and `height`) it is the cover; without, a typeset title card.
 * A Switch 2 case gets a red banner across the top and a Switch case a red
 * tab. An N64 box is landscape: the portrait cover over a blurred fill of
 * itself, and a red stripe down one side.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} spec
 * @param {'switch'|'switch2'|'n64'|'disc'} spec.kind
 * @param {{ id?: *, title: string, year?: number|null }} spec.item
 * @param {number|string} spec.number
 * @param {string} spec.tint
 * @param {number} spec.width
 * @param {number} spec.height
 * @param {{ width: number, height: number }|null} [spec.image]
 * @param {(w: number, h: number) => { canvas: *, context: * }} [spec.scratch]
 *   Makes a small scratch canvas for the N64 blur; absent, the fill is flat.
 */
export function drawCaseFront(
  ctx,
  { kind, item, number, tint, width, height, image = null, scratch },
) {
  const w = width
  const h = height
  if (kind === 'n64') {
    const stripe = Math.round(w * 0.085)
    if (image) {
      const small = scratch?.(12, 8)
      if (small?.context) {
        small.context.drawImage(image, 0, 0, 12, 8)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(small.canvas, 0, 0, w, h)
      } else {
        ctx.fillStyle = '#16161c'
        ctx.fillRect(0, 0, w, h)
      }
      ctx.fillStyle = 'rgba(0,0,0,.5)'
      ctx.fillRect(0, 0, w, h)
      const artW = h * (image.width / image.height)
      ctx.drawImage(image, (w - stripe - artW) / 2, 0, artW, h)
    } else drawPlaceholder(ctx, item, number, tint, 0, 0, w - stripe, h)
    ctx.fillStyle = N64_RED
    ctx.fillRect(w - stripe, 0, stripe, h)
    return
  }
  const banner = kind === 'switch2' ? Math.round(h * 0.07) : 0
  if (image) coverFit(ctx, image, 0, banner, w, h - banner)
  else drawPlaceholder(ctx, item, number, tint, 0, banner, w, h - banner)
  if (kind === 'switch2') {
    ctx.fillStyle = SWITCH_RED
    ctx.fillRect(0, 0, w, banner)
  } else if (kind === 'switch') {
    ctx.fillStyle = SWITCH_RED
    ctx.fillRect(0, 0, Math.round(w * 0.055), Math.round(h * 0.17))
  }
}
