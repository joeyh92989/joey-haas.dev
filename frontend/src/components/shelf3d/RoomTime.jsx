import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { FOCUS_PRIORITY, windowAt } from './room/motion.js'
import { SUN_AIM, themeFor } from './room/lighting.js'
import { PRESETS, lerpLook, lookFor, ownLook } from './room/timeOfDay.js'

/** Seconds the crossfade between two looks takes. */
const FADE = 0.6
/** The longest time one frame may advance the fade, seconds. */
const MAX_STEP = 0.05
/** After `RoomMotion` (which also writes the sun), before the effect chain (1). */
const TIME_PRIORITY = FOCUS_PRIORITY + 0.1
/** How far the sun sits from its aim point, in the room's units. */
const SUN_DISTANCE = 34

const _dir = new THREE.Vector3()

/** The first object in `scene` for which `match` holds, remembered until it leaves the scene. */
function createFinder() {
  const found = {}
  const inScene = (o, scene) => {
    for (let p = o; p; p = p.parent) if (p === scene) return true
    return false
  }
  return (scene, key, match) => {
    const cached = found[key]
    if (cached && inScene(cached, scene)) return cached
    let hit = null
    scene.traverse((o) => {
      if (!hit && match(o)) hit = o
    })
    found[key] = hit
    return hit
  }
}

/** Repaints the window's sky canvas (top to bottom) and sets its scalar. */
function paintSky(sky, top, bottom, intensity) {
  const texture = sky.material.map
  const canvas = texture?.image
  const context = canvas?.getContext?.('2d')
  if (context) {
    const gradient = context.createLinearGradient(0, 0, 0, canvas.height)
    gradient.addColorStop(0, `#${top.getHexString()}`)
    gradient.addColorStop(1, `#${bottom.getHexString()}`)
    context.fillStyle = gradient
    context.fillRect(0, 0, canvas.width, canvas.height)
    texture.needsUpdate = true
  }
  sky.material.color.setScalar(intensity)
}

/**
 * The time of day (#856), inside the Canvas, after `RoomMotion`. Each frame it
 * writes the current look (`room/timeOfDay.js`) onto the live scene objects
 * found by name: the sun's direction, colour and intensity (with the window's
 * breath), the hemisphere light, the window's fill and the TV's lights, the
 * environment's intensity, the background, the exposure, the sky's gradient and the blinds' glow. Writing every frame
 * means a theme flip's rebuilt rig and shell are covered on their first frame.
 * It only sets values: no light is added, removed or toggled and no material
 * is replaced, so nothing recompiles.
 *
 * A change of `light` eases over `FADE` seconds (one `useFrame` step at a
 * time, asking for the next frame only while it moves); the first paint, a
 * theme flip and `still` snap. The sky canvas is repainted only on a frame
 * where the look changed, or when the sky mesh is new.
 *
 * @param {object} props
 * @param {string} props.theme `'light'` or `'dark'`.
 * @param {keyof typeof PRESETS | null} props.light The preset to show; `null`
 *   is the theme's own look (once back from a preset it writes the raw values
 *   one time, then nothing).
 * @param {boolean} props.still Reduced motion or a software renderer: no easing.
 */
export default function RoomTime({ theme, light, still }) {
  const invalidate = useThree((s) => s.invalidate)
  const [find] = useState(createFinder)
  const goal = useMemo(
    () =>
      light && PRESETS[light]
        ? lookFor(themeFor(theme), PRESETS[light], theme)
        : null,
    [theme, light],
  )
  // The fade from `from` to `goal` over `progress` 0..1; `now` is the look on screen.
  const fade = useRef({
    goal: null,
    from: null,
    now: null,
    progress: 1,
    theme,
  })
  const lastSky = useRef(null)
  // True once a preset's look is on screen, so going back to null clears it.
  const applied = useRef(false)
  // The last TV intensity written here and the motion value it came from.
  const tvWrite = useRef(null)

  /** Writes `look` onto the live scene objects; `repaint` forces the sky canvas. */
  const write = (state, look, repaint) => {
    const { scene, gl } = state

    const sun = find(scene, 'sun', (o) => o.isLight && o.name === 'sun')
    if (sun) {
      const elev = (look.elev * Math.PI) / 180
      const yaw = (look.yaw * Math.PI) / 180
      _dir.set(
        Math.cos(elev) * Math.cos(yaw),
        -Math.sin(elev),
        Math.cos(elev) * Math.sin(yaw),
      )
      sun.position.copy(SUN_AIM).addScaledVector(_dir, -SUN_DISTANCE)
      sun.color.copy(look.sun)
      const t = still ? 0 : state.clock.elapsedTime
      sun.intensity = look.sunI * windowAt(t)
    }
    const hemi = find(scene, 'hemi', (o) => o.isLight && o.name === 'hemi')
    if (hemi) {
      hemi.color.copy(look.hemiSky)
      hemi.groundColor.copy(look.hemiGround)
      hemi.intensity = look.hemiI
    }
    const fill = find(scene, 'fill', (o) => o.isLight && o.name === 'fill')
    if (fill) {
      fill.color.copy(look.fill)
      fill.intensity = look.fillI
    }
    const tv = find(scene, 'tv', (o) => o.isLight && o.name === 'tv')
    if (tv) {
      // Motion has already written the flicker and the show-view dim this
      // frame: scale that by the look's TV factor instead of replacing it.
      // If nothing rewrote it since our last write, scale the same base again.
      const mine = tvWrite.current
      const base = mine && tv.intensity === mine.out ? mine.base : tv.intensity
      const own = themeFor(theme).tvI
      const out = own > 0 ? (base * look.tvI) / own : base
      tv.intensity = out
      tvWrite.current = { base, out }
    }
    scene.environmentIntensity = look.env
    if (scene.background?.isColor) scene.background.copy(look.bg)
    gl.toneMappingExposure = look.exp

    const blinds = find(scene, 'blinds', (o) => o.name === 'blinds')
    if (blinds?.material) {
      blinds.material.emissive.copy(look.blind)
      blinds.material.emissiveIntensity = look.blindI
    }
    const sky = find(scene, 'sky', (o) => o.isMesh && o.name === 'sky')
    if (sky?.material && (repaint || lastSky.current !== sky)) {
      paintSky(sky, look.sky0, look.sky1, look.skyI)
      lastSky.current = sky
    }
  }

  // A change needs one frame to start its fade (or to snap).
  useEffect(() => {
    if (goal || applied.current) invalidate()
  }, [goal, still, invalidate])

  useFrame((state, delta) => {
    if (!goal) {
      // Back to the theme's own look: write its raw values once, then idle.
      if (applied.current) {
        write(state, ownLook(themeFor(theme)), true)
        applied.current = false
        const f = fade.current
        f.goal = null
        f.now = null
        f.from = null
        f.progress = 1
      }
      return
    }
    applied.current = true
    const f = fade.current
    const changed = f.goal !== goal
    if (changed) {
      const snap = still || !f.now || f.theme !== theme
      if (snap) {
        f.now = lerpLook(goal, goal, 0, f.now)
        f.progress = 1
      } else {
        f.from = lerpLook(f.now, f.now, 0, f.from)
        f.progress = 0
      }
      f.goal = goal
      f.theme = theme
    }
    const moving = f.progress < 1
    if (moving) {
      f.progress = Math.min(1, f.progress + Math.min(delta, MAX_STEP) / FADE)
      const eased = f.progress * f.progress * (3 - 2 * f.progress)
      lerpLook(f.from, goal, eased, f.now)
      if (f.progress < 1) state.invalidate()
    }
    write(state, f.now, changed || moving)
  }, TIME_PRIORITY)
  return null
}
