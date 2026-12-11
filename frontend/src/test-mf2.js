/**
 * Test helper: the classes on or inside a microformats2 `.h-card` that the
 * parser would take for a second root. Per the mf2 parsing spec
 * (microformats.org/wiki/microformats2-parsing) a root class is `h-` +
 * optional vendor prefix + lowercase letters and hyphens, ending in a letter:
 * `h-full`, `h-auto` and `h-screen` are roots; `h-9`, `h-24` and `h-auto!` are
 * not. Tailwind has the first kind, so a stray one would capture properties.
 *
 * @param {Element} card The `.h-card` element.
 * @returns {string[]} Offending class names, empty when clean.
 */
const ROOT = /^h-([a-z0-9]+-)?[a-z]+(-[a-z]+)*$/

export function strayMf2Roots(card) {
  return [card, ...card.querySelectorAll('*')]
    .flatMap((el) => [...el.classList])
    .filter((cls) => ROOT.test(cls) && cls !== 'h-card')
}
