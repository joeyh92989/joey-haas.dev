// @ts-check
/**
 * Which games the 3D shelf draws as matched, and how an unmatched one is
 * dimmed. Pure helpers, kept out of the canvas code so they test without WebGL.
 */

/**
 * @param {{id: string}[]} visible the games the search and filters leave in.
 * @param {boolean} filtered whether a search or filter is active.
 * @returns {Set<string>|null} null when nothing is filtered (every game
 *   matches), otherwise the ids of the visible games.
 */
export function matchSet(visible, filtered) {
  return filtered ? new Set(visible.map((item) => item.id)) : null
}

/** @returns {boolean} whether `id` matches; a null set matches everything. */
export function isMatched(set, id) {
  return set === null || set.has(id)
}

function parseHex(hex) {
  let digits = hex.replace(/^#/, '')
  if (digits.length === 3) {
    digits = [...digits].map((c) => c + c).join('')
  }
  const n = parseInt(digits, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * @param {string} hex `#rgb` or `#rrggbb`.
 * @returns {number[]} The sRGB channels, each 0 to 1 (not linearised).
 */
export function hexToSrgb(hex) {
  return parseHex(hex).map((c) => c / 255)
}

/**
 * Mixes `hex` toward `bgHex` linearly in sRGB: 0 is `hex`, 1 is `bgHex`.
 *
 * @param {string} hex `#rgb` or `#rrggbb`.
 * @param {string} bgHex `#rgb` or `#rrggbb`.
 * @param {number} amount 0 to 1.
 * @returns {string} `#rrggbb`.
 */
export function dimColor(hex, bgHex, amount) {
  const from = parseHex(hex)
  const to = parseHex(bgHex)
  const channels = from.map((c, i) =>
    Math.round(c + (to[i] - c) * amount)
      .toString(16)
      .padStart(2, '0'),
  )
  return `#${channels.join('')}`
}

/** An unmatched case's fill and spine mix toward `--bg` by this much. */
export const DIM_AMOUNT = 0.7

/** Its ink (outline) mixes less, so the dim case keeps a readable edge: about 40% ink. */
export const INK_DIM_AMOUNT = 0.6

/** How far an unmatched case sits back from its plank's front (scene units). */
export const RECESS_Z = 0.12
