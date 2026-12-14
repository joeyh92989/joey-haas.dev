// @ts-check
/**
 * Pure text helpers for the 3D shelf's spine textures (#714).
 *
 * Nothing here touches a canvas: `fitTitle` takes the measuring function as an
 * argument so it tests without a 2D context (jsdom has none) and the drawing
 * code passes `ctx.measureText` in.
 */

/** Largest to smallest title sizes, in canvas pixels. */
export const TITLE_SIZES = [40, 36, 32, 28, 24, 22, 20, 18]

const ELLIPSIS = '…'

/**
 * A catalogue number zero-padded to at least `width` digits (`7` -> `007`).
 * Longer numbers are left whole; a missing number gives an empty string.
 *
 * @param {number|string|null|undefined} n
 * @param {number} [width] Minimum digits, default 3.
 * @returns {string}
 */
export function padNumber(n, width = 3) {
  if (n === null || n === undefined || n === '') return ''
  return String(n).padStart(width, '0')
}

/** `text` cut at the end, plus an ellipsis, until it fits `maxWidth`. */
function ellipsise(text, size, measure, maxWidth) {
  if (measure(text + ELLIPSIS, size) <= maxWidth) return text + ELLIPSIS
  let t = text
  while (t.length > 0 && measure(t + ELLIPSIS, size) > maxWidth) {
    t = t.slice(0, -1)
  }
  return t + ELLIPSIS
}

/**
 * `text` plus an ellipsis, dropping whole words from the end until it fits;
 * characters are trimmed only when a single word is left.
 */
function ellipsiseWords(text, size, measure, maxWidth) {
  const words = text.split(' ')
  while (
    words.length > 1 &&
    measure(words.join(' ') + ELLIPSIS, size) > maxWidth
  ) {
    words.pop()
  }
  return ellipsise(words.join(' '), size, measure, maxWidth)
}

/** Greedy wrap at spaces; `null` when a single word is wider than the line. */
function wrapAt(words, size, measure, maxWidth) {
  const lines = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (measure(next, size) <= maxWidth) {
      line = next
    } else if (line === '') {
      return null
    } else {
      lines.push(line)
      line = word
      if (measure(line, size) > maxWidth) return null
    }
  }
  if (line) lines.push(line)
  return lines
}

/**
 * Fit a title onto a spine: the largest size at which it fits on up to
 * `maxLines` lines broken only at spaces. At the smallest size a word that is
 * too long is ellipsised at its end (never broken mid-word), and a title with
 * more words than lines ends its last line with an ellipsis.
 *
 * @param {string} title
 * @param {object} options
 * @param {(text: string, size: number) => number} options.measure Width of
 *   `text` at `size`.
 * @param {number} options.maxWidth Widest a line may be.
 * @param {number} [options.maxLines] Default 2.
 * @param {number[]} [options.sizes] Largest first; default `TITLE_SIZES`.
 * @returns {{ lines: string[], size: number }} No lines for an empty title.
 */
export function fitTitle(
  title,
  { measure, maxWidth, maxLines = 2, sizes = TITLE_SIZES },
) {
  const words = String(title ?? '')
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return { lines: [], size: sizes[0] }

  for (const size of sizes) {
    const lines = wrapAt(words, size, measure, maxWidth)
    if (lines && lines.length <= maxLines) return { lines, size }
  }

  // Nothing fits whole: take the smallest size and trim.
  const size = sizes[sizes.length - 1]
  const fit = (w) =>
    measure(w, size) > maxWidth ? ellipsise(w, size, measure, maxWidth) : w
  const lines = []
  let line = ''
  let i = 0
  for (; i < words.length; i += 1) {
    const word = fit(words[i])
    const next = line ? `${line} ${word}` : word
    if (measure(next, size) <= maxWidth) {
      line = next
    } else {
      if (lines.length + 1 >= maxLines) break
      lines.push(line)
      line = word
    }
  }
  const out = line ? [...lines, line] : lines
  if (i < words.length) {
    const last = out[out.length - 1]
    out[out.length - 1] = ellipsiseWords(
      last.endsWith(ELLIPSIS) ? last.slice(0, -1) : last,
      size,
      measure,
      maxWidth,
    )
  }
  return { lines: out, size }
}
