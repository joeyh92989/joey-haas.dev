import { createContext, useContext, useMemo } from 'react'
import { useSnapshotThenLive } from '../../lib/useSnapshotThenLive.js'
import { wantGroups } from '../../lib/wantGroups.js'

/** The groups the room's Want list shows: the three bays of the box. */
const ROOM_KEYS = ['buy_now', 'preorders', 'later']

const WantContext = createContext(null)

/**
 * The room's want list data: What's next's body (`/api/public/next`, the
 * build-time snapshot first, then the live read), the way the cards page's Want
 * list reads it (`useSnapshotThenLive('next')`, `lib/wantGroups.js`). Mounted
 * only while the room is on, so the plain 3D page makes no extra read. The
 * value is read with `useRoomWant`.
 *
 * `groups` are Out now, Preorders and Later (empty ones left out, and the
 * shelf's "marked wanted" games and "not on cartridge yet" left to the cards
 * page, which the panel links to); `counts` is each bay's size for the box,
 * null until a body has arrived; `notOnCartridge` the games the panel names
 * but does not list.
 *
 * Always rendered by the page, so the tree under it keeps its place when the
 * room's flag resolves: `enabled` false makes no read and gives `useRoomWant`
 * null.
 *
 * @param {{ enabled?: boolean, children: import('react').ReactNode }} props
 */
export function RoomWantProvider({ enabled = true, children }) {
  const read = useSnapshotThenLive('next', { enabled })
  const { data, failed, retry } = read
  const value = useMemo(() => {
    if (!enabled) return null
    const groups = wantGroups(data, []).filter((group) =>
      ROOM_KEYS.includes(group.key),
    )
    const size = (key) => (Array.isArray(data?.[key]) ? data[key].length : 0)
    // The box counts what the panel lists, from the same groups.
    const inGroup = (key) =>
      groups.find((group) => group.key === key)?.rows.length ?? 0
    return {
      groups,
      total: groups.reduce((sum, group) => sum + group.rows.length, 0),
      counts: data
        ? {
            buy_now: inGroup('buy_now'),
            preorders: inGroup('preorders'),
            later: inGroup('later'),
          }
        : null,
      notOnCartridge: size('not_on_cartridge'),
      loading: !data && !failed,
      failed,
      hasData: data != null,
      retry,
    }
  }, [enabled, data, failed, retry])
  return <WantContext.Provider value={value}>{children}</WantContext.Provider>
}

/** The want list data, or null outside a `RoomWantProvider` (the room is off). */
export function useRoomWant() {
  return useContext(WantContext)
}
