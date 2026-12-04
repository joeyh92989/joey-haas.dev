import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import {
  MAX_DISTANCE_FACTOR,
  ORBIT_LIMITS,
  PRESET_SECONDS,
  cameraDistance,
  ease,
  lerp3,
  panCorrection,
  panLimits,
} from '../../lib/shelf3dCamera.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'

/**
 * Orbit, zoom and pan within limits, and the camera presets.
 *
 * The orbit is the front hemisphere only, the zoom stops at `maxDistance`
 * (the fit distance of the whole shelf x 1.2) and the pan target is held
 * inside the bookcase's bounds (the camera moves with it). A `preset`
 * request (`{ name, n }`; a new `n` re-runs the same name) tweens the camera
 * and the controls target to `layout.cameras[name]`, or jumps there under
 * reduced motion. Touching the controls cancels a tween in progress. Damping
 * is off under reduced motion.
 *
 * @param {object} props
 * @param {ReturnType<import('../../lib/shelf3dLayout.js').layoutShelf>} props.layout
 * @param {number} props.centerZ - z of the frame centre (the plank centres).
 * @param {{ name: string, n: number } | null} [props.preset]
 */
export default function CameraControls({ layout, centerZ, preset = null }) {
  const reduced = usePrefersReducedMotion()
  const controls = useRef(null)
  const tween = useRef(null)
  const camera = useThree((s) => s.camera)
  const limits = panLimits(layout.bounds, centerZ)
  const maxDistance = cameraDistance(layout.cameras.all) * MAX_DISTANCE_FACTOR

  useEffect(() => {
    const c = controls.current
    if (!c) return undefined
    const clamp = () => {
      const fix = panCorrection(c.target.toArray(), limits)
      if (fix.some((v) => v !== 0)) {
        c.target.x += fix[0]
        c.target.y += fix[1]
        c.target.z += fix[2]
        camera.position.x += fix[0]
        camera.position.y += fix[1]
        camera.position.z += fix[2]
      }
    }
    const cancel = () => {
      tween.current = null
    }
    c.addEventListener('change', clamp)
    c.addEventListener('start', cancel)
    return () => {
      c.removeEventListener('change', clamp)
      c.removeEventListener('start', cancel)
    }
    // limits is rebuilt per render from layout.bounds / centerZ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, layout.bounds, centerZ])

  useEffect(() => {
    const c = controls.current
    const goal = preset && layout.cameras[preset.name]
    if (!c || !goal) return
    if (reduced) {
      camera.position.set(...goal.position)
      c.target.set(...goal.target)
      c.update()
      tween.current = null
      return
    }
    tween.current = {
      t: 0,
      from: { position: camera.position.toArray(), target: c.target.toArray() },
      to: goal,
    }
    // Only a new request starts a tween, not a layout or motion change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset])

  useFrame((_, dt) => {
    const w = tween.current
    const c = controls.current
    if (!w || !c) return
    w.t = Math.min(1, w.t + dt / PRESET_SECONDS)
    const k = ease(w.t)
    camera.position.set(...lerp3(w.from.position, w.to.position, k))
    c.target.set(...lerp3(w.from.target, w.to.target, k))
    if (w.t >= 1) tween.current = null
  })

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      {...ORBIT_LIMITS}
      maxDistance={maxDistance}
      enablePan
      enableDamping={!reduced}
    />
  )
}
