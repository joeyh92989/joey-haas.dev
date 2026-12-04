import { Canvas } from '@react-three/fiber'
import { CAMERA_FOV } from '../../lib/shelf3dLayout.js'
import { useThemeTokens } from '../../lib/useThemeTokens.js'
import Bookcase, { frameOf } from './Bookcase.jsx'
import FitCamera from './FitCamera.jsx'

/**
 * The 3D shelf's canvas: a camera fitted to the bookcase, one key light plus
 * ambient, no shadows, the page's `--bg` behind it. `flat` turns off tone
 * mapping so token colours render true. Heavy: import it only from the lazy
 * Shelf3D page, never from an eager module. It fills its parent, which sets
 * the canvas's shape (the page measures it and lays the shelf out to fit).
 *
 * @param {object} props
 * @param {object} props.layout - The `layoutShelf` output for `items`.
 * @param {Array<{ id: * }>} props.items - The games laid out.
 * @param {Record<string, number>} [props.numbers] - Catalogue number by id.
 */
export default function Scene({ layout, items, numbers }) {
  const tokens = useThemeTokens()
  const frame = frameOf(layout)
  return (
    <div
      role="img"
      aria-label="My games on a 3D bookshelf"
      style={{ width: '100%', height: '100%' }}
    >
      <Canvas dpr={[1, 2]} shadows={false} flat camera={{ fov: CAMERA_FOV }}>
        <color attach="background" args={[tokens.bg]} />
        <ambientLight intensity={0.6} />
        <directionalLight position={[3, 6, 8]} intensity={2.5} />
        <FitCamera {...frame} />
        <Bookcase
          layout={layout}
          items={items}
          numbers={numbers}
          tokens={tokens}
        />
      </Canvas>
    </div>
  )
}
