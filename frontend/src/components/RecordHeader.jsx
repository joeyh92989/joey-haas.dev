import { releaseFact } from '../lib/recordFacts.js'
import { cx } from '../lib/cx.js'
import RecordCard from './RecordCard.jsx'
import StatusMark from './StatusMark.jsx'
import PageHeader from './PageHeader.jsx'
import CoverImage from './CoverImage.jsx'
import Rating from './Rating.jsx'
import { DETAIL_BELOW, DETAIL_COVER } from './detail-classes.js'
import { spine } from '../content/spine.js'

/**
 * The top of a game's page, drawn as its record card: a strip with the
 * catalogue number, the favourite heart and the status mark with its word;
 * then the cover, the title with "Released Sep 30, 1998 · Studio" (or
 * "Coming Dec 10, 2026 · Studio"), and my rating large with my take, when
 * there is one, as a quote beside it (under it on a phone).
 *
 * `shelf_number` is optional: a snapshot preview has none, and then no number
 * is drawn.
 *
 * @param {object} props
 * @param {object} props.item The public item (detail or snapshot row).
 * @param {string} props.statusWords The status in words ("Finished · June 2026").
 * @param {import('react').ReactNode} [props.children] Controls under the
 *   rating (the owner's Edit link).
 */
export default function RecordHeader({ item, statusWords, children }) {
  const release = releaseFact(item)
  const lede =
    [release && `${release.label} ${release.value}`, item.creator]
      .filter(Boolean)
      .join(' · ') || null
  const label = (
    <span className="ml-auto flex items-center gap-3">
      {item.favorite && (
        <span
          className="item-heart leading-none text-(--rating)"
          role="img"
          aria-label="Favorite"
        >
          ♥
        </span>
      )}
      <span className="item-status" data-status={item.status}>
        <StatusMark status={item.status}>{statusWords}</StatusMark>
      </span>
    </span>
  )
  return (
    <RecordCard
      number={item.shelf_number ?? undefined}
      label={label}
      className="item-record mt-2 mb-4"
    >
      <div className="grid grid-cols-[11rem_minmax(0,1fr)] gap-x-6 gap-y-4 p-5 min-[701px]:grid-rows-[auto_1fr] max-[700px]:grid-cols-[6.5rem_minmax(0,1fr)] max-[700px]:gap-x-4 max-[700px]:p-4">
        <div
          className={cx(
            'item-cover min-[701px]:row-span-2',
            DETAIL_COVER,
            'self-start',
          )}
        >
          <CoverImage src={item.cover_url} type={item.type} alt="" priority />
        </div>
        <div className="item-heading min-w-0 self-start [&_h1]:m-0 [&_h1]:mb-1 [&_h1]:[overflow-wrap:anywhere]">
          <PageHeader
            title={item.title}
            lede={lede}
            ledeClassName="muted m-0 text-muted-foreground"
          />
        </div>
        <div
          className={cx(
            'item-rating min-[701px]:self-start min-[701px]:border-t min-[701px]:border-line-card min-[701px]:pt-4',
            DETAIL_BELOW,
          )}
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <div className="flex items-baseline gap-2">
              <span className="visually-hidden">My rating</span>
              {item.rating ? (
                <>
                  <Rating rating={item.rating} size="large" />
                  <span className="muted" aria-hidden="true">
                    {spine.item.outOfTen}
                  </span>
                </>
              ) : (
                <span className="muted">Not rated</span>
              )}
            </div>
            {item.take && (
              <blockquote className="item-take m-0 min-w-0 flex-1 basis-60 border-l-2 border-l-(--accent) pl-4 font-heading text-lg leading-snug text-foreground italic [overflow-wrap:anywhere]">
                {item.take}
              </blockquote>
            )}
          </div>
          {children}
        </div>
      </div>
    </RecordCard>
  )
}
