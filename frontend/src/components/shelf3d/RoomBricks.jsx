import { useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { planBookcase } from './room/buildBookcase.js'
import { buildHoth } from './room/buildHoth.js'
import { buildRugBuild } from './room/buildRugBuild.js'

/**
 * The room's brick-built models: the Hoth scene on the bookcase top and the
 * build in progress on the rug. Renders nothing itself; it adds the two
 * builders' groups to the scene and disposes them on unmount or when the
 * theme or the bookcase's size changes. The bookcase's numbers (its z, top
 * height, width and easel) come from `planBookcase(items)`, the same plan
 * `RoomCases` builds from, so the scene follows the games. Built in the effect
 * so every build gets exactly one dispose, also under StrictMode's mount,
 * cleanup, mount. The canvas renders on demand, so it asks for a frame after
 * mounting. Nothing here is pickable or animates.
 *
 * @param {{ theme?: 'dark'|'light', items?: Array, plan?: object|null }} props
 */
export default function RoomBricks({
  theme = 'dark',
  items,
  plan: given = null,
}) {
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const own = useMemo(
    () => (!given && items ? planBookcase(items) : null),
    [given, items],
  )
  const plan = given ?? own
  const z = plan?.shelfZ
  const topY = plan?.shelfH
  const width = plan?.width
  const easelX = plan?.easel.x
  useEffect(() => {
    const bookcase = plan ? { z, topY, width, easelX } : undefined
    const hoth = buildHoth({ theme, bookcase })
    const rug = buildRugBuild({ theme })
    scene.add(hoth.group, rug.group)
    invalidate()
    return () => {
      scene.remove(hoth.group, rug.group)
      hoth.dispose()
      rug.dispose()
      invalidate()
    }
    // The plan's numbers are the inputs; the plan object itself is not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, invalidate, theme, z, topY, width, easelX])
  return null
}
