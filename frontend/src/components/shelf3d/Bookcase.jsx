import Outlined from './Outlined.jsx'

/**
 * World units: 1 unit = 10 cm; the bookcase is centred on x = 0, case backs
 * sit at z = -1.9 and the backplate at z = -1.95. The `layout` prop has the
 * shape of #713's `layoutShelf` output:
 * `{ rows, bounds: {width, height}, planks: [{row, position, size}] }`.
 * `layout.cases` (`[{position, size}]`) is the placeholder's stand-in for the
 * real slots; #713 replaces it.
 */
const CASE_SIZE = [0.15, 1.7, 1.35]
const PLANK = 0.1
const ROW_GAP = 1.9
const PER_ROW = 6
const SPACING = 0.3
const WIDTH = 2.4
const DEPTH = 1.5
const BACK_Z = -1.9

/** Twelve cases on two rows, in the units and shape a real layout will use. */
export function placeholderLayout() {
  const planks = [0, 1, 2].map((i) => ({
    row: i,
    position: [0, i * ROW_GAP, BACK_Z + DEPTH / 2],
    size: [WIDTH, PLANK, DEPTH],
  }))
  const cases = []
  for (let row = 0; row < 2; row += 1) {
    for (let i = 0; i < PER_ROW; i += 1) {
      cases.push({
        row,
        position: [
          (i - (PER_ROW - 1) / 2) * SPACING,
          row * ROW_GAP + PLANK / 2 + CASE_SIZE[1] / 2,
          BACK_Z + CASE_SIZE[2] / 2,
        ],
        size: CASE_SIZE,
      })
    }
  }
  return {
    rows: [cases.filter((c) => c.row === 0), cases.filter((c) => c.row === 1)],
    bounds: { width: WIDTH, height: 2 * ROW_GAP + PLANK },
    planks,
    cases,
  }
}

/**
 * The frame (planks, sides, backplate) and the cases on it.
 *
 * @param {object} props
 * @param {ReturnType<typeof placeholderLayout>} [props.layout]
 * @param {import('../../lib/shelf3dTheme.js').readTokens} props.tokens - The
 *   value of `readTokens` (see `useThemeTokens`).
 */
export default function Bookcase({ layout = placeholderLayout(), tokens }) {
  const { bounds, planks, cases = [] } = layout
  const top = planks.reduce((m, p) => Math.max(m, p.position[1]), 0)
  const sideHeight = top + PLANK
  const sideZ = BACK_Z + DEPTH / 2
  return (
    <group>
      {planks.map((p) => (
        <Outlined
          key={p.row}
          position={p.position}
          size={p.size}
          color={tokens.surface}
          outline={tokens.outline}
        />
      ))}
      {[-1, 1].map((side) => (
        <Outlined
          key={side}
          position={[side * (bounds.width / 2 + PLANK / 2), top / 2, sideZ]}
          size={[PLANK, sideHeight, DEPTH]}
          color={tokens.surface}
          outline={tokens.outline}
        />
      ))}
      <Outlined
        position={[0, top / 2, BACK_Z - 0.05]}
        size={[bounds.width + PLANK * 2, sideHeight, 0.1]}
        color={tokens.sunken}
        outline={tokens.outline}
      />
      {cases.map((c, i) => (
        <Outlined
          key={i}
          position={c.position}
          size={c.size}
          color={i % 2 ? tokens.accent : tokens.highlight}
          outline={tokens.outline}
        />
      ))}
    </group>
  )
}
