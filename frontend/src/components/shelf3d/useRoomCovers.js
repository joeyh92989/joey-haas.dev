import { useEffect, useState } from 'react'
import { createCoverCache } from '../../lib/coverCache.js'
import { disposeCoverImage, loadCoverImage } from './coverLoader.js'

/**
 * The room's one cover cache (#979): `RoomCases` (the Playing game on the
 * easel and the spine covers), `RoomProps` (the cartridge label) and
 * `CrtScreen` (the TV) all ask it, so a cover such as the Playing game's is
 * fetched and decoded once, not once per part. Its values are decoded images,
 * which all of them paint onto 2D canvases.
 *
 * Cleared when the scene unmounts. `load` and `dispose` are injectable for
 * tests.
 *
 * @param {{ load?: Function, dispose?: Function }} [opts]
 * @returns {ReturnType<typeof createCoverCache>}
 */
export function useRoomCovers({
  load = loadCoverImage,
  dispose = disposeCoverImage,
} = {}) {
  const [covers] = useState(() => createCoverCache({ load, dispose }))
  useEffect(() => () => covers.clear(), [covers])
  return covers
}
