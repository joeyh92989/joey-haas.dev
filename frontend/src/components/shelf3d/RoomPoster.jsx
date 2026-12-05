import { shelf3dCopy } from '../../content/shelf3d.js'
import { useThemeTokens } from '../../lib/useThemeTokens.js'

/**
 * The cozy room as a still image (`public/shelf3d/room-<theme>.webp`, baked
 * from the real canvas with every game in place), for a visitor with no WebGL,
 * a canvas too slow to run, or `?poster=1`. It stands where the canvas stands,
 * so the page keeps its list and drawer beside it. Light: no three import, so
 * the page can show it without loading the 3D chunk's weight into the entry.
 */
export default function RoomPoster() {
  const { theme } = useThemeTokens()
  const light = theme === 'light'
  return (
    <figure className="relative m-0 h-full w-full overflow-hidden">
      <img
        src={`/shelf3d/room-${light ? 'light' : 'dark'}.webp`}
        alt={light ? shelf3dCopy.posterAltLight : shelf3dCopy.posterAltDark}
        width={1280}
        height={720}
        className="block h-full w-full object-cover object-[62%_50%]"
      />
      <figcaption className="absolute bottom-2 left-2 rounded bg-card/90 px-2 py-1 text-sm text-foreground">
        {shelf3dCopy.posterLine}
      </figcaption>
    </figure>
  )
}
