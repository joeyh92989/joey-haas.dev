import { gameSheet } from '../content/gameSheet.js'
import { cx } from '../lib/cx.js'
import { activityOf } from '../lib/gameActivity.js'
import { DAY_YEAR } from '../lib/formatDate.js'
import { CAPTION, DETAIL_PANEL_HEAD } from './detailClasses.js'
import { FACTS_PANEL } from './FactsRail.jsx'

const COPY = gameSheet.activity
const CAPTIONS = {
  day: COPY.captionDay,
  week: COPY.captionWeek,
  month: COPY.captionMonth,
}

/** "YYYY-MM-DD" as "Nov 2, 2026". */
const long = (value) => DAY_YEAR.format(new Date(`${value}T00:00:00Z`))

function Figure({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className={CAPTION}>{label}</dt>
      <dd className="m-0 font-heading text-xl leading-tight text-foreground">
        {children}
      </dd>
    </div>
  )
}

/**
 * When and how long I played a game, in days only: the last day, how many
 * days, the span from first to last, and a strip of one square a day (a week
 * or a month once the span is long, so it never outgrows its row) with the
 * played ones filled. There is no hour or minute anywhere: I do not time it.
 * The strip is decoration; a sentence carries it for a screen reader.
 *
 * @param {object} props
 * @param {object} props.item - The public item detail (`play_days`,
 *   `last_played_on`, `started_at`, `finished_at`).
 * @param {string} [props.className]
 */
export default function ActivityPanel({ item, className }) {
  const activity = activityOf(item)
  if (!activity) return null
  const { last, days, span, unit, cells, first, lastDay } = activity
  const oneDay = first === lastDay
  const unitWord = { day: 'day', week: 'week', month: 'month' }[unit]
  return (
    <section
      className={cx('item-activity', FACTS_PANEL, className)}
      aria-labelledby="item-activity-heading"
    >
      <h2 id="item-activity-heading" className={DETAIL_PANEL_HEAD}>
        {COPY.heading}
      </h2>
      <dl className="item-activity-figures m-0 grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-x-4 gap-y-3">
        <Figure label={COPY.lastPlayed}>{long(last)}</Figure>
        {days > 0 && <Figure label={COPY.daysPlayed}>{days}</Figure>}
        {span !== null && (
          <Figure label={COPY.startToFinish}>
            {span === 1 ? '1 day' : `${span} days`}
          </Figure>
        )}
      </dl>
      {cells.length > 0 && (
        <>
          <div
            className="item-activity-strip mt-4 flex flex-wrap gap-[3px]"
            aria-hidden="true"
          >
            {cells.map((on, at) => (
              <i
                key={at}
                className={cx(
                  'activity-day block size-3.5 rounded-[2px] border',
                  on
                    ? 'activity-day-on bg-chart-1 border-chart-1'
                    : 'border-line-card bg-muted',
                )}
              />
            ))}
          </div>
          <p
            className={cx(
              CAPTION,
              'item-activity-axis mt-1 mb-0 flex justify-between gap-3',
            )}
            aria-hidden="true"
          >
            {oneDay ? (
              <span>{long(first)}</span>
            ) : (
              <>
                <span>{long(first)}</span>
                <span>{long(lastDay)}</span>
              </>
            )}
          </p>
          <p className="visually-hidden">
            {oneDay
              ? `Played on ${long(first)}.`
              : `Played on ${days} ${days === 1 ? 'day' : 'days'} between ${long(first)} and ${long(lastDay)}, shown one square a ${unitWord}.`}
          </p>
          <p className="muted mt-2 mb-0 text-sm text-muted-foreground">
            {CAPTIONS[unit]}
          </p>
        </>
      )}
    </section>
  )
}
