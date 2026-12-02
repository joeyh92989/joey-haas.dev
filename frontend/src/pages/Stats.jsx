import { useState } from 'react'
import {
  CHANGELOG_LIST,
  CHANGES_FEED,
  SITE_STATS,
  SITE_STATS_STATUS,
} from '../components/adminPageClasses.js'
import BarList from '../components/BarList.jsx'
import DayBars from '../components/DayBars.jsx'
import LoadState from '../components/LoadState.jsx'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import { CHANGELOG, renderLine } from '../content/changelog.js'
import {
  ALL_TIME_SINCE,
  COUNTED,
  FROM_SNAPSHOT,
  LEDE,
  LIVE_AS_OF,
  PAGES_COVER,
  STATS_TITLE,
} from '../content/stats.js'
import { deviceName, referrerName, showsAllTime } from '../lib/analytics.js'
import { pageName, usePageTitles } from '../lib/pageTitles.js'
import { useHashFocus } from '../lib/useHashFocus.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import { DAY_YEAR as CHANGE_DATE, TIME } from '../lib/formatDate.js'
import PageHeader from '../components/PageHeader.jsx'
import { buttonVariants } from '../components/ui/button-variants.js'
import { Card } from '../components/ui/card.jsx'

/** Pages gets the column's full width for its titles; Referrers and Devices
 *  are short and sit side by side under it (#670). */
const STATS_LISTS =
  'grid gap-6 grid-cols-[minmax(0,1fr)] [&_section]:mt-0 [.site-stats_&_h2]:mb-1 [&_.kicker]:mb-2 [&_.kicker]:block'
const STATS_LISTS_PAIR =
  'grid items-start gap-6 grid-cols-[minmax(0,1fr)] min-[40rem]:grid-cols-[repeat(2,minmax(0,1fr))]'

/** The newest days of the changelog shown at first; the rest sit behind a button. */
const RECENT_DAYS = 6

/** A chart's card: flat, the bars inside with their own rules. */
const LIST_CARD = 'gap-0 px-4 py-2'

/** One day of the changelog, as a card. */
function ChangeDay({ entry }) {
  return (
    <li>
      <Card className="gap-2 px-4 py-3 text-[1rem]">
        <time dateTime={entry.date}>
          {CHANGE_DATE.format(new Date(`${entry.date}T00:00:00Z`))}
        </time>
        <ul>
          {entry.lines.map((line, index) => (
            <li key={index}>{renderLine(line)}</li>
          ))}
        </ul>
      </Card>
    </li>
  )
}

const figure = (count) => count.toLocaleString('en')

/** The referrer rows with the folded hosts as one last "Other" row. */
function referrerRows(summary) {
  const rows = summary.referrers
  return summary.referrers_other > 0
    ? [...rows, { value: 'other', count: summary.referrers_other }]
    : rows
}

const referrerLabel = (value) =>
  value === 'other' ? 'Other' : referrerName(value)

/**
 * Public site analytics at /stats: the figures the admin page shows, from
 * GET /api/public/site-stats, with how they are counted and the changelog.
 * Paints the build-time snapshot first and says where the figures came
 * from; the waking line only without a snapshot. The day series and the
 * lists are the last thirty days; the tiles add all time once counting
 * is more than thirty days old.
 */
export default function Stats() {
  usePageTitle(STATS_TITLE)
  useHashFocus()
  const { data, live, failed, retry } = useSnapshotThenLive('site-stats')
  // When the live answer landed: stamped in the render that first sees
  // `live`, React's pattern for state derived from a changed input.
  const [liveAt, setLiveAt] = useState(null)
  if (live && liveAt === null) setLiveAt(new Date())
  const titles = usePageTitles()
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? CHANGELOG.length : RECENT_DAYS
  const older = Math.max(0, CHANGELOG.length - RECENT_DAYS)

  const status = liveAt ? LIVE_AS_OF(TIME.format(liveAt)) : FROM_SNAPSHOT
  const thirty = data?.thirty
  const since = data
    ? CHANGE_DATE.format(new Date(`${data.all.live_since}T00:00:00Z`))
    : ''

  return (
    <section className={`site-stats ${SITE_STATS}`}>
      <PageHeader title="Stats" lede={LEDE} ledeClassName="prose" />

      {data ? (
        <>
          <StatTiles label="Site figures" margin="mt-6 mb-0">
            <StatTile
              label="Views"
              value={figure(thirty.views)}
              detail="last 30 days"
            />
            <StatTile
              label="Visitors"
              value={figure(thirty.visitors)}
              detail="last 30 days"
            />
            {showsAllTime(data.all.live_since) && (
              <>
                <StatTile
                  label="Views"
                  value={figure(data.all.views)}
                  detail={ALL_TIME_SINCE(since)}
                />
                <StatTile
                  label="Visitors"
                  value={figure(data.all.visitors)}
                  detail={ALL_TIME_SINCE(since)}
                />
              </>
            )}
          </StatTiles>
          {failed ? (
            <LoadState failed stale live={live} onRetry={retry} />
          ) : (
            <p
              className={`muted site-stats-status ${SITE_STATS_STATUS}`}
              role="status"
            >
              {status}
            </p>
          )}

          <h2>Views per day</h2>
          {thirty.views ? (
            /* The thirty bars flex to the card's width (.day-bar has min-width 0), so
               the chart cannot overflow it; e2e checks it at 320px. */
            <Card className="site-stats-days gap-0 px-4 py-4">
              <DayBars series={thirty.series} />
            </Card>
          ) : (
            <p className="muted">No views in the last 30 days.</p>
          )}

          <div className={`site-stats-lists ${STATS_LISTS}`}>
            <section aria-labelledby="stats-pages">
              <h2 id="stats-pages">Pages</h2>
              <span className="kicker">
                {PAGES_COVER(
                  thirty.pages.reduce((sum, row) => sum + row.count, 0),
                  thirty.views,
                  thirty.pages.length,
                )}
              </span>
              <Card className={LIST_CARD}>
                <BarList
                  stacked
                  label="Pages by views"
                  rows={thirty.pages}
                  name={(path) => pageName(titles, path)}
                />
              </Card>
            </section>
            <div className={STATS_LISTS_PAIR}>
              <section aria-labelledby="stats-referrers">
                <h2 id="stats-referrers">Referrers</h2>
                <span className="kicker">visitors, last 30 days</span>
                <Card className={LIST_CARD}>
                  <BarList
                    stacked
                    label="Referrers by visitors"
                    rows={referrerRows(thirty)}
                    name={referrerLabel}
                  />
                </Card>
              </section>
              <section aria-labelledby="stats-devices">
                <h2 id="stats-devices">Devices</h2>
                <span className="kicker">views, last 30 days</span>
                <Card className={LIST_CARD}>
                  <BarList
                    stacked
                    label="Devices by views"
                    rows={thirty.devices}
                    name={deviceName}
                  />
                </Card>
              </section>
            </div>
          </div>
        </>
      ) : (
        <LoadState loading={!failed} failed={failed} onRetry={retry} />
      )}

      <h2>How this is counted</h2>
      <p className="prose">{COUNTED.join(' ')}</p>

      <section id="changes" aria-labelledby="changes-title">
        <h2 id="changes-title">Changes</h2>
        <p className={`changes-feed ${CHANGES_FEED}`}>
          <a
            href="/changelog.xml"
            className={buttonVariants({ variant: 'outline', size: 'xs' })}
          >
            RSS
          </a>
        </p>
        <ol
          id="changelog-list"
          className={`changelog ${CHANGELOG_LIST}`}
          role="list"
        >
          {CHANGELOG.slice(0, shown).map((entry) => (
            <ChangeDay key={entry.date} entry={entry} />
          ))}
        </ol>
        {older > 0 && (
          <button
            type="button"
            className={`changes-more ${buttonVariants({ variant: 'outline' })} mt-4 min-h-11`}
            aria-expanded={showAll}
            aria-controls="changelog-list"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll
              ? 'Hide older changes'
              : `Show older changes (${older} more ${older === 1 ? 'day' : 'days'})`}
          </button>
        )}
      </section>
    </section>
  )
}
