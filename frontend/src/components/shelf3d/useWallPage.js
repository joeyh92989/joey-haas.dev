import { useEffect, useRef } from 'react'

/**
 * Starts a cover wall page's atlas on the rig (#758): a new set of games, a
 * new atlas size, or a new rig (an art change rebuilds it, and the new one has
 * no page yet whatever the key says) calls `rig.beginWallPage` on the other
 * buffer, so the page leaving keeps its covers while it flies home. Declare it
 * before the effect that calls `rig.setWall`: effects run in order.
 *
 * @param {object|null} rig `buildCaseRig`'s result.
 * @param {{ ids: string[], slots: object[] }|null} wall `layoutWall`'s result.
 * @param {[number, number]} size The atlas size in px.
 */
export function useWallPage(rig, wall, size) {
  const buffer = useRef(0)
  const known = useRef(null)
  useEffect(() => {
    if (!rig) return
    const key = wall ? `${wall.ids.join('|')}@${size.join('x')}` : null
    const same = known.current?.rig === rig && known.current.key === key
    if (wall && !same) {
      buffer.current = buffer.current === 0 ? 1 : 0
      rig.beginWallPage(buffer.current, wall.slots, size)
    }
    known.current = { rig, key }
  }, [rig, wall, size])
}
