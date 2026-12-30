/**
 * Library Card drawing (#862 prototype, used by #863).
 *
 * A game card is a 1080x1350 PNG (4:5) drawn with Canvas 2D in the browser.
 * `renderLibraryCard` is the one entry point: it waits for the serif, loads the
 * cover with `crossOrigin = 'anonymous'`, draws, and returns a Blob. When the
 * cover is missing, fails to load, or taints the canvas (`toBlob` throws), it
 * draws the coverless card instead, so a visitor always gets a card.
 *
 * Nothing here imports React or touches the page except `readTheme` and
 * `renderLibraryCard`, which take their globals as arguments. Load it with
 * `import()` only, so its bytes stay out of every page chunk.
 */
import { tagWords } from '../content/tags.js'
import { itemKey } from './spinePaths.js'

/** 4:5: fills a phone screen and is the common social portrait ratio. */
export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1350

const PAD = 72
const COVER_W = 480
const COVER_H = 640 // 3:4, the game cover ratio the item page uses.
const ELLIPSIS = '…'
const FOOTER_Y = CARD_HEIGHT - PAD - 24
/** The lowest baseline the take may use: leaves clear air above the footer. */
const TAKE_FLOOR = FOOTER_Y - 56
const TAKE_STEP = 42

/** The first family of a CSS font stack, unquoted: `'Inter', serif` -> Inter. */
export function firstFamily(stack) {
  return String(stack)
    .split(',')[0]
    .trim()
    .replace(/^['"]|['"]$/g, '')
}

/**
 * Colours and font stacks from the current theme tokens. Read at draw time so
 * the card follows the theme the visitor is looking at.
 */
export function readTheme(el, getStyle) {
  const style = getStyle(el)
  const get = (name) => style.getPropertyValue(name).trim()
  return {
    bg: get('--bg'),
    surface: get('--surface'),
    sunken: get('--sunken'),
    text: get('--text'),
    text2: get('--text-2'),
    accent: get('--accent'),
    accentInk: get('--accent-ink'),
    accentText: get('--accent-text'),
    line: get('--line-card'),
    rating: get('--rating'),
    serif: get('--font-display'),
    sans: get('--font-sans'),
    mono: get('--font-mono'),
  }
}

/**
 * Greedy word wrap. `measure(text)` is the pixel width. At most `maxLines`
 * lines; if text remains, the last line ends with an ellipsis that still fits.
 * A word wider than the line is broken by character.
 */
export function wrapText(measure, text, maxWidth, maxLines) {
  const words = String(text ?? '')
    .split(/\s+/)
    .filter(Boolean)
  const lines = []
  let current = ''
  let truncated = false
  const push = (line) => {
    if (lines.length < maxLines) lines.push(line)
    else truncated = true
  }
  for (const word of words) {
    if (truncated) break
    const trial = current ? `${current} ${word}` : word
    if (measure(trial) <= maxWidth) {
      current = trial
      continue
    }
    if (current) push(current)
    current = ''
    let rest = word
    while (!truncated && measure(rest) > maxWidth) {
      let n = rest.length
      while (n > 1 && measure(rest.slice(0, n)) > maxWidth) n--
      push(rest.slice(0, n))
      rest = rest.slice(n)
    }
    if (!truncated) current = rest
  }
  if (!truncated && current) push(current)
  if (truncated && lines.length) {
    let last = lines[lines.length - 1]
    while (last.length > 1 && measure(last + ELLIPSIS) > maxWidth) {
      last = last.slice(0, -1).trimEnd()
    }
    lines[lines.length - 1] = last + ELLIPSIS
  }
  return lines
}

/** The source rectangle that fills a box of `dw` x `dh` from an image (cover fit). */
export function coverCrop(iw, ih, dw, dh) {
  const scale = Math.max(dw / iw, dh / ih)
  const sw = dw / scale
  const sh = dh / scale
  return { sx: (iw - sw) / 2, sy: (ih - sh) / 2, sw, sh }
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r)
  else ctx.rect(x, y, w, h)
}

function metaLine(item) {
  return [item.platform, item.year].filter(Boolean).join(' · ')
}

function tagList(item, limit) {
  return (item.tags ?? [])
    .filter((t) => t.tag)
    .map(
      (t) => tagWords[item.type ?? 'game']?.[t.group]?.tags?.[t.tag] ?? t.tag,
    )
    .slice(0, limit)
}

/**
 * Draws the card onto `ctx` and returns which layout was used. `image` is a
 * loaded HTMLImageElement (or anything with natural sizes), or null for the
 * coverless card.
 */
export function drawLibraryCard(ctx, { item, theme, image }) {
  const hasCover = Boolean(image && image.naturalWidth > 0)
  const W = CARD_WIDTH
  const font = (weight, size, family) => `${weight} ${size}px ${family}`
  const measureWith = (f) => (s) => {
    ctx.font = f
    return ctx.measureText(s).width
  }

  ctx.fillStyle = theme.bg
  ctx.fillRect(0, 0, W, CARD_HEIGHT)
  ctx.strokeStyle = theme.line
  ctx.lineWidth = 2
  ctx.strokeRect(PAD / 2, PAD / 2, W - PAD, CARD_HEIGHT - PAD)

  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'center'
  const cx = W / 2
  const innerW = W - PAD * 2 - 48

  // Kicker.
  ctx.font = font(500, 28, theme.mono)
  ctx.fillStyle = theme.accentText || theme.accent
  ctx.fillText('LIBRARY CARD', cx, PAD + 52)

  let y

  if (hasCover) {
    const x = (W - COVER_W) / 2
    const top = PAD + 92
    ctx.save()
    roundRectPath(ctx, x, top, COVER_W, COVER_H, 12)
    ctx.clip()
    const { sx, sy, sw, sh } = coverCrop(
      image.naturalWidth,
      image.naturalHeight,
      COVER_W,
      COVER_H,
    )
    ctx.drawImage(image, sx, sy, sw, sh, x, top, COVER_W, COVER_H)
    ctx.restore()
    ctx.strokeStyle = theme.line
    ctx.lineWidth = 2
    roundRectPath(ctx, x, top, COVER_W, COVER_H, 12)
    ctx.stroke()
    y = top + COVER_H + 84
    const titleFont = font(500, 64, theme.serif)
    const lines = wrapText(measureWith(titleFont), item.title, innerW, 2)
    ctx.font = titleFont
    ctx.fillStyle = theme.text
    for (const line of lines) {
      ctx.fillText(line, cx, y)
      y += 72
    }
  } else {
    // Coverless: the title, large, on the accent colour.
    const panelTop = PAD + 92
    const panelH = 640
    ctx.fillStyle = theme.accent
    roundRectPath(
      ctx,
      (W - COVER_W * 1.6) / 2,
      panelTop,
      COVER_W * 1.6,
      panelH,
      12,
    )
    ctx.fill()
    const titleFont = font(500, 96, theme.serif)
    const lines = wrapText(
      measureWith(titleFont),
      item.title,
      COVER_W * 1.6 - 96,
      4,
    )
    ctx.font = titleFont
    ctx.fillStyle = theme.accentInk
    let ty = panelTop + panelH / 2 - ((lines.length - 1) * 108) / 2 + 30
    for (const line of lines) {
      ctx.fillText(line, cx, ty)
      ty += 108
    }
    y = panelTop + panelH + 84
  }

  // Meta and rating.
  const meta = metaLine(item)
  if (meta) {
    ctx.font = font(500, 32, theme.mono)
    ctx.fillStyle = theme.text2
    ctx.fillText(meta, cx, y)
    y += 56
  }
  if (item.rating) {
    ctx.font = font(500, 44, theme.serif)
    ctx.fillStyle = theme.rating || theme.accent
    ctx.fillText(`${item.rating} / 10`, cx, y)
    y += 52
  }
  const tags = tagList(item, 4)
  if (tags.length) {
    ctx.font = font(500, 28, theme.mono)
    ctx.fillStyle = theme.text2
    const [line] = wrapText(
      measureWith(ctx.font),
      tags.join('  ·  '),
      innerW,
      1,
    )
    ctx.fillText(line, cx, y)
    y += 48
  }
  if (item.take) {
    const takeFont = font(500, 30, theme.sans)
    // Only the lines whose baseline clears the footer; a cut take ends in '…'.
    const maxLines = [y, y + TAKE_STEP].filter((b) => b <= TAKE_FLOOR).length
    const lines = maxLines
      ? wrapText(measureWith(takeFont), item.take, innerW, maxLines)
      : []
    ctx.font = takeFont
    ctx.fillStyle = theme.text
    for (const line of lines) {
      ctx.fillText(line, cx, y)
      y += TAKE_STEP
    }
  }

  // Footer.
  ctx.font = font(500, 28, theme.mono)
  ctx.fillStyle = theme.text2
  const [footer] = wrapText(
    measureWith(ctx.font),
    `joey-haas.dev/shelf/${itemKey(item)}`,
    innerW,
    1,
  )
  ctx.fillText(footer, cx, FOOTER_Y)

  return hasCover ? 'cover' : 'coverless'
}

const YEAR_TOP = 3
const YEAR_SEP = '  ·  '

const font = (weight, size, family) => `${weight} ${size}px ${family}`
const hasImage = (image) => Boolean(image && image.naturalWidth > 0)

/** The game card's frame, kicker and footer, shared by the year card. */
function drawFrame(ctx, theme, footer) {
  ctx.fillStyle = theme.bg
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  ctx.strokeStyle = theme.line
  ctx.lineWidth = 2
  ctx.strokeRect(PAD / 2, PAD / 2, CARD_WIDTH - PAD, CARD_HEIGHT - PAD)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'center'
  ctx.font = font(500, 28, theme.mono)
  ctx.fillStyle = theme.accentText || theme.accent
  ctx.fillText('LIBRARY CARD', CARD_WIDTH / 2, PAD + 52)
  ctx.fillStyle = theme.text2
  ctx.fillText(footer, CARD_WIDTH / 2, CARD_HEIGHT - PAD - 24)
}

/** One cover, or the accent panel with the title in it. True when a cover drew. */
function drawTile(ctx, theme, image, title, x, y, w, h) {
  const radius = Math.max(6, Math.round(w / 40))
  if (hasImage(image)) {
    ctx.save()
    roundRectPath(ctx, x, y, w, h, radius)
    ctx.clip()
    const c = coverCrop(image.naturalWidth, image.naturalHeight, w, h)
    ctx.drawImage(image, c.sx, c.sy, c.sw, c.sh, x, y, w, h)
    ctx.restore()
    ctx.strokeStyle = theme.line
    ctx.lineWidth = 2
    roundRectPath(ctx, x, y, w, h, radius)
    ctx.stroke()
    return true
  }
  ctx.fillStyle = theme.accent
  roundRectPath(ctx, x, y, w, h, radius)
  ctx.fill()
  const pad = Math.round(w / 12)
  const words = String(title).split(/\s+/).filter(Boolean)
  const widest = (px) => {
    const measure = (s) => {
      ctx.font = font(500, px, theme.serif)
      return ctx.measureText(s).width
    }
    return Math.max(0, ...words.map(measure))
  }
  // Step the size down until the longest word fits, so no word is broken.
  let size = Math.max(22, Math.round(w / 7.2))
  while (size > 20 && widest(size) > w - pad * 2) size -= 2
  const f = font(500, size, theme.serif)
  const lineHeight = Math.round(size * 1.14)
  const lines = wrapText(
    (s) => {
      ctx.font = f
      return ctx.measureText(s).width
    },
    title,
    w - pad * 2,
    Math.max(2, Math.floor((h - pad * 2) / lineHeight)),
  )
  ctx.font = f
  ctx.textAlign = 'center'
  ctx.fillStyle = theme.accentInk
  let ty = y + h / 2 - ((lines.length - 1) * lineHeight) / 2 + size * 0.32
  for (const line of lines) {
    ctx.fillText(line, x + w / 2, ty)
    ty += lineHeight
  }
  return false
}

/** As many whole "Label ×n" tags as fit on one line. */
function yearTagLine(ctx, tags, maxWidth) {
  let line = ''
  for (const tag of tags) {
    const trial = (line ? line + YEAR_SEP : '') + `${tag.label} ×${tag.count}`
    if (ctx.measureText(trial).width > maxWidth) break
    line = trial
  }
  return line
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * A year card's data as bands, one per type with something in the year, games
 * first. A band is `{ name, summary, tiles, tags? }`; a tile is `{ title,
 * cover_url, rating? }`. A year with nothing keeps the games band.
 */
function yearBands(data) {
  const { issues = 0, books = 0, latest = [] } = data.comics ?? {}
  const bands = []
  if (data.count || !(issues || books || latest.length)) {
    const summary = [
      `${data.count ?? 0} finished`,
      data.averageRating != null && `${data.averageRating} / 10 average`,
    ].filter(Boolean)
    bands.push({
      name: 'Games',
      summary: summary.join(' · '),
      tiles: (data.topFinishes ?? []).slice(0, YEAR_TOP),
      tags: data.favouriteTags,
    })
  }
  if (issues || books || latest.length) {
    const summary = [
      issues && `${plural(issues, 'issue')} read`,
      books && `${plural(books, 'book')} read`,
    ].filter(Boolean)
    bands.push({
      name: 'Comics',
      summary: summary.join(' · '),
      // Comics have no rating on the card.
      tiles: latest
        .slice(0, YEAR_TOP)
        .map(({ title, cover_url }) => ({ title, cover_url })),
    })
  }
  return bands
}

function drawRating(ctx, theme, rating, size, x, y) {
  ctx.textAlign = 'center'
  ctx.font = font(500, size, theme.serif)
  ctx.fillStyle = theme.rating || theme.accent
  ctx.fillText(`${rating} / 10`, x, y)
}

/** A row of `tiles`, centred; returns how many covers were drawn. */
function drawTileRow(ctx, theme, tiles, images, top, w, gap, under) {
  const h = Math.round((w * 4) / 3)
  const n = tiles.length
  let x = (CARD_WIDTH - (n * w + (n - 1) * gap)) / 2
  let covers = 0
  tiles.forEach((t, i) => {
    if (drawTile(ctx, theme, images[i], t.title, x, top, w, h)) covers++
    under?.(t, i, x + w / 2, top + h)
    x += w + gap
  })
  return covers
}

/** The one-type layout: large tiles, titles under covers, ratings and tags. */
function drawOneType(ctx, theme, year, band, images) {
  const cx = CARD_WIDTH / 2
  ctx.font = font(500, 92, theme.serif)
  ctx.fillStyle = theme.text
  ctx.fillText(`${year} in review`, cx, 280)
  ctx.font = font(500, 32, theme.mono)
  ctx.fillStyle = theme.text2
  ctx.fillText(band.summary, cx, 344)

  const { tiles } = band
  const n = tiles.length
  const w = n >= 3 ? 296 : n === 2 ? 372 : 384
  const h = Math.round((w * 4) / 3)
  const gap = n >= 3 ? 24 : 36
  const top = 412
  const titleFont = font(500, 34, theme.serif)
  const measureTitle = (s) => {
    ctx.font = titleFont
    return ctx.measureText(s).width
  }
  const titleLines = tiles.map((t, i) =>
    hasImage(images[i]) ? wrapText(measureTitle, t.title, w - 8, 2) : [],
  )
  const titleRows = Math.max(0, ...titleLines.map((l) => l.length))
  const ratingY = top + h + 62 + titleRows * 42 + (titleRows ? 6 : 0)
  const covers = drawTileRow(
    ctx,
    theme,
    tiles,
    images,
    top,
    w,
    gap,
    (t, i, mid) => {
      ctx.textAlign = 'center'
      ctx.font = titleFont
      ctx.fillStyle = theme.text
      titleLines[i].forEach((line, row) =>
        ctx.fillText(line, mid, top + h + 56 + row * 42),
      )
      if (t.rating) drawRating(ctx, theme, t.rating, 36, mid, ratingY)
    },
  )
  if (band.tags?.length) {
    ctx.font = font(500, 28, theme.mono)
    ctx.fillStyle = theme.text2
    ctx.fillText(
      yearTagLine(ctx, band.tags, CARD_WIDTH - PAD * 2 - 48),
      cx,
      Math.min(ratingY + 86, 1176),
    )
  }
  return covers
}

const BAND_TOP = 280
const BAND_BOTTOM = 1220

/**
 * Draws the card of two or three bands: a rule, a label and a row of tiles
 * each. Two bands have larger tiles with ratings under them. `images` holds the
 * covers of every band's tiles in order. Returns how many covers were drawn.
 */
export function drawBandCard(ctx, { year, bands, theme, images }) {
  const cx = CARD_WIDTH / 2
  drawFrame(ctx, theme, `joey-haas.dev/shelf/year/${year}`)
  ctx.font = font(500, 80, theme.serif)
  ctx.fillStyle = theme.text
  ctx.fillText(`${year} in review`, cx, 226)

  const two = bands.length === 2
  const bandH = (BAND_BOTTOM - BAND_TOP) / bands.length
  const w = two ? 234 : 162
  const gap = two ? 32 : 28
  let offset = 0
  let covers = 0
  bands.forEach((band, i) => {
    const top = BAND_TOP + i * bandH
    ctx.strokeStyle = theme.line
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(PAD + 24, top)
    ctx.lineTo(CARD_WIDTH - PAD - 24, top)
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.font = font(500, 28, theme.mono)
    ctx.fillStyle = theme.text2
    ctx.fillText(`${band.name} · ${band.summary}`, cx, top + 50)
    covers += drawTileRow(
      ctx,
      theme,
      band.tiles,
      images.slice(offset, offset + band.tiles.length),
      top + 76,
      w,
      gap,
      (t, _, mid, bottom) => {
        if (two && t.rating) {
          drawRating(ctx, theme, t.rating, 28, mid, bottom + 34)
        }
      },
    )
    offset += band.tiles.length
  })
  return covers
}

/**
 * Draws a year's card (direction A) onto `ctx`. With one type: "<year> in
 * review", the summary, up to three tiles (top finishes with their ratings and
 * the favourite tags, or the latest comic reads) and the page address. With
 * games and comics: one band each. `images[i]` is the loaded cover of the i-th
 * tile (up to three finishes, then `comics.latest`), or null for the accent
 * panel. Returns how many covers were drawn.
 *
 * @param {object} data `{ year, count, averageRating, topFinishes,
 *   favouriteTags, comics? }`; a finish is `{ title, rating }`, a tag
 *   `{ label, count }`, comics `{ issues, books, latest: [{ title, cover_url }] }`.
 */
export function drawYearCard(ctx, { data, theme, images }) {
  const bands = yearBands(data)
  if (bands.length > 1) {
    return drawBandCard(ctx, { year: data.year, bands, theme, images })
  }
  drawFrame(ctx, theme, `joey-haas.dev/shelf/year/${data.year}`)
  return drawOneType(ctx, theme, data.year, bands[0], images)
}

/**
 * An untainted image, or null on failure. `crossOrigin` is set before `src`:
 * the other order fetches without CORS and taints the canvas.
 */
export function loadCoverImage(url, ImageCtor = globalThis.Image) {
  return new Promise((resolve) => {
    if (!url || !ImageCtor) return resolve(null)
    const image = new ImageCtor()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })
}

/** Resolves once the serif, sans and mono the card uses are loaded. */
export async function loadCardFonts(theme, fonts = globalThis.document?.fonts) {
  if (!fonts) return
  await Promise.all([
    fonts.load(`500 64px "${firstFamily(theme.serif)}"`),
    fonts.load(`500 32px "${firstFamily(theme.mono)}"`),
    fonts.load(`500 30px "${firstFamily(theme.sans)}"`),
  ])
  await fonts.ready
}

function toBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('toBlob: null'))),
        'image/png',
      )
    } catch (err) {
      reject(err)
    }
  })
}

function freshCanvas() {
  const canvas = document.createElement('canvas')
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  return canvas
}

/**
 * Draws a game's card and returns `{ blob, mode }`, `mode` being 'cover' or
 * 'coverless'. A tainted canvas (`toBlob` throws) or a failed cover retries on
 * a fresh canvas without the cover.
 */
export async function renderLibraryCard(item) {
  const theme = readTheme(document.documentElement, getComputedStyle)
  const [image] = await Promise.all([
    loadCoverImage(item.cover_url),
    loadCardFonts(theme),
  ])
  if (image) {
    try {
      const canvas = freshCanvas()
      drawLibraryCard(canvas.getContext('2d'), { item, theme, image })
      return { blob: await toBlob(canvas), mode: 'cover' }
    } catch {
      // Tainted canvas: fall through to the coverless card.
    }
  }
  const canvas = freshCanvas()
  drawLibraryCard(canvas.getContext('2d'), { item, theme, image: null })
  return { blob: await toBlob(canvas), mode: 'coverless' }
}

/**
 * Draws a year's card and returns `{ blob, mode }`; `mode` is how many covers
 * made it onto the card. At most three covers per band load. A failed or tainted
 * cover becomes its accent panel: when the canvas is tainted every cover is
 * dropped and the card is drawn again.
 */
export async function renderYearCard(data) {
  const theme = readTheme(document.documentElement, getComputedStyle)
  const tiles = yearBands(data).flatMap((band) => band.tiles)
  const [images] = await Promise.all([
    Promise.all(tiles.map((t) => loadCoverImage(t.cover_url))),
    loadCardFonts(theme),
  ])
  if (images.some(Boolean)) {
    try {
      const canvas = freshCanvas()
      const covers = drawYearCard(canvas.getContext('2d'), {
        data,
        theme,
        images,
      })
      return { blob: await toBlob(canvas), mode: covers }
    } catch {
      // Tainted canvas: fall through to the coverless card.
    }
  }
  const canvas = freshCanvas()
  drawYearCard(canvas.getContext('2d'), {
    data,
    theme,
    images: tiles.map(() => null),
  })
  return { blob: await toBlob(canvas), mode: 0 }
}
