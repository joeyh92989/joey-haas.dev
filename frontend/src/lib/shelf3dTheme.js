const NAMES = ['bg', 'surface', 'sunken', 'line', 'text', 'accent', 'highlight']
const STATUSES = ['active', 'finished', 'backlog', 'abandoned']

/**
 * The site's colour tokens as plain strings for three.js materials.
 * `outline` is the ink for the cel-shaded outlines: `--text` on light, the
 * darker-than-`--bg` `--sunken` on dark, so the line reads against the fill.
 *
 * @param {HTMLElement} el - Where the tokens resolve (the <html> element).
 * @param {(el: Element) => CSSStyleDeclaration} [style] - A stub for tests.
 */
export function readTokens(el, style = (e) => getComputedStyle(e)) {
  const cs = style(el)
  const get = (name) => cs.getPropertyValue(`--${name}`).trim()
  const tokens = Object.fromEntries(NAMES.map((n) => [n, get(n)]))
  tokens.status = Object.fromEntries(
    STATUSES.map((s) => [s, get(`status-${s}`)]),
  )
  tokens.outline = el.dataset?.theme === 'light' ? tokens.text : tokens.sunken
  return tokens
}
