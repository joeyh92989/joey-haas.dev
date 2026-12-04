const NAMES = ['bg', 'surface', 'sunken', 'line', 'text', 'accent', 'highlight']
const STATUSES = ['active', 'finished', 'backlog', 'abandoned']

/**
 * The site's colour tokens as plain strings for three.js materials.
 * `outline` is the ink for the cel-shaded outlines: `--text` on light, the
 * darker-than-`--bg` `--sunken` on dark, so the line reads against the fill.
 * `theme` is `light` or `dark` (the spine cache key) and `muted` is `--text-2`.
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
  const light = el.dataset?.theme === 'light'
  tokens.theme = light ? 'light' : 'dark'
  tokens.muted = get('text-2')
  tokens.outline = light ? tokens.text : tokens.sunken
  return tokens
}
