import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import {
  btn,
  closetCard,
  WEEK_DATE_TEXT,
  WEEK_LEDGER,
  WEEK_SRC,
} from '../components/closetClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { groupByUpcoming, list, tripStatus } from '../lib/closetTrips.js'
import { DAY, DAY_YEAR, ownerDay } from '../lib/formatDate.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'

const copy = adminCopy.closetTrips

/** A row: the whole card is the link; dates and state, then name, then progress. */
const TRIP_ROW =
  'grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-inherit no-underline max-[700px]:min-h-11 focus-ring'

/** Whether a failed read was refused for the session (401 or 403). */
const refused = (failure) =>
  failure?.message === 'HTTP 401' || failure?.message === 'HTTP 403'

/** "Dec 17 to Dec 21, 2026". */
function dates(trip) {
  return copy.range(
    DAY.format(new Date(trip.starts_on)),
    DAY_YEAR.format(new Date(trip.ends_on)),
  )
}

/** One trip: dates, name, status word and how many pieces are checked. */
function TripRow({ trip }) {
  const when = dates(trip)
  return (
    <li className={closetCard}>
      <Link to={`/admin/closet/trips/${trip.id}`} className={TRIP_ROW}>
        <span className={`m-0 ${WEEK_DATE_TEXT}`}>{when}</span>
        <span className={WEEK_SRC}>{copy.status[tripStatus(trip)]}</span>
        <span className="[overflow-wrap:anywhere]">{trip.name}</span>
        <span className={WEEK_SRC}>
          {trip.planned
            ? copy.checked(trip.checked_count, trip.packed_count)
            : copy.noList}
        </span>
      </Link>
    </li>
  )
}

/** One group of trips under its own heading; nothing when it is empty. */
function Group({ title, trips }) {
  if (trips.length === 0) return null
  return (
    <>
      <h2 className="m-0 font-display text-lg font-medium">{title}</h2>
      <ol className={WEEK_LEDGER} aria-label={title}>
        {trips.map((trip) => (
          <TripRow key={trip.id} trip={trip} />
        ))}
      </ol>
    </>
  )
}

/**
 * The saved trips, at /admin/closet/trips: upcoming (soonest first, one in
 * progress counts), then past (latest first). "Plan a trip" opens the form.
 */
export default function AdminClosetTrips() {
  const [trips, setTrips] = useState(null)
  const [failed, setFailed] = useState(false)
  const [ended, setEnded] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    withDeadline((signal) => list({ signal }), {
      ms: READ_DEADLINE_MS,
      signal: controller.signal,
    })
      .then((body) => {
        if (controller.signal.aborted) return
        setTrips(body)
        setFailed(false)
        setEnded(false)
      })
      .catch((failure) => {
        if (controller.signal.aborted) return
        setEnded(refused(failure))
        setFailed(true)
      })
    return () => controller.abort()
  }, [attempt])

  const retry = useCallback(() => {
    setFailed(false)
    setAttempt((n) => n + 1)
  }, [])

  const header = (
    <AdminPageHeader title={copy.title} description={copy.description}>
      <Link to="/admin/closet/trips/new" className={btn('primary')}>
        {copy.plan}
      </Link>
    </AdminPageHeader>
  )

  if (!trips) {
    return (
      <section>
        {header}
        <LoadState
          loading={!failed}
          failed={failed}
          ended={ended}
          message={copy.loadFailed}
          onRetry={retry}
        />
      </section>
    )
  }

  const { upcoming, past } = groupByUpcoming(trips, ownerDay())
  return (
    <section className="grid gap-4">
      {header}
      <LoadState failed={failed} stale ended={ended} onRetry={retry} />
      {trips.length === 0 ? (
        <EmptyState
          title={copy.emptyTitle}
          line={copy.emptyLine}
          action={{ label: copy.plan, to: '/admin/closet/trips/new' }}
        />
      ) : (
        <>
          <Group title={copy.upcoming} trips={upcoming} />
          <Group title={copy.past} trips={past} />
        </>
      )}
    </section>
  )
}
