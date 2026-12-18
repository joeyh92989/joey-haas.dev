/**
 * The cutout's pure helpers (#852). No imports: the class modules reach them,
 * and Playwright loads those in plain node, where `lib/closet.js` (which reads
 * `import.meta.env` through `api.js`) cannot load. `lib/closet.js` re-exports them.
 */

/** A garment is dark when its main colour's luma (0.299R + 0.587G + 0.114B
 * over 255, gamma-encoded as Pillow's `L`) is under this: black 0.11, navy
 * 0.18, brown 0.40, grey 0.50. A dark cutout gets a light chip in the dark
 * theme (#852). */
export const DARK_LUMA = 0.25

/** True when the piece's image URL asks for the cutout rendition. The server
 * decides once (`variant=cutout` only when the cutout is ready), so no field
 * is needed on every payload. */
export function isCutout(piece) {
  const image = piece?.image
  if (!image) return false
  const query = image.split('?')[1]
  return (
    Boolean(query) && new URLSearchParams(query).get('variant') === 'cutout'
  )
}

/** Whether the piece's cutout is dark: its measured `cutout_luma` (0..1)
 * when the server sent a number, else the luma of its `primary_hex` (`#rgb` or
 * `#rrggbb`). Under `DARK_LUMA` is dark. A missing or unreadable colour is not
 * dark. */
export function isDarkGarment(piece) {
  const measured = piece?.cutout_luma
  if (typeof measured === 'number' && Number.isFinite(measured))
    return measured < DARK_LUMA
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(piece?.primary_hex ?? '')
  if (!m) return false
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < DARK_LUMA
}

/** The stored photo's URL path: `variant=cutout` taken off, whatever else the
 * query holds. */
export function originalImage(image) {
  if (!image) return image
  const [path, query] = image.split('?')
  if (!query) return image
  const params = new URLSearchParams(query)
  params.delete('variant')
  const rest = params.toString()
  return rest ? `${path}?${rest}` : path
}

/** The stored cutout's preview URL for an off or rejected garment: the image
 * path with `variant=preview`, the `v=` cache key kept. */
export function previewImage(image) {
  if (!image) return image
  const [path, query] = image.split('?')
  const params = new URLSearchParams(query ?? '')
  params.set('variant', 'preview')
  return `${path}?${params.toString()}`
}
