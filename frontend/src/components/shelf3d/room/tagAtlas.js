import { comingLabel, formatMark } from '../../../lib/cardMarks.js'
import { STATUS_LABEL } from '../../../lib/shelf.js'
import { buildAtlas } from './spineAtlas.js'

/**
 * The cover wall's tags and stickers (#758): the content model of what a card
 * shows around a cover, and the canvas drawing that turns it into atlas tiles
 * for instanced quads. The model is pure, so a test can check every field of
 * the cards view's mapping is present; the drawing needs a 2D context and is
 * checked in a browser.
 */

/**
 * The five status marks, by shape, so status never reads by colour alone:
 * playing a filled dot, finished a solid square, backlog an outlined square,
 * paused a half-filled square and abandoned a struck-through square.
 */
export const STATUS_SHAPES = {
  active: 'filled',
  finished: 'solid',
  backlog: 'outline',
  paused: 'half',
  abandoned: 'struck',
}

/** The mark's shape for a status (an unknown one is the outline). */
export function statusShape(status) {
  return STATUS_SHAPES[status] ?? 'outline'
}

/** "No. 045": the catalogue number as the cards and the list write it. */
export function numberText(number) {
  return number == null ? null : `No. ${String(number).padStart(3, '0')}`
}

const FORMAT_SHORT = {
  'Game-Key Card': 'Key',
  'Code in a box': 'Code',
  // The cards view's "?": a Switch 2 copy whose format was never recorded.
  'Format not recorded': '?',
}

/**
 * Everything a cover's tag, stickers, title and hover card say, from a game:
 * the status shape and word, the rating, the replay count, the format (the
 * short word for the tag, the full words for the card), the favourite and
 * upcoming flags, and the number, title, year and creator. A field a game has
 * no value for is null or false.
 *
 * @param {object} item A shelf row.
 * @param {number} [number] The catalogue number.
 */
export function tagFields(item, number) {
  const words = formatMark(item)
  const coming = comingLabel(item)
  const plays = item.times_completed
  return {
    id: item.id,
    number: number ?? null,
    numberText: numberText(number),
    title: item.title,
    status: item.status,
    statusWord: STATUS_LABEL[item.status] ?? null,
    shape: statusShape(item.status),
    rating: item.rating ? item.rating : null,
    // The cards view's ×N sits on a finished game's poster only; an upcoming
    // one holds that corner with its ribbon.
    replays: !coming && plays > 1 ? plays : null,
    format: FORMAT_SHORT[words] ?? null,
    formatWords: words,
    favourite: Boolean(item.favorite),
    upcoming: coming,
    year: item.year ?? null,
    creator: item.creator ?? null,
    meta: [item.year, item.creator].filter(Boolean).join(' · '),
  }
}

/**
 * The hover card's lines, from `tagFields`: the number and status word, the
 * title, year and creator, the rating, the format and replays in words, the
 * upcoming ribbon, and the prompt. A line a game has no value for is left out.
 *
 * @param {ReturnType<typeof tagFields>} f
 * @returns {{ number: string|null, status: string|null, title: string,
 *   meta: string, rating: string|null, format: string|null,
 *   replays: string|null, upcoming: string|null, favourite: boolean,
 *   prompt: string }}
 */
export function cardLines(f) {
  return {
    number: f.numberText,
    status: f.statusWord,
    title: f.title,
    meta: f.meta,
    rating: f.rating ? `Rated ${f.rating} / 10` : null,
    format: f.formatWords,
    replays: f.replays ? `Finished ${f.replays} times` : null,
    upcoming: f.upcoming,
    favourite: f.favourite,
    prompt: 'Click to open',
  }
}

/** One line for assistive technology: number, title, status, rating, favourite, replays, format. */
export function spokenLine(f) {
  return [
    f.numberText,
    f.title,
    f.statusWord,
    f.rating ? `rated ${f.rating} out of 10` : null,
    f.favourite ? 'favourite' : null,
    f.replays ? `finished ${f.replays} times` : null,
    f.formatWords,
    f.upcoming,
  ]
    .filter(Boolean)
    .join(', ')
}

/* ---- drawing ---- */

/** The tag's fixed colours: light ink on a dark chip, so it holds over any scene and theme. */
const INK = '#f4f2fa'
const CHIP = 'rgba(14, 13, 22, 0.9)'
const PLAYING = '#62d38d'
const HEART = '#ef476f'
const RIBBON = '#ffd23f'
const sans = (px, weight = 700) =>
  `${weight} ${px}px "Inter", system-ui, sans-serif`

/** Atlas pixels per wall unit for a tag tile, and a tile's height: tag row, then title row. */
export const TAG_PX = 200
export const TILE_H = 112
const CHIP_H = 60

/** The tile's size in px for a cover `w` wall units wide. */
export function tagTileSize(w) {
  return { width: Math.max(64, Math.round(w * TAG_PX)), height: TILE_H }
}

/**
 * Draws a status mark of `size` px at `(x, y)` (its top left): the five shapes
 * of `STATUS_SHAPES`, in the tag's fixed ink.
 */
export function drawStatusMark(ctx, shape, x, y, size) {
  const line = Math.max(2, size * 0.12)
  ctx.save()
  ctx.lineWidth = line
  ctx.lineJoin = 'miter'
  if (shape === 'filled') {
    ctx.fillStyle = PLAYING
    ctx.beginPath()
    ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }
  const inset = line / 2
  const box = [x + inset, y + inset, size - line, size - line]
  ctx.strokeStyle = INK
  ctx.fillStyle = INK
  if (shape === 'solid') ctx.fillRect(x, y, size, size)
  else {
    ctx.strokeRect(...box)
    if (shape === 'half') ctx.fillRect(x, y, size / 2, size)
    if (shape === 'struck') {
      ctx.beginPath()
      ctx.moveTo(x + size * 0.12, y + size * 0.88)
      ctx.lineTo(x + size * 0.88, y + size * 0.12)
      ctx.stroke()
    }
  }
  ctx.restore()
}

/** Text cut with an ellipsis to fit `max` px (the font is already set). */
function clip(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text
  let out = text
  while (out.length > 1 && ctx.measureText(`${out}…`).width > max) {
    out = out.slice(0, -1)
  }
  return `${out.trimEnd()}…`
}

/**
 * Draws one cover's tag tile: a dark chip with the status mark (and its word
 * on a wide cover), the rating, ×N replays and the Key or Code mark; and under
 * it the title (with the number before it on a wide cover), in light ink with
 * a dark halo, so it reads over the blurred room in both themes.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof tagFields>} f
 * @param {number} w Tile width, px.
 * @param {number} h Tile height, px.
 * @param {boolean} wide From 100 px of cover on screen: the word and the number.
 */
export function drawTagTile(ctx, f, w, h, wide) {
  const k = h / TILE_H
  const chipH = CHIP_H * k
  const pad = 9 * k
  ctx.fillStyle = CHIP
  ctx.beginPath()
  ctx.roundRect(0, 0, w, chipH, 8 * k)
  ctx.fill()
  const mark = 30 * k
  const mid = chipH / 2
  drawStatusMark(ctx, f.shape, pad, mid - mark / 2, mark)
  let x = pad + mark + 8 * k
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  const text = (value, size, weight = 700) => {
    ctx.font = sans(Math.round(size * k), weight)
    ctx.fillText(value, x, mid + 1 * k)
    x += ctx.measureText(value).width + 8 * k
  }
  // What the right edge holds is measured first, so the left side never runs into it.
  let right = w - pad
  if (f.format) {
    ctx.font = sans(Math.round(26 * k), 600)
    const fw = ctx.measureText(f.format).width + 14 * k
    right -= fw
    ctx.strokeStyle = INK
    ctx.lineWidth = 2 * k
    ctx.beginPath()
    ctx.roundRect(right, mid - 18 * k, fw, 36 * k, 6 * k)
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.fillText(f.format, right + fw / 2, mid + 1 * k)
    ctx.textAlign = 'left'
    right -= 6 * k
  }
  const fits = (value, size) => {
    ctx.font = sans(Math.round(size * k))
    return x + ctx.measureText(value).width <= right
  }
  if (wide && f.statusWord && fits(f.statusWord, 28))
    text(f.statusWord, 28, 600)
  if (f.rating && fits(String(f.rating), 36)) text(String(f.rating), 36)
  if (f.replays && fits(`×${f.replays}`, 28)) text(`×${f.replays}`, 28, 600)

  // The title row.
  const title =
    wide && f.numberText ? `${f.numberText.slice(4)} ${f.title}` : f.title
  const size = Math.round(32 * k)
  ctx.font = sans(size, 600)
  ctx.textBaseline = 'alphabetic'
  const y = chipH + (h - chipH) * 0.8
  const line = clip(ctx, title, w - 2 * k)
  ctx.lineJoin = 'round'
  ctx.lineWidth = 5 * k
  ctx.strokeStyle = 'rgba(10, 9, 18, 0.85)'
  ctx.strokeText(line, 1 * k, y)
  ctx.fillStyle = INK
  ctx.fillText(line, 1 * k, y)
}

/** The sticker atlas's tiles: the heart, and the upcoming ribbon across a corner. */
export const STICKER_TILES = { heart: 0, ribbon: 1 }
const STICKER_PX = 128

/** Draws the heart sticker: a rose heart in a light ring, in the corner of a cover. */
export function drawHeart(ctx, size) {
  const c = size / 2
  ctx.fillStyle = INK
  ctx.beginPath()
  ctx.arc(c, c, size * 0.44, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = HEART
  ctx.beginPath()
  const s = size * 0.25
  ctx.moveTo(c, c + s * 1.15)
  ctx.bezierCurveTo(
    c - s * 2.1,
    c - s * 0.1,
    c - s * 0.9,
    c - s * 1.6,
    c,
    c - s * 0.55,
  )
  ctx.bezierCurveTo(
    c + s * 0.9,
    c - s * 1.6,
    c + s * 2.1,
    c - s * 0.1,
    c,
    c + s * 1.15,
  )
  ctx.fill()
}

/** Draws the upcoming ribbon: a yellow band cutting a square's upper-left corner. */
export function drawRibbon(ctx, size) {
  ctx.fillStyle = RIBBON
  ctx.beginPath()
  ctx.moveTo(0, size * 0.62)
  ctx.lineTo(size * 0.62, 0)
  ctx.lineTo(size * 0.9, 0)
  ctx.lineTo(0, size * 0.9)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(40, 32, 0, 0.55)'
  ctx.lineWidth = Math.max(2, size * 0.02)
  ctx.beginPath()
  ctx.moveTo(0, size * 0.62)
  ctx.lineTo(size * 0.62, 0)
  ctx.moveTo(0, size * 0.9)
  ctx.lineTo(size * 0.9, 0)
  ctx.stroke()
}

/**
 * The sticker atlas, drawn once: the heart and the ribbon side by side.
 *
 * @returns {{ canvas: HTMLCanvasElement, uvs: Float32Array }} `uvs` is `[u, v, du, dv]` per tile.
 */
export function buildStickerAtlas() {
  return buildAtlas(
    [
      {
        width: STICKER_PX,
        height: STICKER_PX,
        draw: (ctx) => drawHeart(ctx, STICKER_PX),
      },
      {
        width: STICKER_PX,
        height: STICKER_PX,
        draw: (ctx) => drawRibbon(ctx, STICKER_PX),
      },
    ],
    { width: 512 },
  )
}

/**
 * The tag atlas for a page: one tile per slot, in the slots' order, sized to
 * the cover and drawn from the game's fields.
 *
 * @param {Array<{ fields: ReturnType<typeof tagFields>, w: number }>} tiles
 * @param {{ wide: boolean[], width?: number, into?: object }} options
 *   `wide[i]` for tile `i`; `into` a kept `{ canvas, context }` to draw on
 *   again (see `buildAtlas`).
 * @returns {ReturnType<typeof buildAtlas>}
 */
export function buildTagAtlas(tiles, { wide, width = 2048, into }) {
  return buildAtlas(
    tiles.map(({ fields, w }, i) => ({
      ...tagTileSize(w),
      draw: (ctx, tw, th) => drawTagTile(ctx, fields, tw, th, wide[i]),
    })),
    { width, into },
  )
}
