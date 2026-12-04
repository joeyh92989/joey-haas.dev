import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { aspectBucket } from '../../lib/useElementAspect.js'
import { EYE_RISE } from '../../lib/shelf3dLayout.js'

/**
 * Places the camera so the whole bookcase fits the canvas, looking at its
 * centre from slightly above, and points the orbit controls (when mounted
 * with `makeDefault`) at the same centre. It refits when the frame changes or
 * the canvas's aspect bucket (0.1 steps) does, not on every resize, so a
 * user's orbit survives a small resize; the canvas's own aspect is kept by
 * react-three-fiber.
 *
 * @param {object} props
 * @param {number} props.width - Frame width, world units.
 * @param {number} props.height - Frame height.
 * @param {number} props.depth - Frame depth.
 * @param {[number, number, number]} props.center - Frame centre.
 */
export default function FitCamera({ width, height, depth, center }) {
  const get = useThree((s) => s.get)
  const bucket = useThree((s) => aspectBucket(s.size.width, s.size.height, 1))
  const [cx, cy, cz] = center
  useEffect(() => {
    const { camera, controls } = get()
    const t = Math.tan((camera.fov * Math.PI) / 360)
    const d =
      Math.max(height / 2 / t, width / 2 / (t * bucket)) * 1.1 + depth / 2
    camera.position.set(cx, cy + EYE_RISE, cz + d)
    camera.lookAt(cx, cy, cz)
    camera.updateProjectionMatrix()
    if (controls?.target) {
      controls.target.set(cx, cy, cz)
      controls.update()
    }
  }, [get, bucket, width, height, depth, cx, cy, cz])
  return null
}
