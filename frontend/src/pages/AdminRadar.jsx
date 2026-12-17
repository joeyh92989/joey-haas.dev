import { useState } from 'react'
import { RADAR } from '../components/adminPageClasses.js'
import { Link, useOutletContext } from 'react-router'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import RecommendationCard from '../components/RecommendationCard.jsx'
import { useAdminRecommendations } from '../features/recs/admin/useAdminRecommendations.js'
import { dayWords, MONTH, releaseWords, utc } from '../lib/releaseWords.js'
import { localToday } from '../lib/statusMoves.js'
import { adminCopy } from '../content/adminCopy.js'
import {
  SHELF_CHECKBOX,
  CHECK_ROW,
  headBtn,
  PHONE_LINK,
} from '../components/addClasses.js'
import {
  RADAR_CARDS,
  RADAR_DIGITAL,
  RADAR_HEADER,
  RADAR_MONTH,
  RADAR_SUMMARY_TITLE,
  RADAR_WATCH_NOTE,
} from '../components/playNextClasses.js'

const copy = adminCopy.radar

/** "2 hours ago", or "never". */
export function ago(timestamp, now = Date.now()) {
  if (!timestamp) return 'never'
  const minutes = Math.round((now - new Date(timestamp).getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

/** The soonest open pre-order window among a row's store lines, or null. */
export function soonestWindow(row, today) {
  const open = row.store_lines
    .filter(
      (line) =>
        line.availability === 'preorder' &&
        line.preorder_closes_at &&
        line.preorder_closes_at >= today,
    )
    .map((line) => line.preorder_closes_at)
    .sort()
  return open[0] ?? null
}

/**
 * Suggested rows in groups by release, soonest group first: a month when the
 * date is that precise, else the year or quarter as known ("2027"), "Out
 * now" for a pre-order of a game already out, or "Date not announced".
 * Within a group, open pre-orders come first, soonest-closing first.
 */
export function byMonth(rows, today) {
  const label = (row) => {
    if (!row.release_date) return 'Date not announced'
    if (row.release_date <= today) return 'Out now'
    if (['day', 'month'].includes(row.release_precision ?? 'day'))
      return MONTH.format(utc(row.release_date))
    return releaseWords(row)
  }
  const order = (row) =>
    !row.release_date
      ? '9999-12-31'
      : row.release_date <= today
        ? '0000-01-01'
        : row.release_date
  const groups = new Map()
  for (const row of rows) {
    const key = label(row)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  const closes = (row) => soonestWindow(row, today) ?? '9999-12-31'
  return [...groups.entries()]
    .sort(
      ([, a], [, b]) =>
        order(a[0]).localeCompare(order(b[0])) ||
        String(a[0].release_date).localeCompare(String(b[0].release_date)),
    )
    .map(([group, entries]) => [
      group,
      [...entries].sort((a, b) => closes(a).localeCompare(closes(b))),
    ])
}

/** A wanted game's open pre-order, under its poster. */
function WantNote({ preorder }) {
  if (!preorder) return null
  const closes = preorder.closes_at
    ? `closes ${dayWords(preorder.closes_at)}`
    : 'open'
  return (
    <p className={`radar-watch-note ${RADAR_WATCH_NOTE}`}>
      <a href={preorder.url} target="_blank" rel="noreferrer">
        Pre-order at {preorder.store}
      </a>
      , {closes}
      {preorder.price ? ` · ${preorder.price} ${preorder.currency}` : ''}
    </p>
  )
}

function Cards({ rows, busy, onAnswer, level }) {
  return (
    <div className={`radar-cards ${RADAR_CARDS}`}>
      {rows.map((row) => (
        <RecommendationCard
          key={row.id}
          row={row}
          when={releaseWords(row)}
          busy={busy}
          onAnswer={onAnswer}
          level={level}
        />
      ))}
    </div>
  )
}

export default function AdminRadar() {
  const { signedIn = false } = useOutletContext() ?? {}
  // Signing in on another tab flips signedIn: start the reads over then.
  return <RadarPage key={String(signedIn)} />
}

function RadarPage() {
  const recs = useAdminRecommendations('radar')
  const {
    status: state,
    data: radar,
    extra: watching,
    busy,
    error,
    message,
    setError,
    setMessage,
  } = recs
  const [keyCards, setKeyCards] = useState(false)

  function generate() {
    return recs.generate(
      { kind: 'radar', include_key_cards: keyCards },
      (result) => {
        const { suggested, dated_later: later, digital } = result.counts
        setMessage(
          `${suggested} suggested, ${later} dated later, ${digital} digital so far`,
        )
        if (result.digital_error)
          setError(`Digital so far is missing: ${result.digital_error}`)
      },
    )
  }

  function answer(row, action) {
    return recs.answer(row, action, () => {
      if (action === 'want') setMessage(`Wanted ${row.title}`)
    })
  }

  if (state === 'unauthorized') {
    return (
      <section>
        <AdminPageHeader title={copy.title} />
        <p>
          <Link to="/admin">{copy.signIn}</Link> {copy.toSeeRadar}
        </p>
      </section>
    )
  }

  const sections = radar?.sections ?? {
    suggested: [],
    dated_later: [],
    digital: [],
  }
  const nothing =
    radar &&
    !sections.suggested.length &&
    !sections.dated_later.length &&
    !sections.digital.length

  return (
    <section className={`radar ${RADAR}`}>
      <AdminPageHeader
        title={copy.title}
        description="Upcoming physical releases and open pre-orders from the sources, ranked by your taste profile."
      >
        <button
          type="button"
          className={headBtn('primary')}
          disabled={busy}
          onClick={generate}
        >
          {busy ? 'Working…' : 'Generate'}
        </button>
      </AdminPageHeader>

      <div className={`radar-header ${RADAR_HEADER}`}>
        <label className={CHECK_ROW}>
          <input
            className={SHELF_CHECKBOX}
            type="checkbox"
            checked={keyCards}
            onChange={(event) => setKeyCards(event.target.checked)}
          />{' '}
          Include Game-Key Cards
        </label>
        <span className="muted">
          Generated {ago(radar?.generated_at)} ·{' '}
          <Link to="/admin/catalogue" className={PHONE_LINK}>
            Sources refreshed {ago(radar?.catalogue?.stores_at)} →
          </Link>
        </span>
      </div>

      {radar && radar.personalised === false && (
        <p className="muted">{copy.notPersonalised}</p>
      )}
      {message && <p role="status">{message}</p>}
      {error && state !== 'error' && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <LoadState
        loading={state === 'loading'}
        failed={state === 'error'}
        message={error ?? undefined}
        onRetry={recs.retry}
      />

      <h2>{copy.wantedStillToCome}</h2>
      {watching.length ? (
        <PosterGrid
          items={watching.map((row) => ({
            ...row.item,
            type: 'game',
            preorder: row.preorder,
          }))}
          size="compact"
          renderCard={(item) => (
            <PosterCard
              item={item}
              to={`/admin/collection/${item.id}`}
              actions={() => <WantNote preorder={item.preorder} />}
            />
          )}
        />
      ) : (
        <EmptyState title={copy.nothingWanted} />
      )}

      <h2>{copy.suggested}</h2>
      {nothing && <EmptyState title={copy.nothingYet} />}
      {byMonth(sections.suggested, localToday()).map(([group, rows]) => (
        <section key={group} aria-label={group}>
          <h3 className={`radar-month ${RADAR_MONTH}`}>{group}</h3>
          <Cards rows={rows} busy={busy} onAnswer={answer} level={4} />
        </section>
      ))}

      <h2>{copy.datedLater}</h2>
      {sections.dated_later.length ? (
        <Cards rows={sections.dated_later} busy={busy} onAnswer={answer} />
      ) : (
        <EmptyState title={copy.nothingDatedLater} />
      )}

      <details className={`radar-digital ${RADAR_DIGITAL}`}>
        <summary>
          <h2 className={`radar-summary-title ${RADAR_SUMMARY_TITLE}`}>
            Digital so far ({sections.digital.length})
          </h2>
        </summary>
        <p className="muted">{copy.digitalNote}</p>
        <Cards rows={sections.digital} busy={busy} onAnswer={answer} />
      </details>
    </section>
  )
}
