import { useEffect, useState } from 'react'
import { COVER_CACHE_MAX, createCoverCache } from '../../lib/coverCache.js'
import { disposeCoverImage, loadCoverImage } from './coverLoader.js'

/** Covers kept beyond one per game. */
export const ROOM_HEADROOM = 8

/**
 * The room's one cover cache (#979): `RoomCases` (the Playing game on the
 * easel and the spine covers), `RoomProps` (the cartridge label) and
 * `CrtScreen` (the TV) all ask it, so a cover such as the Playing game's is
 * fetched and decoded once, not once per part. Its values are decoded images,
 * which all of them paint onto 2D canvases.
 *
 * The LRU cap follows the room: the Switch 2 and N64 spine covers load for
 * every such game, and the default 24 would evict the Playing, hovered or
 * selected cover (`useCoverTexture` then shows nothing). The cap is `count`
 * (the number of games) plus a little headroom, never below the default;
 * decoded covers are small, and the room holds one per game at most.
 *
 * Cleared when the scene unmounts. `load` and `dispose` are injectable for
 * tests.
 *
 * @param {{ count?: number, load?: Function, dispose?: Function }} [opts]
 * @returns {ReturnType<typeof createCoverCache>}
 */
export function useRoomCovers({
  count = 0,
  load = loadCoverImage,
  dispose = disposeCoverImage,
} = {}) {
  const [{ covers, room }] = useState(() => {
    const room = { count }
    const covers = createCoverCache({
      load,
      dispose,
      max: () => Math.max(COVER_CACHE_MAX, room.count + ROOM_HEADROOM),
    })
    return { covers, room }
  })
  useEffect(() => {
    // The cache's cap reads this holder; it is not render output.
    // eslint-disable-next-line react-hooks/immutability
    room.count = count
  }, [room, count])
  useEffect(() => () => covers.clear(), [covers])
  return covers
}
