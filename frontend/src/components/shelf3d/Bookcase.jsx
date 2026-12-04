import Cases from './Cases.jsx'
import Outlined from './Outlined.jsx'

/**
 * World units: 1 unit = 10 cm; the bookcase is centred on x = 0, case backs
 * sit at z = -1.9 and the backplate at z = -1.95. `layout` is the output of
 * `layoutShelf` (lib/shelf3dLayout.js).
 */
/** Side board thickness. */
const SIDE = 0.1
/** Ceiling board thickness (matches the layout's planks). */
const CEILING = 0.08
/** Backplate thickness; its front face sits 0.04 behind the case backs. */
const BACKPLATE = 0.02
/**
 * Token for the planks, ceiling and sides. Dark used `--sunken`, the same as
 * the ink, so the frame read as one mass and outlines showed only on the
 * backplate (#714).
 */
const FRAME = { light: 'sunken', dark: 'surface' }
/** z of the backplate's centre. */
const BACKPLATE_Z = -1.95

/**
 * The box the camera frames: the whole case, floor to ceiling, sides included.
 *
 * @param {ReturnType<import('../../lib/shelf3dLayout.js').layoutShelf>} layout
 * @returns {{width: number, height: number, depth: number, center: [number, number, number]}}
 */
export function frameOf(layout) {
  const { bounds, planks } = layout
  const depth = Math.max(...planks.map((p) => p.size[2]))
  return {
    width: bounds.width + SIDE * 2,
    height: bounds.height,
    depth,
    center: [0, bounds.height / 2, planks[0].position[2]],
  }
}

/**
 * The frame (planks, ceiling, sides, backplate) and the cases on it.
 *
 * @param {object} props
 * @param {ReturnType<import('../../lib/shelf3dLayout.js').layoutShelf>} props.layout
 * @param {Array<{ id: * }>} props.items - The games laid out.
 * @param {Map<*, number>} [props.numbers] - Catalogue number by id.
 * @param {Set<*>|null} [props.matched] - Ids of the games the search leaves
 *   lit (`matchSet`); null lights every case.
 * @param {import('../../lib/shelf3dTheme.js').readTokens} props.tokens - The
 *   value of `readTokens` (see `useThemeTokens`).
 */
export default function Bookcase({
  layout,
  items,
  numbers,
  tokens,
  matched = null,
}) {
  const { bounds, planks, slots } = layout
  const { depth, center } = frameOf(layout)
  const ceilingY = bounds.height - CEILING / 2
  const frame = FRAME[tokens.theme] ?? FRAME.light
  const frameColor = tokens[frame]
  return (
    <group>
      {planks.map((p) => (
        <Outlined
          key={p.row}
          position={p.position}
          size={p.size}
          color={frameColor}
          outline={tokens.outline}
        />
      ))}
      <Outlined
        position={[0, ceilingY, center[2]]}
        size={[bounds.width, CEILING, depth]}
        color={frameColor}
        outline={tokens.outline}
      />
      {[-1, 1].map((side) => (
        <Outlined
          key={side}
          position={[
            side * (bounds.width / 2 + SIDE / 2),
            bounds.height / 2,
            center[2],
          ]}
          size={[SIDE, bounds.height, depth]}
          color={frameColor}
          outline={tokens.outline}
        />
      ))}
      <Outlined
        position={[0, bounds.height / 2, BACKPLATE_Z]}
        size={[bounds.width + SIDE * 2, bounds.height, BACKPLATE]}
        color={tokens.surface}
        outline={tokens.outline}
      />
      <Cases
        slots={slots}
        items={items}
        numbers={numbers}
        tokens={tokens}
        matched={matched}
      />
    </group>
  )
}
