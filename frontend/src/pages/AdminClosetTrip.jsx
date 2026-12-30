import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ClosetTripDays from '../components/ClosetTripDays.jsx'
import ClosetTripPacking from '../components/ClosetTripPacking.jsx'
import ClosetTripSwapSheet from '../components/ClosetTripSwapSheet.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import { btn, WEEK_SRC } from '../components/closetClasses.js'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui/tabs.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { get, plan, setChecked, setSwap } from '../lib/closetTrips.js'
import { DAY, DAY_YEAR } from '../lib/formatDate.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'

const copy = adminCopy.closetTrips
const words = copy.detail

const LIST_PATH = '/admin/closet/trips'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Whether a failed read was refused for the session (401 or 403). */
const refused = (failure) =>
  failure?.message === 'HTTP 401' || failure?.message === 'HTTP 403'

/** The trip with one garment's checked flag set everywhere it is listed. */
function withChecked(trip, garmentId, checked) {
  let changed = 0
  const packing = trip.packing.map((group) => ({
    ...group,
    items: group.items.map((piece) => {
      if (piece.id !== garmentId || piece.checked === checked) return piece
      changed += 1
      return { ...piece, checked }
    }),
  }))
  const delta = checked ? changed : -changed
  return {
    ...trip,
    packing,
    checked_count: Math.max(0, trip.checked_count + delta),
  }
}

/** Whether a garment is checked in the trip, or null when it is not listed. */
function checkedOf(trip, garmentId) {
  for (const group of trip.packing) {
    const piece = group.items.find((p) => p.id === garmentId)
    if (piece) return piece.checked
  }
  return null
}

/**
 * One trip, at /admin/closet/trips/:id: dates, Plan or Re-plan, a pinned
 * progress bar and two tabs (Packing list, Days). Every write replaces the
 * trip with the one the server sends back; a tick shows at once and rolls
 * back alone when its own request fails.
 */
export default function AdminClosetTrip() {
  const { id } = useParams()
  const [trip, setTrip] = useState(null)
  // 'loading' | 'ready' | 'failed' | 'missing'
  const [phase, setPhase] = useState(UUID.test(id) ? 'loading' : 'missing')
  const [ended, setEnded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [tab, setTab] = useState('packing')
  const [planning, setPlanning] = useState(false)
  const [message, setMessage] = useState('')
  const [target, setTarget] = useState(null)
  // Counts trip ids shown: a response commits only while the id it was made
  // for is still the one on screen. Writes are serialized, so within one
  // trip every response is newer server state than the one before it.
  const epoch = useRef(0)
  // The trip as last drawn, so a tick reads the value its click found.
  const tripRef = useRef(null)
  // Every write (tick, plan, swap) goes to the server one at a time, in the
  // order made.
  const queue = useRef(Promise.resolve())
  // Per garment: the newest tick's number, the value the server last held,
  // the value wanted and how many of its ticks are still in flight.
  const ticks = useRef(new Map())

  // A different trip starts with a clean slate: no queued ticks, no held
  // values, and every earlier response out of date.
  useEffect(() => {
    epoch.current += 1
    queue.current = Promise.resolve()
    ticks.current = new Map()
    tripRef.current = null
  }, [id])

  /** Replace the trip, keeping the ref in step. */
  const show = useCallback((next) => {
    tripRef.current = typeof next === 'function' ? next(tripRef.current) : next
    setTrip(tripRef.current)
  }, [])

  useEffect(() => {
    if (!UUID.test(id)) return undefined
    const controller = new AbortController()
    withDeadline((signal) => get(id, { signal }), {
      ms: READ_DEADLINE_MS,
      signal: controller.signal,
    })
      .then((body) => {
        if (controller.signal.aborted) return
        show(body)
        setPhase('ready')
      })
      .catch((failure) => {
        if (controller.signal.aborted) return
        if (failure?.message === 'HTTP 404' || failure?.message === 'HTTP 422')
          setPhase('missing')
        else {
          setEnded(refused(failure))
          setPhase('failed')
        }
      })
    return () => controller.abort()
  }, [id, attempt, show])

  /** A server trip with every tick still in flight drawn on top of it. */
  const overlay = useCallback((fresh) => {
    let next = fresh
    for (const [garmentId, held] of ticks.current)
      if (held.pending > 0) next = withChecked(next, garmentId, held.want)
    return next
  }, [])

  /**
   * Send a plan or a swap behind every write already queued. Its trip shows
   * with the ticks still waiting drawn on top, unless the page moved to
   * another trip meanwhile.
   */
  const enqueue = useCallback(
    (send) => {
      const gen = epoch.current
      const run = queue.current.then(async () => {
        const result = await send()
        if (result.ok && result.trip && gen === epoch.current)
          show(overlay(result.trip))
        return result
      })
      queue.current = run.then(
        () => {},
        () => {},
      )
      return run
    },
    [show, overlay],
  )

  const runPlan = useCallback(async () => {
    if (planning) return
    setPlanning(true)
    setMessage('')
    const result = await enqueue(() => plan(id))
    setPlanning(false)
    if (result.ok && result.trip) return
    if (result.status === 401 || result.status === 403) setEnded(true)
    else setMessage(result.detail ?? words.planFailed)
  }, [id, planning, enqueue])

  const swap = useCallback(
    (day, slot, garmentId) => enqueue(() => setSwap(id, day, slot, garmentId)),
    [id, enqueue],
  )

  const tick = useCallback(
    (garmentId, checked) => {
      const gen = epoch.current
      const held = ticks.current.get(garmentId) ?? {
        pending: 0,
        base: null,
        latest: 0,
        want: checked,
      }
      if (held.pending === 0)
        held.base = checkedOf(tripRef.current, garmentId) ?? !checked
      held.pending += 1
      held.latest += 1
      held.want = checked
      const seq = held.latest
      ticks.current.set(garmentId, held)
      setMessage('')
      show((current) => withChecked(current, garmentId, checked))
      queue.current = queue.current.then(async () => {
        const result = await setChecked(id, garmentId, checked)
        held.pending -= 1
        if (result.ok && result.trip) {
          held.base = checked
          if (gen === epoch.current) show(overlay(result.trip))
          return
        }
        if (result.status === 401 || result.status === 403) {
          setEnded(true)
          return
        }
        if (held.latest === seq && ticks.current.get(garmentId) === held) {
          show((current) => withChecked(current, garmentId, held.base))
          setMessage(words.tickFailed)
        }
      })
    },
    [id, show, overlay],
  )

  const title = trip?.name ?? copy.tripTitle
  if (ended) {
    return (
      <section className="grid gap-4">
        <AdminPageHeader title={title} />
        <LoadState ended />
      </section>
    )
  }
  if (phase === 'missing') {
    return (
      <section className="grid gap-4">
        <AdminPageHeader title={copy.tripTitle} />
        <EmptyState
          title={words.noSuchTrip}
          line={words.noSuchLine}
          action={{ label: words.backToTrips, to: LIST_PATH }}
        />
      </section>
    )
  }
  if (!trip) {
    return (
      <section className="grid gap-4">
        <AdminPageHeader title={title} />
        <LoadState
          loading={phase === 'loading'}
          failed={phase === 'failed'}
          message={words.loadFailed}
          onRetry={() => {
            setPhase('loading')
            setAttempt((n) => n + 1)
          }}
        />
      </section>
    )
  }

  const when = copy.range(
    DAY.format(new Date(trip.starts_on)),
    DAY_YEAR.format(new Date(trip.ends_on)),
  )
  const tabs = [
    { key: 'packing', label: words.packingTab },
    { key: 'days', label: words.daysTab },
  ]
  return (
    <section className="grid gap-4">
      <AdminPageHeader title={trip.name} description={when}>
        <Link
          to={`${LIST_PATH}/${trip.id}/edit`}
          className={btn('plain', 'sm')}
        >
          {words.edit}
        </Link>
        {trip.planned && (
          <button
            type="button"
            className={btn('plain', 'sm')}
            disabled={planning}
            onClick={runPlan}
          >
            {planning ? words.planning : words.replanAction}
          </button>
        )}
      </AdminPageHeader>
      {trip.planned && <p className={`m-0 ${WEEK_SRC}`}>{words.replanNote}</p>}
      {trip.stale && <p className="m-0 text-[0.875rem]">{words.staleNotice}</p>}
      {trip.missed?.map(({ slot, limit }) => (
        <p key={slot} className="m-0 text-[0.875rem]">
          {words.missed[slot](limit)}
        </p>
      ))}
      {message && (
        <p className="admin-error" role="alert">
          {message}
        </p>
      )}
      {!trip.planned ? (
        <EmptyState
          title={words.unplannedTitle}
          line={words.unplannedLine}
          action={{
            label: planning ? words.planning : words.planAction,
            onClick: runPlan,
            disabled: planning,
          }}
        />
      ) : (
        <>
          <div className="sticky top-0 z-10 grid gap-1 border-b border-b-border bg-background py-2">
            <p className="m-0 font-mono text-[0.875rem]">
              {copy.checked(trip.checked_count, trip.packed_count)}
            </p>
            <progress
              className="h-2 w-full accent-primary"
              aria-label={words.progressLabel}
              max={Math.max(1, trip.packed_count)}
              value={trip.checked_count}
            />
          </div>
          <Tabs className="gap-4" value={tab} onValueChange={setTab}>
            <TabsList aria-label={words.tabsLabel}>
              {tabs.map(({ key, label }) => (
                <TabsTrigger
                  key={key}
                  value={key}
                  // The site's ring, outside the tab: the primitive's is inset.
                  className="focus-visible:outline-offset-2"
                >
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
            {/* The panel keeps the page's text size, not the primitive's. */}
            <TabsContent
              value="packing"
              className="focus-ring text-[length:inherit]"
            >
              <ClosetTripPacking
                packing={trip.packing}
                dayPlans={trip.day_plans}
                onTick={tick}
              />
            </TabsContent>
            <TabsContent
              value="days"
              className="focus-ring text-[length:inherit]"
            >
              <ClosetTripDays dayPlans={trip.day_plans} onSwap={setTarget} />
            </TabsContent>
          </Tabs>
        </>
      )}
      <ClosetTripSwapSheet
        tripId={trip.id}
        target={target}
        onClose={() => setTarget(null)}
        onSwap={swap}
        onSaved={() => setTarget(null)}
        onEnded={() => {
          setTarget(null)
          setEnded(true)
        }}
      />
    </section>
  )
}
