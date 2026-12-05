import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { buildHoth } from './room/buildHoth.js'
import { buildRugBuild } from './room/buildRugBuild.js'

/**
 * The room's brick-built models: the Hoth scene on the bookcase top and the
 * build in progress on the rug. Renders nothing itself; it adds the two
 * builders' groups to the scene and disposes them on unmount or when the
 * theme or bookcase changes (the snow colours depend on the theme). Built in
 * the effect so every build gets exactly one dispose, also under StrictMode's
 * mount, cleanup, mount. The canvas renders on demand, so it asks for a frame
 * after mounting. Nothing here is pickable or animates.
 *
 * @param {{ theme?: 'dark'|'light', bookcase?: { z: number, topY: number, width: number } }} props
 */
export default function RoomBricks({ theme = 'dark', bookcase }) {
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const { z, topY, width } = bookcase ?? {}
  useEffect(() => {
    const placement = bookcase ? { z, topY, width } : undefined
    const hoth = buildHoth({ theme, bookcase: placement })
    const rug = buildRugBuild({ theme })
    scene.add(hoth.group, rug.group)
    invalidate()
    return () => {
      scene.remove(hoth.group, rug.group)
      hoth.dispose()
      rug.dispose()
      invalidate()
    }
    // `bookcase` is read through its fields so a new object each render is harmless.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, invalidate, theme, z, topY, width])
  return null
}
