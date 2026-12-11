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

/** 4:5: fills a phone screen and is the common social portrait ratio. */
export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1350

const PAD = 72
const COVER_W = 480
const COVER_H = 640 // 3:4, the game cover ratio the item page uses.
const ELLIPSIS = '…'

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
    .map((t) => t.tag)
    .filter(Boolean)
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
    const lines = wrapText(measureWith(takeFont), item.take, innerW, 2)
    ctx.font = takeFont
    ctx.fillStyle = theme.text
    for (const line of lines) {
      ctx.fillText(line, cx, y)
      y += 42
    }
  }

  // Footer.
  ctx.font = font(500, 28, theme.mono)
  ctx.fillStyle = theme.text2
  const [footer] = wrapText(
    measureWith(ctx.font),
    `joey-haas.dev/shelf/${item.slug}`,
    innerW,
    1,
  )
  ctx.fillText(footer, cx, CARD_HEIGHT - PAD - 24)

  return hasCover ? 'cover' : 'coverless'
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
