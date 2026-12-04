import { Canvas } from '@react-three/fiber'
import { useThemeTokens } from '../../lib/useThemeTokens.js'
import Bookcase from './Bookcase.jsx'

/**
 * The 3D shelf's canvas: a fixed camera facing the bookcase, one key light
 * plus ambient, no shadows, the page's `--bg` behind it. Heavy: import it
 * only from the lazy Shelf3D page, never from an eager module.
 *
 * @param {object} props
 * @param {object} [props.layout] - A `layoutShelf`-shaped layout; defaults to
 *   the placeholder.
 */
export default function Scene({ layout }) {
  const tokens = useThemeTokens()
  return (
    <div
      role="img"
      aria-label="Your games on a 3D bookshelf"
      style={{ width: '100%', height: 'min(75vh, 720px)' }}
    >
      <Canvas
        dpr={[1, 2]}
        shadows={false}
        camera={{ position: [0, 1.95, 9], fov: 35 }}
        onCreated={({ camera }) => camera.lookAt(0, 1.95, 0)}
      >
        <color attach="background" args={[tokens.bg]} />
        <ambientLight intensity={0.9} />
        <directionalLight position={[3, 6, 8]} intensity={2} />
        <Bookcase layout={layout} tokens={tokens} />
      </Canvas>
    </div>
  )
}
