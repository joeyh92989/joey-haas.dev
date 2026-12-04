import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'

/** How far above the frame's centre the eye sits (world units). */
const EYE_RISE = 0.6

/**
 * Places the camera so the whole bookcase fits the canvas, looking at its
 * centre from slightly above. Refits when the frame's size or the canvas
 * changes, so a real layout from #713 is framed with no code change here.
 *
 * @param {object} props
 * @param {number} props.width - Frame width, world units.
 * @param {number} props.height - Frame height.
 * @param {number} props.depth - Frame depth.
 * @param {[number, number, number]} props.center - Frame centre.
 */
export default function FitCamera({ width, height, depth, center }) {
  const get = useThree((s) => s.get)
  const size = useThree((s) => s.size)
  const [cx, cy, cz] = center
  useEffect(() => {
    const { camera } = get()
    const aspect = size.width / Math.max(size.height, 1)
    const t = Math.tan((camera.fov * Math.PI) / 360)
    const d =
      Math.max(height / 2 / t, width / 2 / (t * aspect)) * 1.1 + depth / 2
    camera.aspect = aspect
    camera.position.set(cx, cy + EYE_RISE, cz + d)
    camera.lookAt(cx, cy, cz)
    camera.updateProjectionMatrix()
  }, [get, size, width, height, depth, cx, cy, cz])
  return null
}
