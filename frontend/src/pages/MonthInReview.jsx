import { useMemo } from 'react'
import { Link, useParams } from 'react-router'
import LoadState from '../components/LoadState.jsx'
import { DIARY_FAILED } from '../content/status.js'
import EmptyState from '../components/EmptyState.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import AgainTag from '../components/AgainTag.jsx'
import PageHeader from '../components/PageHeader.jsx'
import { ShelfTrail } from '../components/ShelfByline.jsx'
import {
  DIARY,
  DIARY_DAY_ROW,
  SECTION_H2,
  PAGE_WRAP,
} from '../components/detail-classes.js'
import { cx } from '../lib/cx.js'
import { spine } from '../content/spine.js'
import MonthIndex from '../components/MonthIndex.jsx'
import {
  monthIndex,
  monthInReview,
  monthName,
  parseMonth,
} from '../lib/monthInReview.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { usePublicDiaryState } from '../lib/usePublicDiary.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import NotFound from './NotFound.jsx'
import { itemPath, itemRowPath, yearPath } from '../lib/spinePaths.js'
import { WEEKDAY_DAY as DAY } from '../lib/formatDate.js'

function dayWords(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number)
  return DAY.format(new Date(Date.UTC(year, month - 1, day)))
}

/**
 * One month of the play journal: the games finished that month and the
 * sessions logged, by day. Built from the public items (snapshot first,
 * then live) and the public diary, so it shows nothing the shelf does not.
 * A diary that fails to load says so, with Try again, where the Played list
 * would be; the empty line then speaks only for the finishes.
 */
export default function MonthInReview() {
  const { month } = useParams()
  const parsed = parseMonth(month)
  const { data, failed, retry } = useSnapshotThenLive('items')
  // Hooks run before the not-found return below; an invalid month asks for
  // nothing.
  const diary = usePublicDiaryState(parsed ? parsed.year : null)
  // January and December also look one year over, so the month links reach
  // a neighbouring month that has sessions but no finish.
  const edge = parsed?.month === 1 ? -1 : parsed?.month === 12 ? 1 : null
  const nearby = usePublicDiaryState(edge ? parsed.year + edge : null)
  const name = parsed ? monthName(month) : null
  usePageTitle(name ? `${name} · ${spine.name}` : null)

  const items = useMemo(() => (Array.isArray(data) ? data : []), [data])
  const year = parsed?.year
  const cells = useMemo(
    () => (year ? monthIndex(items, diary.sessions, year) : []),
    [items, diary.sessions, year],
  )

  if (!parsed) return <NotFound />

  const review = monthInReview(items, diary.sessions, month, nearby.sessions)
  // Said only once the diary has answered, so a month with sessions never
  // claims to be empty while they load; a failed diary claims only finishes.
  const empty =
    diary.settled && review.finished.length === 0 && review.days.length === 0

  return (
    <section className={cx('year-review', PAGE_WRAP)}>
      <ShelfTrail
        trail={[
          { label: spine.name, to: spine.path },
          { label: `${review.year} in review`, to: yearPath(review.year) },
          { label: name },
        ]}
      />
      <PageHeader title={name} />

      <MonthIndex
        cells={cells}
        known={diary.settled && !diary.failed}
        current={month}
        previous={review.previous}
        next={review.next}
      />

      <LoadState
        loading={!data && !failed}
        failed={failed}
        stale={!!data}
        onRetry={retry}
      />

      {data && empty && (
        <EmptyState
          title={
            diary.failed
              ? spine.journal.emptyFinished(name)
              : spine.journal.empty(name)
          }
        />
      )}

      {diary.failed && (
        <LoadState failed message={DIARY_FAILED} onRetry={diary.retry} />
      )}

      {review.finished.length > 0 && (
        <section aria-labelledby="month-finished">
          <h2 id="month-finished" className={SECTION_H2}>
            Finished
          </h2>
          <PosterGrid
            items={review.finished}
            size="comfortable"
            layout="records"
            renderCard={(item) => (
              <>
                <PosterCard record item={item} to={itemPath(item)} />
                {item.again && <AgainTag />}
              </>
            )}
          />
        </section>
      )}

      {review.days.length > 0 && (
        <section aria-labelledby="month-played">
          <h2 id="month-played" className={SECTION_H2}>
            Played
          </h2>
          <p className="muted text-muted-foreground">
            {review.days.length} {review.days.length === 1 ? 'day' : 'days'}{' '}
            with a session logged
            {review.minutes > 0 &&
              (review.timedSessions < review.sessionCount
                ? `, at least ${review.minutes} minutes`
                : `, ${review.minutes} minutes in all`)}
            .
          </p>
          <ol className="month-days m-0 grid max-w-[45rem] list-none gap-4 p-0">
            {review.days.map((day) => (
              <li key={day.date}>
                <time
                  dateTime={day.date}
                  className="mb-1 block font-mono text-xs text-muted-foreground"
                >
                  {dayWords(day.date)}
                </time>
                <ul className={cx('year-diary', DIARY)}>
                  {day.sessions.map((row, index) => (
                    <li
                      key={`${row.item_id}-${index}`}
                      className={DIARY_DAY_ROW}
                    >
                      <Link to={itemRowPath(row)}>{row.title}</Link>
                      {row.minutes != null && (
                        <span className="muted text-muted-foreground">
                          {row.minutes} min
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  )
}
