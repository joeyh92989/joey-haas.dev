import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { useMediaQuery } from '../../lib/useMediaQuery.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { useThemeTokens } from '../../lib/useThemeTokens.js'
import { isSoftwareGL } from '../../lib/webgl.js'
import { Button } from '../ui/button.jsx'
import HitProxies from './HitProxies.jsx'
import LampToggle from './LampToggle.jsx'
import RoomBricks from './RoomBricks.jsx'
import RoomCamera from './RoomCamera.jsx'
import RoomCases from './RoomCases.jsx'
import RoomMotion from './RoomMotion.jsx'
import RoomTime from './RoomTime.jsx'
import RoomProps from './RoomProps.jsx'
import RoomStageUi from './RoomStageUi.jsx'
import { useStage } from './useStage.js'
import { buildShell } from './room/buildShell.js'
import { wantAnchor } from './room/buildWantBox.js'
import { ROOM_FOCUS } from './room/buildPostFx.js'
import { buildLighting, themeFor } from './room/lighting.js'
import QualityHud from './QualityHud.jsx'
import { useShelfSelectionActions } from './SelectionContext.jsx'
import { usePostFx } from './usePostFx.js'
import { parseQuality, useQuality } from './useQuality.js'
import { useRoomCovers } from './useRoomCovers.js'

/**
 * The cozy-room 3D shelf's canvas: a fixed camera on a
 * bedroom at dusk (dark) or in the afternoon (light), lit by a striped sun
 * through the window blinds, with the bookcase and every game's case on it
 * (`RoomCases`), and the props (`RoomProps`: TV, CRT, N64, lamp). Takes `items`
 * (all games in order), `numbers` and `matched` from the page. Must sit inside
 * a `SelectionProvider`: a click on empty space deselects. A lost WebGL context
 * replaces the canvas with a reload line. Heavy: import it only from the lazy
 * Shelf3D page. It fills its parent, which sets the canvas shape.
 *
 * Every frame goes through the effect chain (`usePostFx`); the quality tier
 * (`useQuality`) sets the pixel ratio, the blur taps, the MSAA, the bloom and
 * the shadow map, and steps down when frames run slow. `quality` is
 * `parseQuality`'s result for the page's query (`?q=`, `?hud=1`); past the
 * lowest tier `onPoster` is called and the page shows the poster instead.
 * `onLost()` is called when the WebGL context is lost (#1257), so the page can
 * drop the controls that only steer the canvas (the Light row).
 *
 * Desktop zoom (#757): `target` is the camera's target id (null: the whole
 * room; ignored on a phone), `onTarget(id)` is called by a click on a place in
 * the room (`HitProxies`: the TV, the console, the tally board; `labels` is
 * their hover text by id), and `sections` names the bookcase's sections for
 * `RoomCases`, where a click on a bookcase case in the whole room goes to that
 * case's section. Without `onTarget` the room has no clickable places and a
 * case click selects.
 *
 * Lamp switch (#854): `lampOn` is the page's lamp state (the theme's default when absent) and `onLamp()` flips
 * it. With `onLamp`, a Lamp toggle shows over the live canvas on every
 * viewport (`LampToggle`), and on a desktop a click on the lamp does the same
 * (`HitProxies`' action proxy); `lampInBar` leaves the toggle to the page (the
 * zoomed view's bar, where the corner is taken); `RoomMotion` fades the light to `lampOn`.
 *
 * CRT Daily (#855): `onDaily()` opens the Daily; with nothing playing and a
 * Daily pool, the CRT shows the Daily card and a click on it calls this (not
 * in a staged canvas's shelf view, where a tap is for the bookcase).
 *
 * Time of day (#856): `light` is a preset name (`morning`, `golden`, `dusk` or
 * `night`; `room/timeOfDay.js`) and `RoomTime` eases the sun, the ambient and
 * the window to it (snapping under reduced motion or software GL). `null`
 * (the default) writes nothing: the theme's own look.
 *
 * `dimFinished` is the toolbar's Dim finished: finished cases dim on the shelf.
 *
 * Tally board (#759): `figures` is `shelfFigures`'s result for the tally board
 * on the right wall (null draws dashes).
 *
 * Want box (T6): `wantCounts` is the games per bay (`{ buy_now, preorders,
 * later }`, null before the list arrives) the box draws. With `staged`, `onWant`
 * gives the room view a "Want list" button over the box (it opens the list,
 * with no camera move); `wantOpen` steps it aside.
 *
 * `staged` (#774) is the page's "no rail" flag (a coarse pointer or under
 * 1024 px): the stage buttons, the want button and the stage controller apply
 * whenever the rail is gone. The camera framing and the quality tiers stay on
 * `phone` (under 768 px or coarse), so a 900 px desktop keeps the landscape room.
 */
export default function RoomScene({
  items,
  plan = null,
  numbers,
  matched,
  quality = NO_QUERY,
  onPoster,
  onLost = undefined,
  target = null,
  onTarget,
  sections = NO_SECTIONS,
  labels = NO_LABELS,
  dimFinished = false,
  figures = null,
  wantCounts = null,
  onWant = undefined,
  wantOpen = false,
  staged = false,
  lampOn = undefined,
  onLamp = undefined,
  lampInBar = false,
  onDaily = undefined,
  light = null,
}) {
  const tokens = useThemeTokens()
  const { deselect } = useShelfSelectionActions()
  const [lost, setLost] = useState(false)
  const reduced = usePrefersReducedMotion()
  const phone = useMediaQuery('(pointer: coarse), (max-width: 767px)')
  // The phone's two stages (#745), and whether a finger has touched the canvas.
  const { stage, view, touch } = useStage()
  // One source for the record sheet's place: a side panel from `lg` (1024 px),
  // a bottom sheet below it, whatever the pointer.
  const sidePanel = useMediaQuery('(min-width: 1024px)')
  useEffect(() => {
    stage.setStaged(staged)
  }, [stage, staged])
  useEffect(() => {
    stage.setSidePanel(sidePanel)
  }, [stage, sidePanel])
  // The desktop zoom target (#757): the page owns it (the URL's `at`), the
  // camera reads it from the stage. Phones keep their two stages.
  useEffect(() => {
    stage.setTarget(staged ? null : target)
  }, [stage, staged, target])
  const labelRef = useRef(null)
  // Only the lamp's own proxy switches it (a later action proxy is not the lamp).
  const onLampAction = useMemo(
    () =>
      onLamp
        ? (id) => {
            if (id === 'lamp') onLamp()
          }
        : undefined,
    [onLamp],
  )
  const [software] = useState(isSoftwareGL)
  const { tier, stats, onFrame, pinned } = useQuality({
    pinned: quality.pinned,
    phone,
    software,
    onPoster,
  })
  // The show view's focus pull: written by RoomCases, read by the effect chain.
  const focus = useRef({ amount: 0, dist: ROOM_FOCUS })
  // One cover cache for the room (cases, TV, cartridge): a cover loads once (#979).
  const covers = useRoomCovers({ count: items.length })
  // Reduced motion or a CPU-drawn canvas: one still frame, no idle motion.
  const still = reduced || software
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
    <div className="relative h-full w-full touch-pan-y touch-pinch-zoom [&_canvas]:touch-pan-y [&_canvas]:touch-pinch-zoom">
      <div
        role="img"
        aria-label="My games on a 3D bookshelf in a cozy room"
        style={{ width: '100%', height: '100%' }}
      >
        <Canvas
          dpr={[1, tier.pr]}
          frameloop="demand"
          shadows="percentage"
          camera={{ fov: 17, near: 6, far: 140 }}
          gl={{ toneMapping: THREE.ACESFilmicToneMapping }}
          onPointerMissed={() => {
            // A finger's tap is handled by `useCaseTouch`.
            if (!stage.touchRef.current) deselect()
          }}
          onCreated={({ gl }) =>
            gl.domElement.addEventListener('webglcontextlost', (e) => {
              e.preventDefault()
              setLost(true)
              onLost?.()
            })
          }
        >
          <Room theme={tokens.theme} shadowSize={tier.shadow} />
          <RoomFx
            tier={tier}
            theme={tokens.theme}
            focus={focus}
            reduced={reduced}
            onFrame={onFrame}
          />
          <RoomMotion
            theme={tokens.theme}
            still={still}
            focus={focus}
            lampOn={lampOn}
          />
          <RoomTime theme={tokens.theme} light={light} still={still} />
          <RoomProps
            theme={tokens.theme}
            items={items}
            numbers={numbers}
            matched={matched}
            figures={figures}
            wantCounts={wantCounts}
            covers={covers}
            onDaily={staged && view === 'shelf' ? undefined : onDaily}
          />
          <WantTap stage={stage} active={staged && onWant != null} />
          <RoomBricks theme={tokens.theme} items={items} plan={plan} />
          <RoomCamera stage={stage} />
          <HitProxies
            active={!phone && target == null && onTarget != null}
            labels={labels}
            onTarget={onTarget}
            onAction={onLampAction}
            labelRef={labelRef}
          />
          {/* After the camera: a shown case reads the camera's final pose. */}
          <RoomCases
            items={items}
            plan={plan}
            numbers={numbers}
            matched={matched}
            focus={focus}
            stage={stage}
            dimFinished={dimFinished}
            theme={tokens.theme}
            sections={sections}
            onSection={onTarget}
            labelRef={labelRef}
            covers={covers}
          />
        </Canvas>
      </div>
      {/* The hover name of a place or a case: written as the pointer moves,
          with no React render. The rail repeats the places as text. */}
      <div
        ref={labelRef}
        aria-hidden="true"
        style={{ display: 'none' }}
        className="pointer-events-none absolute left-0 top-0 z-[5] max-w-[70%] overflow-hidden text-ellipsis whitespace-nowrap rounded-sm border border-border bg-background/90 px-2 py-0.5 font-sans [font-size:var(--fs-13)] text-foreground"
      />
      {onLamp && !lampInBar && (
        <LampToggle on={lampOn ?? tokens.theme === 'dark'} onToggle={onLamp} />
      )}
      <RoomStageUi
        stage={stage}
        view={view}
        staged={staged}
        sidePanel={sidePanel}
        touch={touch}
        items={items}
        numbers={numbers}
        matched={matched}
        onWant={staged ? onWant : undefined}
        wantOpen={wantOpen}
      />
      <QualityHud
        show={quality.hud}
        stats={stats}
        tier={tier.name}
        pinned={pinned}
      />
    </div>
  )
}

const NO_QUERY = parseQuality('')
const NO_SECTIONS = []
const NO_LABELS = {}

const TAP_POINT = new THREE.Vector3()

/**
 * Keeps the phone's "Want list" button over the want box: each frame drawn,
 * the box's top is projected to the stage's pixels and the button's element is
 * moved there (`stage.placeWantTap`), with no React render. The camera moves
 * only while a frame is drawn, so the button follows it.
 */
function WantTap({ stage, active }) {
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    if (active) invalidate()
  }, [active, invalidate])
  useFrame(({ camera, size }) => {
    if (!active) return
    const [x, y, z] = wantAnchor()
    TAP_POINT.set(x, y, z).project(camera)
    stage.placeWantTap(
      {
        x: (TAP_POINT.x * 0.5 + 0.5) * size.width,
        y: (-TAP_POINT.y * 0.5 + 0.5) * size.height,
      },
      size,
    )
  })
  return null
}

/** Runs the effect chain for the canvas: renders nothing itself. */
function RoomFx(props) {
  usePostFx(props)
  return null
}

/**
 * The room for one theme: the shell and the lighting rig, rebuilt when the
 * theme flips (the old ones are disposed), with the scene's environment map,
 * background and exposure set to match.
 */
export function Room({ theme, shadowSize = 2048 }) {
  const scene = useThree((s) => s.scene)
  const gl = useThree((s) => s.gl)
  const invalidate = useThree((s) => s.invalidate)
  const def = themeFor(theme)
  // The latest shadow map size, for a rebuild on a theme flip; a tier change
  // resizes the live map below and never rebuilds the room.
  const shadow = useRef(shadowSize)
  useLayoutEffect(() => {
    shadow.current = shadowSize
  })
  // Built in the effect and disposed by its own cleanup, so every build gets
  // exactly one dispose, also under StrictMode's mount, cleanup, mount.
  useEffect(
    () => mountRoom(scene, def, invalidate, shadow.current),
    [scene, def, invalidate],
  )
  useEffect(() => {
    resizeShadow(scene, shadowSize)
    invalidate()
  }, [scene, shadowSize, invalidate])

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
function mountRoom(scene, def, invalidate, shadowSize) {
  const shell = buildShell(def)
  const lighting = buildLighting(def, { shadowSize })
  scene.add(shell.group, lighting.group)
  invalidate()
  return () => {
    scene.remove(shell.group, lighting.group)
    shell.dispose()
    lighting.dispose()
  }
}

/** Gives the sun's shadow map a new size: the old map is freed and made again on the next frame. */
export function resizeShadow(scene, size) {
  const sun = scene.getObjectByName?.('sun')
  if (!sun?.shadow || sun.shadow.mapSize.x === size) return
  sun.shadow.mapSize.set(size, size)
  sun.shadow.map?.dispose()
  sun.shadow.map = null
}
