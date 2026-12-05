import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { useThemeTokens } from '../../lib/useThemeTokens.js'
import { Button } from '../ui/button.jsx'
import RoomCamera from './RoomCamera.jsx'
import { buildShell } from './room/buildShell.js'
import { buildLighting, themeFor } from './room/lighting.js'
import { useShelfSelectionActions } from './SelectionContext.jsx'

/**
 * The cozy-room 3D shelf's canvas (`shelf3dRoom` flag): a fixed camera on a
 * bedroom at dusk (dark) or in the afternoon (light), lit by a striped sun
 * through the window blinds. Takes the same props as `Scene` so the page can
 * swap one for the other; `layout`, `items`, `numbers` and `matched` are not
 * used yet (the bookcase and cases are later stories). Must sit inside a
 * `SelectionProvider`: a click on empty space deselects. A lost WebGL context
 * replaces the canvas with a reload line. Heavy: import it only from the lazy
 * Shelf3D page. It fills its parent, which sets the canvas shape.
 *
 * @param {object} props
 * @param {object} [props.layout]
 * @param {Array<{ id: * }>} [props.items]
 * @param {Map<*, number>} [props.numbers]
 * @param {Set<*>|null} [props.matched]
 */
// eslint-disable-next-line no-unused-vars
export default function RoomScene({ layout, items, numbers, matched }) {
  const tokens = useThemeTokens()
  const { deselect } = useShelfSelectionActions()
  const [lost, setLost] = useState(false)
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
      aria-label="My games on a 3D bookshelf in a cozy room"
      style={{ width: '100%', height: '100%' }}
    >
      <Canvas
        dpr={[1, 2]}
        shadows="percentage"
        camera={{ fov: 17, near: 6, far: 140 }}
        gl={{ toneMapping: THREE.ACESFilmicToneMapping }}
        onPointerMissed={deselect}
        onCreated={({ gl }) =>
          gl.domElement.addEventListener('webglcontextlost', (e) => {
            e.preventDefault()
            setLost(true)
          })
        }
      >
        <Room theme={tokens.theme} />
        <RoomCamera />
      </Canvas>
    </div>
  )
}

/**
 * The room for one theme: the shell and the lighting rig, rebuilt when the
 * theme flips (the old ones are disposed), with the scene's environment map,
 * background and exposure set to match.
 */
function Room({ theme }) {
  const scene = useThree((s) => s.scene)
  const gl = useThree((s) => s.gl)
  const def = themeFor(theme)
  const shell = useMemo(() => buildShell(def), [def])
  const lighting = useMemo(() => buildLighting(def), [def])
  useEffect(() => () => shell.dispose(), [shell])
  useEffect(() => () => lighting.dispose(), [lighting])

  // One PMREM environment for the scene's life; its intensity follows the theme.
  useEffect(() => attachEnvironment(gl, scene), [gl, scene])
  useEffect(() => applyTheme(gl, scene, def), [gl, scene, def])

  return (
    <>
      <primitive object={shell.group} />
      <primitive object={lighting.group} />
    </>
  )
}

/** Builds the RoomEnvironment map and sets it on the scene; returns the cleanup. */
function attachEnvironment(renderer, scene) {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const env = new RoomEnvironment()
  const target = pmrem.fromScene(env, 0.04)
  scene.environment = target.texture
  pmrem.dispose()
  env.dispose()
  return () => {
    scene.environment = null
    target.dispose()
  }
}

/** Sets the theme's environment intensity, background and exposure; returns the cleanup. */
function applyTheme(renderer, scene, def) {
  scene.environmentIntensity = def.env
  scene.background = new THREE.Color(def.bg)
  renderer.toneMappingExposure = def.exposure
  return () => {
    scene.background = null
  }
}
