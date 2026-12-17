import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../../lib/api.js'
import { localToday, pinPath, setStatus } from '../../lib/statusMoves.js'
import { copy } from './nextLib.js'

/**
 * Tonight (Tonight picks spec): the Just finished chip, the lead card, and
 * the other picks under it. Signed in, each card can be pinned ("Play
 * this") or skipped ("Not tonight"); writes are optimistic, and a pin is
 * confirmed by a live refetch through `onRefresh`. The public picks never
 * read a skip, so games skipped earlier today come from
 * `/api/picker/skipped-today` and are left out here.
 *
 * Read next and Watch next follow the game picks (recommendation engine
 * spec). Their start button moves the comic or movie to Active through the
 * status route; it leaves the lane at once and the refetch confirms it.
 */
export function useTonight({ tonight, signedIn, onRefresh, onLead }) {
  // undefined: the body's Up next; null: unpinned here; a pick: pinned here.
  const [pin, setPin] = useState(undefined)
  const [hidden, setHidden] = useState(() => new Set())
  const [skipped, setSkipped] = useState([])
  // Sessions logged here, by item id: what the card says until the live
  // body catches up (the public body is cached on a fingerprint).
  const [logged, setLogged] = useState({})
  // The Wrap up sheet's subject and preselected outcome, or null; and the
  // games wrapped up here, gone from the cards before the body catches up.
  const [wrap, setWrap] = useState(null)
  const [wrapped, setWrapped] = useState(() => new Set())
  // Comics and movies started from a lane here, gone before the refetch.
  const [started, setStarted] = useState(() => new Set())
  const [error, setError] = useState(false)
  // A write that landed but has something to say (a rating that did not
  // save), in the server's own words rather than the generic failure.
  const [note, setNote] = useState(null)
  const [announcement, setAnnouncement] = useState('')
  const writing = useRef(null)
  const focusNext = useRef(null)
  const section = useRef(null)

  useEffect(() => {
    if (!signedIn) return undefined
    let cancelled = false
    apiFetch('/api/picker/skipped-today')
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (!cancelled && Array.isArray(body?.item_ids)) {
          setHidden(new Set(body.item_ids))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [signedIn])

  // Focus follows the action (after the render it caused), never to body.
  useEffect(() => {
    const target = focusNext.current
    if (!target || !section.current) return
    focusNext.current = null
    const root = section.current
    const element =
      (target.undo &&
        root.querySelector(`[data-tonight-undo="${target.undo}"]`)) ||
      (target.title &&
        root.querySelector(`[data-tonight-title="${target.title}"]`)) ||
      root.querySelector('.tonight-lead [data-tonight-title]') ||
      root.querySelector('h2')
    element.focus()
  })

  const today = localToday()
  // The games in hand. One answered "not tonight" today stays out (hidden)
  // or stands as a toast (skipped); a pinned game that is being played is
  // a Continue card, never the Up next lead.
  const inHand = new Set(tonight.continuing.map((card) => card.item_id))
  const cards = tonight.continuing
    .filter((card) => !hidden.has(card.item_id) && !wrapped.has(card.item_id))
    .map((card) => {
      const bump = logged[card.item_id]
      if (!bump) return card
      return {
        ...card,
        sessions: Math.max(card.sessions, bump.sessions),
        last_played_on:
          card.last_played_on > today ? card.last_played_on : today,
        stale: false,
      }
    })
  const leading = cards.some((card) => !skipped.includes(card.item_id))
  const pinnedGame = pin === undefined ? tonight.up_next : pin
  const upNext =
    pinnedGame && !inHand.has(pinnedGame.item_id) ? pinnedGame : null
  const open = tonight.picks.filter(
    (pick) => pick.item_id !== upNext?.item_id && !hidden.has(pick.item_id),
  )
  const lead =
    upNext ?? open.find((pick) => !skipped.includes(pick.item_id)) ?? null
  const alts = open.filter((pick) => pick.item_id !== lead?.item_id)
  // Two columns (the lead and Read next, then Or instead) only when there
  // are others to put beside the lead.
  const split = !leading && alts.length > 0
  const leadId = lead?.item_id ?? null
  const leadTitle = lead?.title ?? null
  // Pick for me leaves Tonight's lead out; the page holds it for the band.
  useEffect(() => {
    onLead?.(leadId ? { id: leadId, title: leadTitle } : null)
  }, [leadId, leadTitle, onLead])
  const laneOpen = (picks) =>
    picks.filter(
      (pick) => !hidden.has(pick.item_id) && !started.has(pick.item_id),
    )

  /** One write at a time: a second press while one is out is ignored. */
  async function write(path, method, body) {
    const response = await apiFetch(path, {
      method,
      ...(body && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`)
  }

  /**
   * One write at a time: a second press while one is out is ignored, except
   * an Undo, which focus lands on while its skip is still being saved and so
   * waits for it instead.
   */
  async function act(optimistic, request, rollback, confirm, wait = false) {
    if (writing.current && !wait) return
    const before = writing.current
    let done
    const mine = new Promise((resolve) => (done = resolve))
    writing.current = mine
    setError(false)
    setNote(null)
    optimistic()
    try {
      await before
      await request()
      if (confirm) await confirm()
    } catch {
      rollback()
      setError(true)
    } finally {
      done()
      if (writing.current === mine) writing.current = null
    }
  }

  function play(pick) {
    const before = pin
    const wasSkipped = skipped
    act(
      () => {
        setPin(pick)
        setSkipped((ids) => ids.filter((id) => id !== pick.item_id))
        // Playing a game wrapped up here puts it back in hand, so the
        // overlay hiding its Continue card no longer holds.
        setWrapped((ids) => {
          if (!ids.has(pick.item_id)) return ids
          const next = new Set(ids)
          next.delete(pick.item_id)
          return next
        })
        focusNext.current = { title: pick.item_id }
      },
      () => write(pinPath(pick.item_id), 'POST'),
      () => {
        setPin(before)
        setSkipped(wasSkipped)
        focusNext.current = { title: pick.item_id }
      },
      async () => {
        if (await onRefresh()) setPin(undefined)
      },
    )
  }

  function unpin(pick) {
    const before = pin
    act(
      () => {
        setPin(null)
        focusNext.current = { lead: true }
      },
      () => write(`/api/items/${pick.item_id}/pin`, 'DELETE'),
      () => {
        setPin(before)
        focusNext.current = { title: pick.item_id }
      },
      async () => {
        if (await onRefresh()) setPin(undefined)
      },
    )
  }

  function skip(pick) {
    act(
      () => {
        setSkipped((ids) => [...ids, pick.item_id])
        setAnnouncement(`${pick.title} ${copy.tonight.skipped}`)
        focusNext.current = { undo: pick.item_id }
      },
      () =>
        write('/api/picker/events', 'POST', {
          item_id: pick.item_id,
          action: 'skipped',
        }),
      () => {
        setSkipped((ids) => ids.filter((id) => id !== pick.item_id))
        focusNext.current = { title: pick.item_id }
      },
    )
  }

  /** A lane's "Read this tonight" / "Watch this tonight": the item moves to
   *  Active, as the shelf's status control would move it. */
  function start(pick) {
    act(
      () => {
        setStarted((ids) => new Set([...ids, pick.item_id]))
        focusNext.current = { lead: true }
      },
      async () => {
        const response = await setStatus(pick.item_id, 'active')
        if (!response.ok) throw new Error(`status: ${response.status}`)
      },
      () => {
        setStarted((ids) => {
          const next = new Set(ids)
          next.delete(pick.item_id)
          return next
        })
        focusNext.current = { title: pick.item_id }
      },
      async () => {
        // The move is saved; only the refetch failed, as after Wrap up.
        if (!(await onRefresh())) setError(true)
      },
    )
  }

  function undo(pick) {
    act(
      () => {
        setSkipped((ids) => ids.filter((id) => id !== pick.item_id))
        setAnnouncement('')
        focusNext.current = { title: pick.item_id }
      },
      () => write(`/api/picker/events/${pick.item_id}/skipped`, 'DELETE'),
      () => {
        setSkipped((ids) => [...ids, pick.item_id])
        focusNext.current = { undo: pick.item_id }
      },
      undefined,
      true,
    )
  }

  function logTonight(card) {
    const before = logged
    act(
      () => {
        setLogged((current) => ({
          ...current,
          [card.item_id]: { sessions: card.sessions + 1 },
        }))
        setAnnouncement(copy.tonight.sessionLogged)
        focusNext.current = { title: card.item_id }
      },
      () =>
        write(`/api/items/${card.item_id}/sessions`, 'POST', {
          played_on: today,
        }),
      () => {
        setLogged(before)
        focusNext.current = { title: card.item_id }
      },
      async () => {
        await onRefresh()
      },
    )
  }

  /** The sheet saved: the card leaves, the result is announced, the body
   *  is refetched (the chip and the picks come from it). A rating that did
   *  not save is said in its own words: the game itself is marked. */
  async function wrapDone({ item, status, ratingFailed }) {
    setWrap(null)
    setWrapped((ids) => new Set([...ids, item.id]))
    setAnnouncement(copy.tonight.sheet.done(item.title, status))
    setNote(ratingFailed ? copy.tonight.sheet.ratingFailed : null)
    focusNext.current = { lead: true }
    if (!(await onRefresh())) setError(true)
  }

  const owner = signedIn ? { onPlay: play, onSkip: skip } : {}
  const laneOwner = signedIn
    ? { onPlay: start, onSkip: skip, onUndo: undo, skipped }
    : {}
  const cardOwner = signedIn
    ? {
        signedIn: true,
        onWrapUp: (card, preselect) =>
          setWrap({
            item: {
              id: card.item_id,
              title: card.title,
              cover_url: card.cover_url,
              type: card.type,
            },
            preselect,
          }),
        onLogTonight: logTonight,
        onSkip: skip,
      }
    : {}
  return {
    section,
    error,
    note,
    announcement,
    setWrap,
    wrap,
    wrapDone,
    today,
    cards,
    leading,
    skipped,
    open,
    upNext,
    lead,
    alts,
    split,
    laneOpen,
    owner,
    laneOwner,
    cardOwner,
    play,
    skip,
    unpin,
    undo,
  }
}
