import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import {
  AREA_CARDS,
  AREA_META,
  HOME_LINK_BUTTON,
  HOME_PLAIN,
  HOME_PRIMARY,
} from '../components/adminHomeClasses.js'
import AreaCard, { AreaLead } from '../components/AreaCard.jsx'
import CoverImage from '../components/CoverImage.jsx'
import LoadState from '../components/LoadState.jsx'
import { NightlyStatus } from '../components/JobsList.jsx'
import { StatusText } from '../components/JobStatusRow.jsx'
import OutfitSwatches from '../components/OutfitSwatches.jsx'
import SwapSheet from '../components/SwapSheet.jsx'
import WrapUpSheet from '../components/WrapUpSheet.jsx'
import { jobsSummary, useNightly } from '../lib/adminJobs.js'
import { ADMIN_KEYS, readQuery } from '../lib/adminQueries.js'
import { refreshGarments } from '../lib/closetLaundry.js'
import { counted } from '../lib/analytics.js'
import { SESSION_ENDED } from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshItems } from '../lib/refreshItems.js'
import {
  OCCASION_LABELS,
  sameOutfit,
  swapTile,
  woreGarments,
} from '../lib/closet.js'
import { dashboardCounts } from '../lib/dashboard.js'
import { ownerYear } from '../lib/formatDate.js'
import { localToday } from '../lib/statusMoves.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'
import { adminCopy } from '../content/adminCopy.js'

/** What a card says in place of a figure or lead it could not read. */
const COULDNT_READ = 'Couldn’t read'

/** The cards in page order, as the top line names them. */
const AREAS = ['Closet', 'Shelf', 'Site & jobs']

/**
 * `{body}` (null when it cannot be read or does not answer within the
 * deadline) or `{ended: true}` when the session is gone. Never rejects: a card shows what it has rather than failing the
 * page.
 */
async function readJson(path, signal) {
  try {
    return await withDeadline(
      async (inner) => {
        const response = await apiFetch(path, { signal: inner })
        if (response.status === 401 || response.status === 403)
          return { ended: true }
        if (!response.ok) return { body: null }
        return { body: await response.json() }
      },
      { ms: READ_DEADLINE_MS, signal },
    )
  } catch {
    return { body: null }
  }
}

/**
 * Reads `path` once per `round`. Returns `[body, ended, failed]`: `body` is
 * the last good body (undefined until one lands), kept across rounds, so a
 * card never drops the controls it was just used through, even when a later
 * round fails. `failed` is that this round's own answer was no good (it
 * stays false while the round is read again, so a retry clears the top
 * line); `ended` is a 401/403, which no retry can fix.
 */
function useRead(path, round = 0) {
  const [state, setState] = useState({
    round,
    body: undefined,
    ended: false,
    failed: false,
  })
  useEffect(() => {
    const controller = new AbortController()
    readJson(path, controller.signal).then((answer) => {
      if (controller.signal.aborted) return
      setState((previous) => ({
        round,
        body: answer.body ?? previous.body,
        ended: !!answer.ended,
        failed: answer.body == null,
      }))
    })
    return () => controller.abort()
  }, [path, round])
  if (state.round !== round) return [state.body, false, false]
  return [state.body, state.ended, state.failed]
}

/**
 * Tells Home how the card named `area` is reading: fine (false), failed
 * (true) or refused for its session (`'ended'`).
 */
function useReportFailure(area, failed, ended, onFailure) {
  const state = ended ? 'ended' : failed
  useEffect(() => {
    onFailure(area, state)
  }, [area, state, onFailure])
}

const figure = (value, failed = false) =>
  value === null || value === undefined ? (failed ? COULDNT_READ : '—') : value

/** The game in hand's line of detail: platform, sessions and hours. */
function continuingMeta(card) {
  const parts = [card.platform]
  if (card.sessions) parts.push(counted(card.sessions, 'session'))
  if (card.journal_hours) parts.push(`${Math.round(card.journal_hours)}h`)
  return parts.filter(Boolean).join(' · ')
}

/** Pieces named in the lead's title; the rest are counted, not listed. */
const TITLE_PIECES = 3

/** The lead outfit's title: its first pieces by name, then how many more. */
function outfitTitle(garments) {
  const names = garments.map((g) => g.name)
  if (names.length <= TITLE_PIECES) return names.join(' · ')
  return [
    ...names.slice(0, TITLE_PIECES),
    `+${names.length - TITLE_PIECES} more`,
  ].join(' · ')
}

/** The lead outfit's line of detail: the occasion, the bike, the weather. */
function outfitMeta(plan) {
  const parts = [OCCASION_LABELS[plan.occasion] ?? plan.occasion]
  if (plan.bike) parts.push('bike')
  if (plan.weather) parts.push(`${plan.weather.low}° → ${plan.weather.high}°`)
  return parts.join(' · ')
}

/**
 * Closet: the day's stored lead outfit as swatches, with Wore this and
 * Swap. Only a stored plan is read (`stored_only`), so Home never spends a
 * model call; the card hides until the nightly job (or Today) has planned.
 * Its figures are Home's own closet counts: what Review has flagged, and what is still
 * untagged.
 */
function ClosetCard({ review, untagged, round, onFailure }) {
  const queryClient = useQueryClient()
  const [today, todayEnded, todayFailed] = useRead(
    '/api/closet/today?stored_only=true',
    round,
  )
  const [outfit, setOutfit] = useState(null)
  const [swapped, setSwapped] = useState(false)
  const [swapOpen, setSwapOpen] = useState(false)
  const [worn, setWorn] = useState(null)
  // Change was pressed on a worn outfit: the actions again.
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const plan = today?.plan ?? null
  const lead = outfit ?? plan?.lead ?? null
  const failed = todayFailed
  useReportFailure('Closet', failed, todayEnded, onFailure)
  if (today !== undefined && !failed && !lead) return null

  async function wore() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await apiFetch('/api/closet/wore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          occasion: plan.occasion,
          bike: plan.bike,
          source: swapped ? 'swapped' : 'planned',
          garments: woreGarments(lead),
        }),
      })
      if (response.status === 401 || response.status === 403) {
        setError(SESSION_ENDED)
        return
      }
      if (!response.ok) {
        setError(
          await errorMessage(response, {
            conflictFallback: 'Couldn’t record it.',
          }),
        )
        return
      }
      setWorn((await response.json()).worn ?? null)
      setChanging(false)
      await refreshGarments(queryClient)
    } catch {
      setError('Couldn’t record it.')
    } finally {
      setBusy(false)
    }
  }

  // Worn ✓ only for the outfit on the card; a record of another one says so.
  const record = worn ?? today?.worn
  let done = null
  if (record && !changing && lead)
    done = sameOutfit(record, lead) ? 'Worn ✓' : 'Worn today: another outfit'
  return (
    <>
      <AreaCard
        title={adminCopy.dashboard.closet}
        to="/admin/closet/today"
        linkLabel="Today"
        lead={
          lead ? (
            <AreaLead
              cover={<OutfitSwatches garments={lead.garments} />}
              title={outfitTitle(lead.garments)}
              meta={outfitMeta(plan)}
            />
          ) : (
            <p className="muted" role="status">
              {failed ? COULDNT_READ : 'Loading…'}
            </p>
          )
        }
        figures={[
          // Both come from the closet counts query, shared with the layout's badge.
          { label: 'To review', value: figure(review) },
          { label: 'Untagged', value: figure(untagged) },
        ]}
        actions={
          lead &&
          (done ? (
            <>
              <span className="muted">{done}</span>
              <button
                type="button"
                className={HOME_LINK_BUTTON}
                onClick={() => setChanging(true)}
              >
                {adminCopy.dashboard.change}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={HOME_PRIMARY}
                disabled={busy}
                onClick={wore}
              >
                {adminCopy.dashboard.woreThis}
              </button>
              <button
                type="button"
                className={HOME_PLAIN}
                disabled={busy}
                onClick={() => setSwapOpen(true)}
              >
                {adminCopy.dashboard.swap}
              </button>
              {error && (
                <span className="admin-error" role="alert">
                  {error}
                </span>
              )}
            </>
          ))
        }
      />
      {plan && (
        <SwapSheet
          open={swapOpen}
          outfit={lead}
          occasion={plan.occasion}
          bike={plan.bike}
          onClose={() => setSwapOpen(false)}
          onChoose={(tile) => {
            setSwapOpen(false)
            setOutfit(swapTile(lead, tile))
            setSwapped(true)
          }}
        />
      )}
    </>
  )
}

/**
 * Shelf: the game in hand with Log tonight and Wrap up, or else the next
 * game to start; what is owned, finished this year and out this week.
 */
function ShelfCard({ items, year, round: retryRound, onFailure }) {
  // Captured while mounted: a write that ends after the card is gone still
  // marks the shared items read stale.
  const queryClient = useQueryClient()
  const [round, setRound] = useState(0)
  const [wrap, setWrap] = useState(null)
  const [logError, setLogError] = useState(false)
  // The game being logged, held from the press until the refetch says the
  // day is logged, so a second press cannot post the same day twice.
  const [loggingId, setLoggingId] = useState(null)
  const [continuing, continuingEnded, continuingFailed] = useRead(
    '/api/picker/continuing',
    round + retryRound,
  )
  const [next, nextEnded, nextFailed] = useRead('/api/public/next', retryRound)
  const failed = continuingFailed || nextFailed
  useReportFailure('Shelf', failed, continuingEnded || nextEnded, onFailure)

  const card = continuing?.cards?.[0] ?? null
  const pick = next?.tonight?.up_next ?? next?.tonight?.picks?.[0] ?? null
  const counts = items ? dashboardCounts(items, year) : null
  const comics = Array.isArray(next?.comics_this_week)
    ? next.comics_this_week.length
    : null

  // Nothing to show at all: no game and nothing owned.
  if (
    counts &&
    counts.owned === 0 &&
    !card &&
    !pick &&
    !failed &&
    continuing !== undefined
  )
    return null

  async function logTonight() {
    if (loggingId === card.item_id) return
    setLoggingId(card.item_id)
    setLogError(false)
    try {
      const response = await apiFetch(`/api/items/${card.item_id}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ played_on: localToday() }),
      })
      if (!response.ok) {
        // A refusal changed nothing, so there is nothing to re-read.
        setLogError(true)
        setLoggingId(null)
        return
      }
      // Left held: the refetch brings the day back as logged.
      setRound((current) => current + 1)
      // The card's own re-read is the round above; this is the shared items.
      await refreshItems(queryClient)
    } catch {
      setLogError(true)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
      setLoggingId(null)
    }
  }

  let lead = null
  let actions = null
  if (card) {
    const logged = card.last_played_on === localToday()
    lead = (
      <AreaLead
        cover={<CoverImage src={card.cover_url} type={card.type} />}
        title={`Continue: ${card.title}`}
        meta={continuingMeta(card)}
      />
    )
    actions = (
      <>
        {/* Wore this is Home's one primary button: this is a plain one. */}
        <button
          type="button"
          className={HOME_PLAIN}
          disabled={logged || loggingId === card.item_id}
          onClick={logTonight}
        >
          {logged ? 'Logged tonight' : 'Log tonight'}
        </button>
        <button
          type="button"
          className={HOME_PLAIN}
          onClick={() =>
            setWrap({
              item: {
                id: card.item_id,
                title: card.title,
                cover_url: card.cover_url,
                type: card.type,
              },
              preselect: 'finished',
            })
          }
        >
          {adminCopy.dashboard.wrapUp}
        </button>
        {logError && (
          <span className="admin-error" role="alert">
            {adminCopy.dashboard.logError}
          </span>
        )}
      </>
    )
  } else if (pick) {
    lead = (
      <AreaLead
        cover={<CoverImage src={pick.cover_url} type={pick.type} />}
        title={`Up next: ${pick.title}`}
        meta={pick.platform}
      />
    )
  } else if (continuingFailed) {
    lead = <p className="muted">{COULDNT_READ}</p>
  } else if (continuing === undefined) {
    lead = <p className="muted">{adminCopy.dashboard.loading}</p>
  }

  return (
    <>
      <AreaCard
        title={adminCopy.dashboard.shelf}
        to="/admin/play-next"
        linkLabel="Play next"
        lead={lead}
        figures={[
          // Owned and Finished come from the items Home reads, not a read here.
          { label: 'Owned', value: figure(counts?.owned) },
          {
            label: `Finished · ${year}`,
            value: figure(counts?.finishedThisYear),
          },
          { label: 'Comics this week', value: figure(comics, nextFailed) },
        ]}
        actions={actions}
      />
      <WrapUpSheet
        subject={wrap}
        onClose={() => setWrap(null)}
        onDone={async () => {
          setWrap(null)
          setRound((current) => current + 1)
          await refreshItems(queryClient)
        }}
      />
    </>
  )
}

/** Site: the last seven days' traffic and the nightly jobs in one line. */
function SiteCard({ nightly, round, onFailure }) {
  const [views, viewsEnded, failed] = useRead('/api/analytics?range=7d', round)
  useReportFailure('Site & jobs', failed, viewsEnded, onFailure)
  const read = typeof views?.views === 'number' ? views : null
  // Ranked rows from analytics._ranked: {value, count}.
  const top = read?.pages?.[0]?.value ?? null
  const summary = nightly.jobs ? jobsSummary(nightly.jobs) : null

  return (
    <AreaCard
      title={adminCopy.dashboard.site}
      to="/admin/analytics"
      linkLabel="Analytics"
      lead={
        summary ? (
          <p className={`area-card-meta ${AREA_META}`}>
            <StatusText state={summary.state}>{summary.words}</StatusText>
          </p>
        ) : nightly.loaded ? (
          <p className="muted">{adminCopy.dashboard.nightlyUnread}</p>
        ) : null
      }
      figures={[
        { label: 'Views · 7 days', value: figure(read?.views, failed) },
        { label: 'Visitors', value: figure(read?.visitors, failed) },
        ...(top ? [{ label: 'Top page', value: top }] : []),
      ]}
      actions={
        <Link className={HOME_PLAIN} to="/admin/jobs">
          {adminCopy.dashboard.jobs}
        </Link>
      }
    />
  )
}

/**
 * Admin Home, at /admin: one card per area with the one thing that matters
 * today; the Site card sums up the nightly jobs and links to Jobs.
 * AdminLayout has already checked the session; Home reads the shelf rows
 * and the closet counts itself.
 */
export default function Admin() {
  // Items are shared for 30 s and every writer invalidates them; the closet
  // counts re-read on each open (staleTime 0), so the figures stay current.
  const { data: items } = useQuery({
    ...readQuery(ADMIN_KEYS.items),
    select: (body) => (Array.isArray(body) ? body : null),
  })
  const { data: closetCounts } = useQuery(readQuery(ADMIN_KEYS.closetCounts))
  const closetReview =
    typeof closetCounts?.flagged === 'number' ? closetCounts.flagged : null
  const closetUntagged =
    typeof closetCounts?.untagged === 'number' ? closetCounts.untagged : null
  const nightly = useNightly()
  const year = ownerYear(nightly.now)
  // Which cards have a read that failed, and how often each was retried.
  const [failures, setFailures] = useState({})
  const [rounds, setRounds] = useState({})
  const onFailure = useCallback(
    (area, failed) =>
      setFailures((current) =>
        current[area] === failed ? current : { ...current, [area]: failed },
      ),
    [],
  )
  const endedAreas = AREAS.filter((area) => failures[area] === 'ended')
  const failedAreas = AREAS.filter((area) => failures[area] === true)
  const retry = () =>
    setRounds((current) => {
      const next = { ...current }
      for (const area of failedAreas) next[area] = (next[area] ?? 0) + 1
      return next
    })

  return (
    <section className="dashboard">
      <AdminPageHeader title={adminCopy.dashboard.home}>
        <NightlyStatus nightly={nightly} to="/admin/jobs" />
      </AdminPageHeader>

      {endedAreas.length > 0 && <LoadState ended />}
      {failedAreas.length > 0 && (
        <LoadState
          failed
          message={`${COULDNT_READ}: ${failedAreas.join(', ')}.`}
          onRetry={retry}
        />
      )}

      <div className={`area-cards ${AREA_CARDS}`}>
        <ClosetCard
          review={closetReview}
          untagged={closetUntagged}
          round={rounds.Closet ?? 0}
          onFailure={onFailure}
        />
        <ShelfCard
          items={items}
          year={year}
          round={rounds.Shelf ?? 0}
          onFailure={onFailure}
        />
        <SiteCard
          nightly={nightly}
          round={rounds['Site & jobs'] ?? 0}
          onFailure={onFailure}
        />
      </div>
    </section>
  )
}
