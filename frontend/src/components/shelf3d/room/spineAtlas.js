import { makeCanvas } from './tracker.js'

/**
 * Packs rectangles into rows of an atlas `width` wide: tallest first (ties in
 * input order), left to right, a new row when one would overflow. Pure and
 * stable: the same sizes always give the same rects.
 *
 * @param {Array<{ width: number, height: number }>} sizes
 * @param {{ width?: number, pad?: number }} [options] `width` is the atlas
 *   width (a power of two is kind to mipmaps), `pad` the gap around each rect.
 * @returns {{ rects: Array<{ x: number, y: number, width: number, height: number }>,
 *   width: number, height: number }} `rects[i]` is for `sizes[i]`; `height`
 *   is rounded up to a power of two.
 */
export function packRects(sizes, { width = 2048, pad = 2 } = {}) {
  const order = sizes
    .map((size, index) => ({ size, index }))
    .sort((a, b) => b.size.height - a.size.height || a.index - b.index)
  const rects = new Array(sizes.length)
  let x = pad
  let y = pad
  let rowHeight = 0
  for (const { size, index } of order) {
    if (x + size.width + pad > width) {
      x = pad
      y += rowHeight + pad
      rowHeight = 0
    }
    rects[index] = { x, y, width: size.width, height: size.height }
    x += size.width + pad
    rowHeight = Math.max(rowHeight, size.height)
  }
  const used = y + rowHeight + pad
  return { rects, width, height: 2 ** Math.ceil(Math.log2(Math.max(2, used))) }
}

/**
 * The per-instance UV rectangles for a packed atlas: `[u, v, du, dv]` for each
 * rect (v is flipped, since canvas y runs down and texture v runs up), in a
 * flat array for an `InstancedBufferAttribute` of item size 4.
 *
 * @param {ReturnType<typeof packRects>} packed
 * @returns {Float32Array}
 */
export function atlasUvs({ rects, width, height }) {
  const uvs = new Float32Array(rects.length * 4)
  rects.forEach((r, i) => {
    uvs.set(
      [
        r.x / width,
        1 - (r.y + r.height) / height,
        r.width / width,
        r.height / height,
      ],
      i * 4,
    )
  })
  return uvs
}

/**
 * Draws tiles onto one atlas canvas.
 *
 * @param {Array<{ width: number, height: number,
 *   draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void }>} tiles
 *   `width` and `height` are the pixel size on the atlas; `draw` paints into
 *   a context already clipped and translated to the tile, in that pixel space.
 * @param {{ width?: number, pad?: number,
 *   into?: { canvas: HTMLCanvasElement, context: CanvasRenderingContext2D|null } }} [options]
 *   `into` draws on a canvas the caller keeps (cleared, resized to the
 *   packing) instead of making a new one, so a page redraw leaks nothing.
 * @returns {{ canvas: HTMLCanvasElement, uvs: Float32Array,
 *   packed: ReturnType<typeof packRects> }} Where there is no 2D context
 *   (jsdom) the canvas stays blank but the packing and UVs are still real.
 */
export function buildAtlas(tiles, options = {}) {
  const packed = packRects(tiles, options)
  const { canvas, context } = options.into
    ? reuse(options.into, packed)
    : makeCanvas(packed.width, packed.height)
  if (context) {
    tiles.forEach((tile, i) => {
      const r = packed.rects[i]
      context.save()
      context.beginPath()
      context.rect(r.x, r.y, r.width, r.height)
      context.clip()
      context.translate(r.x, r.y)
      tile.draw(context, r.width, r.height)
      context.restore()
    })
  }
  return { canvas, uvs: atlasUvs(packed), packed }
}

/** Clears (or resizes, which clears) a kept canvas to the packing's size. */
function reuse(into, packed) {
  const { canvas, context } = into
  if (canvas.width !== packed.width || canvas.height !== packed.height) {
    canvas.width = packed.width
    canvas.height = packed.height
  } else context?.clearRect(0, 0, canvas.width, canvas.height)
  return into
}
