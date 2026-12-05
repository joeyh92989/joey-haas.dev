import { Canvas } from '@react-three/fiber'
import { useState } from 'react'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { CAMERA_FOV } from '../../lib/shelf3dLayout.js'
import { useThemeTokens } from '../../lib/useThemeTokens.js'
import { Button } from '../ui/button.jsx'
import Bookcase, { frameOf } from './Bookcase.jsx'
import CameraControls from './CameraControls.jsx'
import FitCamera from './FitCamera.jsx'
import { useShelfSelectionActions } from './SelectionContext.jsx'

/**
 * The 3D shelf's canvas: a camera fitted to the bookcase with orbit controls,
 * one key light plus ambient, no shadows, the page's `--bg` behind it. `flat`
 * turns off tone mapping so token colours render true. Must sit inside a
 * `SelectionProvider`: a click on empty space deselects. A lost WebGL context
 * replaces the canvas with a reload line. Heavy: import it only from the lazy
 * Shelf3D page, never from an eager module. It fills its parent, which sets
 * the canvas's shape (the page measures it and lays the shelf out to fit).
 *
 * @param {object} props
 * @param {object} props.layout - The `layoutShelf` output for `items`.
 * @param {Array<{ id: * }>} props.items - The games laid out.
 * @param {Map<*, number>} [props.numbers] - Catalogue number by id.
 * @param {Set<*>|null} [props.matched] - Ids of the games the search leaves
 *   lit (`matchSet`); null lights every case.
 * @param {{ name: string, n: number } | null} [props.preset] - A camera
 *   preset request from the page's buttons.
 */
export default function Scene({
  layout,
  items,
  numbers,
  matched = null,
  preset = null,
}) {
  const tokens = useThemeTokens()
  const { deselect } = useShelfSelectionActions()
  const [lost, setLost] = useState(false)
  const frame = frameOf(layout)
  if (lost) {
    return (
      <div
        role="alert"
        className="grid h-full place-content-center gap-2 text-center"
      >
        <p>{shelf3dCopy.lostLine}</p>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="mx-auto"
          onClick={() => window.location.reload()}
        >
          {shelf3dCopy.lostAction}
        </Button>
      </div>
    )
  }
  return (
    <div
      role="img"
      aria-label="My games on a 3D bookshelf"
      style={{ width: '100%', height: '100%' }}
    >
      <Canvas
        dpr={[1, 2]}
        shadows={false}
        flat
        camera={{ fov: CAMERA_FOV }}
        onPointerMissed={deselect}
        onCreated={({ gl }) =>
          gl.domElement.addEventListener('webglcontextlost', (e) => {
            e.preventDefault()
            setLost(true)
          })
        }
      >
        <color attach="background" args={[tokens.bg]} />
        <ambientLight intensity={0.6} />
        <directionalLight position={[3, 6, 8]} intensity={2.5} />
        <CameraControls
          layout={layout}
          centerZ={frame.center[2]}
          preset={preset}
        />
        <FitCamera {...frame} />
        <Bookcase
          layout={layout}
          items={items}
          numbers={numbers}
          tokens={tokens}
          matched={matched}
        />
      </Canvas>
    </div>
  )
}
