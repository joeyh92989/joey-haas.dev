import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { useThemeTokens } from '../../lib/useThemeTokens.js'
import { Button } from '../ui/button.jsx'
import RoomBricks from './RoomBricks.jsx'
import RoomCamera from './RoomCamera.jsx'
import RoomCases from './RoomCases.jsx'
import RoomProps from './RoomProps.jsx'
import { buildShell } from './room/buildShell.js'
import { buildLighting, themeFor } from './room/lighting.js'
import { useShelfSelectionActions } from './SelectionContext.jsx'

/**
 * The cozy-room 3D shelf's canvas (`shelf3dRoom` flag): a fixed camera on a
 * bedroom at dusk (dark) or in the afternoon (light), lit by a striped sun
 * through the window blinds, with the bookcase and every game's case on it
 * (`RoomCases`), and the props (`RoomProps`: TV, CRT, N64, lamp). Takes `items` (all games in order), `numbers` and `matched`
 * from the page; the page's `layout` and `preset` props are not used. Must sit inside a
 * `SelectionProvider`: a click on empty space deselects. A lost WebGL context
 * replaces the canvas with a reload line. Heavy: import it only from the lazy
 * Shelf3D page. It fills its parent, which sets the canvas shape.
 */
export default function RoomScene({ items, numbers, matched }) {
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
        frameloop="demand"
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
        <RoomProps
          theme={tokens.theme}
          items={items}
          numbers={numbers}
          matched={matched}
        />
        <RoomBricks theme={tokens.theme} items={items} />
        <RoomCamera />
        {/* After the camera: a shown case reads the camera's final pose. */}
        <RoomCases items={items} numbers={numbers} matched={matched} />
      </Canvas>
    </div>
  )
}

/**
 * The room for one theme: the shell and the lighting rig, rebuilt when the
 * theme flips (the old ones are disposed), with the scene's environment map,
 * background and exposure set to match.
 */
export function Room({ theme }) {
  const scene = useThree((s) => s.scene)
  const gl = useThree((s) => s.gl)
  const invalidate = useThree((s) => s.invalidate)
  const def = themeFor(theme)
  // Built in the effect and disposed by its own cleanup, so every build gets
  // exactly one dispose, also under StrictMode's mount, cleanup, mount.
  useEffect(() => mountRoom(scene, def, invalidate), [scene, def, invalidate])

  // One PMREM environment for the scene's life; its intensity follows the theme.
  useEffect(
    () => attachEnvironment(gl, scene, invalidate),
    [gl, scene, invalidate],
  )
  useEffect(
    () => applyTheme(gl, scene, def, invalidate),
    [gl, scene, def, invalidate],
  )

  return null
}

/** Builds the RoomEnvironment map and sets it on the scene; returns the cleanup. */
function attachEnvironment(renderer, scene, invalidate) {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const env = new RoomEnvironment()
  const target = pmrem.fromScene(env, 0.04)
  scene.environment = target.texture
  invalidate()
  pmrem.dispose()
  env.dispose()
  return () => {
    scene.environment = null
    target.dispose()
  }
}

/** Sets the theme's environment intensity, background and exposure; returns the cleanup. */
function applyTheme(renderer, scene, def, invalidate) {
  scene.environmentIntensity = def.env
  scene.background = new THREE.Color(def.bg)
  renderer.toneMappingExposure = def.exposure
  invalidate()
  return () => {
    scene.background = null
  }
}

/** Builds the shell and rig, adds them to the scene, and returns the cleanup. */
function mountRoom(scene, def, invalidate) {
  const shell = buildShell(def)
  const lighting = buildLighting(def)
  scene.add(shell.group, lighting.group)
  invalidate()
  return () => {
    scene.remove(shell.group, lighting.group)
    shell.dispose()
    lighting.dispose()
  }
}
