import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { spine } from '../../../content/spine.js'
import { ADMIN_KEYS } from '../../../lib/adminQueries.js'
import { apiFetch } from '../../../lib/api.js'
import { useItemsRead } from '../../../lib/useItemsRead.js'
import { localToday, pinPath } from '../../../lib/statusMoves.js'
import { ACTION_ERROR, LOAD_ERROR } from '../../../content/status.js'

/**
 * Play next: three named picks from the owned backlog.
 *
 * Every change to the controls asks again from scratch; Reroll and Not tonight
 * ask again without the games already shown. Admin-only, like the collection:
 * both the API and the database sleep when idle, so a first load can wake two
 * services, and the slow message says so rather than looking broken.
 */
export function usePlayNext() {
  const { items, status, slow, retry } = useItemsRead()
  const queryClient = useQueryClient()
  // The games in hand (GET /api/picker/continuing), less today's skips: the
  // Continue card(s) above the controls while a game is Playing.
  const [continuing, setContinuing] = useState([])
  const [skippedToday, setSkippedToday] = useState([])
  // The Wrap up sheet's subject and preselected outcome, or null.
  const [wrap, setWrap] = useState(null)
  const [type, setType] = useState('game')
  const [size, setSize] = useState('any')
  const [moods, setMoods] = useState([])
  const [platforms, setPlatforms] = useState([])
  const [exclude, setExclude] = useState([])
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // Bumped to ask again with the same controls, after a pin or a Never.
  const [round, setRound] = useState(0)
  // Bumped to re-read the games in hand alone. Log tonight and a wrap-up
  // change the cards, not the picks, and re-asking the picker would both
  // reshuffle the grid under the cursor and record new games as shown.
  const [cardRound, setCardRound] = useState(0)

  /**
   * Reads the shelf again through the cache, on the client captured while
   * mounted. Every write here ends in it, before the page is idle again.
   */
  function reread() {
    return queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.items })
  }

  useEffect(() => {
    if (status !== 'ready') return undefined
    let cancelled = false
    async function readList(path, key) {
      try {
        const response = await apiFetch(path)
        if (!response.ok) return []
        const body = await response.json()
        return Array.isArray(body?.[key]) ? body[key] : []
      } catch {
        return []
      }
    }
    Promise.all([
      readList('/api/picker/continuing', 'cards'),
      readList('/api/picker/skipped-today', 'item_ids'),
    ]).then(([cards, skipped]) => {
      if (cancelled) return
      setContinuing(cards)
      setSkippedToday(skipped)
    })
    return () => {
      cancelled = true
    }
  }, [status, round, cardRound])

  useEffect(() => {
    if (status !== 'ready') return undefined
    let cancelled = false
    apiFetch('/api/picker/next', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        type === 'game'
          ? { type, size, moods, platforms, exclude }
          : { type, size, moods: [], platforms: [], exclude },
      ),
    })
      .then(async (response) => {
        if (cancelled) return
        if (!response.ok) {
          setError('Couldn’t get picks. Try again shortly.')
          return
        }
        setError(null)
        setResult(await response.json())
      })
      .catch(() => {
        if (!cancelled) setError(LOAD_ERROR)
      })
    return () => {
      cancelled = true
    }
  }, [status, type, size, moods, platforms, exclude, round])

  /** A control changed: the reroll's exclusions no longer apply. */
  function change(setter) {
    return (next) => {
      setter(next)
      setExclude([])
    }
  }

  /** Adds ids to the exclusions once each; the server caps the list at 200. */
  function excludeMore(ids) {
    setExclude((current) => [...new Set([...current, ...ids])])
  }

  async function send(path, options, failure) {
    setError(null)
    setBusy(true)
    try {
      const response = await apiFetch(path, options)
      if (!response.ok) {
        setError(failure)
        return false
      }
      // Busy until the shelf has been read again.
      await reread()
      return true
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await reread()
      return false
    } finally {
      setBusy(false)
    }
  }

  function recordEvent(itemId, action) {
    return send(
      '/api/picker/events',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: itemId, action }),
      },
      'Couldn’t save that.',
    )
  }

  async function playThis(item) {
    // Only a game is pinned: the pin is Up next, and a comic or movie would
    // take it from the pinned game. Those move to Active instead.
    const ok =
      item.type === 'game'
        ? await send(
            pinPath(item.id),
            { method: 'POST' },
            'Couldn’t pin that game.',
          )
        : await send(
            `/api/items/${item.id}/status`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'active', today: localToday() }),
            },
            'Couldn’t start that.',
          )
    if (ok) setRound((current) => current + 1)
  }

  async function unpin(itemId) {
    const ok = await send(
      `/api/items/${itemId}/pin`,
      { method: 'DELETE' },
      'Couldn’t unpin that game.',
    )
    if (ok) setRound((current) => current + 1)
  }

  async function notTonight(itemId) {
    if (await recordEvent(itemId, 'skipped')) excludeMore([itemId])
  }

  async function never(itemId) {
    if (await recordEvent(itemId, 'never')) setRound((current) => current + 1)
  }

  function reroll() {
    excludeMore((result?.picks ?? []).map((pick) => pick.item.id))
  }

  /** "Not tonight" on a Continue card: a skip, so the card is back tomorrow. */
  async function skipCard(card) {
    if (await recordEvent(card.item_id, 'skipped')) {
      setSkippedToday((current) => [...current, card.item_id])
    }
  }

  /** The sheet saved: read the shelf, the cards and the picks again. */
  async function wrapDone({ ratingFailed }) {
    setWrap(null)
    if (ratingFailed) setError(spine.next.tonight.sheet.ratingFailed)
    await reread()
    // The game left the shelf's active list, so the picks are worth
    // asking for again; the card read follows with them.
    setRound((current) => current + 1)
  }

  async function logTonight(card) {
    const ok = await send(
      `/api/items/${card.item_id}/sessions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ played_on: localToday() }),
      },
      'Couldn’t log tonight.',
    )
    if (ok) setCardRound((current) => current + 1)
  }

  return {
    items,
    status,
    slow,
    retry,
    continuing,
    skippedToday,
    wrap,
    setWrap,
    type,
    setType,
    size,
    setSize,
    moods,
    setMoods,
    platforms,
    setPlatforms,
    result,
    error,
    busy,
    change,
    unpin,
    playThis,
    notTonight,
    never,
    reroll,
    skipCard,
    wrapDone,
    logTonight,
  }
}
