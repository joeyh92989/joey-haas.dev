import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ClosetTripDays from '../components/ClosetTripDays.jsx'
import ClosetTripPacking from '../components/ClosetTripPacking.jsx'
import ClosetTripSwapSheet from '../components/ClosetTripSwapSheet.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import { btn, WEEK_SRC } from '../components/closetClasses.js'
import { chipBtn } from '../components/ui/button-looks.js'
import { adminCopy } from '../content/adminCopy.js'
import { get, plan, setChecked } from '../lib/closetTrips.js'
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
  // The newest tick's number: only its response may replace the trip.
  const tickSeq = useRef(0)

  useEffect(() => {
    if (!UUID.test(id)) return undefined
    const controller = new AbortController()
    withDeadline((signal) => get(id, { signal }), {
      ms: READ_DEADLINE_MS,
      signal: controller.signal,
    })
      .then((body) => {
        if (controller.signal.aborted) return
        setTrip(body)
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
  }, [id, attempt])

  const runPlan = useCallback(async () => {
    setPlanning(true)
    setMessage('')
    const result = await plan(id)
    setPlanning(false)
    if (result.ok && result.trip) setTrip(result.trip)
    else if (result.status === 401 || result.status === 403) setEnded(true)
    else setMessage(result.detail ?? words.planFailed)
  }, [id])

  const tick = useCallback(
    async (garmentId, checked) => {
      tickSeq.current += 1
      const seq = tickSeq.current
      const before = checkedOf(trip, garmentId)
      setMessage('')
      setTrip((current) => withChecked(current, garmentId, checked))
      const result = await setChecked(id, garmentId, checked)
      if (result.ok && result.trip) {
        if (seq === tickSeq.current) setTrip(result.trip)
        return
      }
      if (result.status === 401 || result.status === 403) {
        setEnded(true)
        return
      }
      setTrip((current) => withChecked(current, garmentId, before ?? !checked))
      setMessage(words.tickFailed)
    },
    [id, trip],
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
      {message && (
        <p className="admin-error" role="alert">
          {message}
        </p>
      )}
      {!trip.planned ? (
        <EmptyState
          title={words.unplannedTitle}
          line={words.unplannedLine}
          action={{ label: words.planAction, onClick: runPlan }}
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
          <div
            className="flex flex-wrap gap-2"
            role="tablist"
            aria-label={words.tabsLabel}
          >
            {tabs.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                role="tab"
                className={`${chipBtn} aria-selected:border-foreground aria-selected:bg-card aria-selected:font-medium aria-selected:text-foreground`}
                aria-selected={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {tab === 'packing' ? (
              <ClosetTripPacking packing={trip.packing} onTick={tick} />
            ) : (
              <ClosetTripDays dayPlans={trip.day_plans} onSwap={setTarget} />
            )}
          </div>
        </>
      )}
      <ClosetTripSwapSheet
        tripId={trip.id}
        target={target}
        onClose={() => setTarget(null)}
        onSaved={(next) => {
          setTrip(next)
          setTarget(null)
        }}
        onEnded={() => {
          setTarget(null)
          setEnded(true)
        }}
      />
    </section>
  )
}
