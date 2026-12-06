import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isMatched } from '../../lib/shelf3dMatch.js'
import { kindOf, sizeOf } from './room/buildBookcase.js'
import { layoutWall, pageOf, wallGame } from './room/coverWall.js'
import { isWallTarget } from './room/targets.js'
import { shelf3dWall } from '../../content/shelf3d.js'

/**
 * The cover wall's page state (#758), for the 3D shelf page: which games are on
 * the wall for the zoom target (All games, or a section's, minus what the
 * search and filters leave out), the layout (`layoutWall`) for the stage's
 * shape, the current page and the keyboard's highlighted cover. The page and the
 * highlight belong to a target: a new target starts on the first page with no
 * highlight. A highlighted cover on another page takes its page with it.
 *
 * @param {object} input
 * @param {Array<{ id: *, platform?: string }>} input.items The games in room order.
 * @param {Array<{ id: string, label: string, ids: Array<*> }>} input.sections
 * @param {string|null} input.target The zoom target's id, or null.
 * @param {Set<*>|null} input.matched The ids the search and filters leave in, or null for all.
 * @param {number} input.aspect The stage's width over its height.
 * @returns {{
 *   wall: ReturnType<typeof layoutWall>,
 *   name: string, page: number, setPage: (page: number) => void,
 *   focusId: *, focus: (id: *, page?: number) => void,
 *   showPageOf: (id: *) => void,
 * }}
 */
export function useCoverWall({ items, sections, target, matched, aspect }) {
  const [state, setState] = useState({ target: null, page: 0, focusId: null })
  const own = state.target === target
  // A new target starts over, and does not remember its page from last time.
  if (!own) setState({ target, page: 0, focusId: null })
  const wanted = target != null && isWallTarget(target, sections)
  const section = wanted ? sections.find((s) => s.id === target) : null
  // The games are worked out each render (a hover re-renders the page) and the
  // layout is keyed on what it reads, so it keeps its identity: the cases only
  // move when the wall does.
  let games = null
  if (wanted) {
    const ids = section ? new Set(section.ids) : null
    games = items
      .filter(
        (item) => (!ids || ids.has(item.id)) && isMatched(matched, item.id),
      )
      .map((item) => wallGame(item.id, sizeOf(kindOf(item))))
  }
  const gamesKey = games ? games.map((g) => `${g.id}:${g.w}`).join('|') : null
  const requested = own ? state.page : 0
  const wall = useMemo(
    () => (games ? layoutWall({ games, aspect, page: requested }) : null),
    // `games` is read through its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gamesKey, aspect, requested],
  )
  const page = wall?.page ?? 0
  // A filter that left fewer pages clamped the page: keep the clamped one, so
  // clearing the filter does not jump back to the page it was on before.
  if (own && wall && state.page !== wall.page) {
    setState((s) => ({ ...s, page: wall.page }))
  }
  const focusId = own ? state.focusId : null

  const setPage = useCallback(
    (next) => {
      setState((s) => ({
        target,
        page: Math.max(0, next),
        // The highlight does not follow a click on the page buttons.
        focusId: s.target === target ? s.focusId : null,
      }))
    },
    [target],
  )
  const focus = useCallback(
    (id, nextPage) =>
      setState((s) => ({
        target,
        page: nextPage ?? (s.target === target ? s.page : 0),
        focusId: id,
      })),
    [target],
  )
  /** Turns to the page a game is on (a pick from the list). */
  const latest = useRef(wall)
  useEffect(() => {
    latest.current = wall
  })
  const showPageOf = useCallback(
    (id) => {
      const now = latest.current
      if (!now || !now.ids.length) return
      const at = pageOf(now, id)
      if (now.pageIds[at]?.includes(id) && at !== now.page) setPage(at)
    },
    [setPage],
  )
  const name = section?.label ?? shelf3dWall.allLabel
  return { wall, name, page, setPage, focusId, focus, showPageOf }
}
