import { useEffect, useState } from 'react'
import {
  NOW_FINISHED,
  NOW_RSS,
  PHONE_LINK,
} from '../components/sharedClasses.js'
import { Link } from 'react-router'
import RecordCard from '../components/RecordCard.jsx'
import {
  PROSE_H1,
  PROSE_SECTION_HEAD,
  PROSE_SUB_HEAD,
} from '../components/proseClasses.js'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import AgainTag from '../components/AgainTag.jsx'
import CoverImage from '../components/CoverImage.jsx'
import Rating from '../components/Rating.jsx'
import { spine } from '../content/spine.js'
import {
  readKey,
  readLabel,
  readPath,
  readsOf,
  undatedCount,
  undatedNote,
} from '../lib/comicReads.js'
import { timeWord } from '../lib/finishes.js'
import { nowLists } from '../lib/nowLists.js'
import { readSnapshot } from '../lib/snapshot.js'
import { itemPath, itemRowPath } from '../lib/spinePaths.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { MONTH_YEAR as MONTH, DAY_YEAR as DAY } from '../lib/formatDate.js'

/** A dated row: a hairline under each, so a list reads as a ledger. */
const ROW = 'border-b border-line-card py-3 [@media(max-width:700px)]:py-1'

/** The dated lists: paused, finished, read. */
const LIST = `now-finished ${NOW_FINISHED} m-0 grid list-none gap-0 p-0`

/** How many reads "Recently read" lists. */
const RECENT_READS = 4

function utc(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

/**
 * One title as a horizontal card: a lone poster tile would be about 100px
 * wide and cut its title short (#652). Cover left, the whole title and a meta
 * line right; the card is one link.
 */
function CoverCard({ to, title, cover, type, meta }) {
  return (
    <RecordCard className="relative max-w-[45rem] has-[a:hover]:border-y-foreground has-[a:hover]:border-r-foreground">
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-4 p-4">
        <span className="block">
          <CoverImage src={cover} type={type} alt="" />
        </span>
        <div className="min-w-0">
          <Link
            to={to}
            className="font-heading text-xl leading-tight font-medium text-foreground underline decoration-primary decoration-[1.5px] underline-offset-4 [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-solid focus-visible:after:outline-ring"
          >
            {title}
          </Link>
          {meta && <p className="muted mt-1 mb-0">{meta}</p>}
        </div>
      </div>
    </RecordCard>
  )
}

/** The game being played: platform and year under the title. */
function PlayingCard({ item }) {
  return (
    <CoverCard
      to={itemPath(item)}
      title={item.title}
      cover={item.cover_url}
      type={item.type}
      meta={[item.platform, item.year].filter(Boolean).join(' · ')}
    />
  )
}

/**
 * "Issue #N · R of O read" for the Read next pick. The series' row of the
 * comics snapshot says all three; without one the pick's own progress gives R
 * and O. An unknown part is left out, as is a count of a series with no owned
 * issue (one read only in books).
 */
function readNextMeta(pick, comics) {
  const row = comics?.series?.find((series) => series.item_id === pick.item_id)
  const read = row?.read ?? pick.progress?.read
  const owned = row?.owned ?? pick.progress?.of
  return [
    row?.read_next != null && `Issue #${row.read_next}`,
    read != null && owned > 0 && `${read} of ${owned} read`,
  ]
    .filter(Boolean)
    .join(' · ')
}

function finishedOn(isoDate) {
  return DAY.format(utc(isoDate))
}

/**
 * What the shelf says I am doing now: the games I am playing, have set aside,
 * have up next and just finished, then the comic to read next and the last
 * ones read.
 *
 * A /now page (nownownow.com) written by Spine instead of by hand, so it is
 * never stale by more than a night. Like Home and Projects it reads only the
 * build-time snapshot, never the API, so it renders while the backend sleeps.
 */
export default function Now() {
  usePageTitle('Now · Joey Haas')
  const [items, setItems] = useState(null)
  // The game to show and whether it is Tonight's pick, not a pinned up_next.
  const [upNext, setUpNext] = useState(null)
  const [isPick, setIsPick] = useState(false)
  // The comics snapshot body, and the first Read next pick.
  const [comics, setComics] = useState(null)
  const [readNext, setReadNext] = useState(null)
  // The day the snapshot was fetched, 'YYYY-MM-DD', or null without one.
  const [asOf, setAsOf] = useState(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      readSnapshot('items'),
      readSnapshot('next'),
      readSnapshot('meta'),
      readSnapshot('comics'),
    ]).then(([snapshotItems, next, meta, snapshotComics]) => {
      if (cancelled) return
      setComics(snapshotComics)
      setReadNext(next?.tonight?.read_next?.[0] ?? null)
      setAsOf(meta?.fetched_at?.slice(0, 10) ?? null)
      setItems(snapshotItems ?? [])
      const pinned = next?.tonight?.up_next
      setUpNext(pinned ?? next?.tonight?.picks?.[0] ?? null)
      setIsPick(!pinned)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const { playing, paused, finished } = nowLists(items ?? [])
  const reads = readsOf(comics).slice(0, RECENT_READS)
  const undated = undatedCount(comics)
  const hasGames =
    Boolean(upNext) || playing.length + paused.length + finished.length > 0
  // The undated line never draws the section by itself.
  const hasComics = Boolean(readNext) || reads.length > 0
  const empty = items !== null && !hasGames && !hasComics
  // Both while loading and with nothing to show.
  let covers = 'games and comics'
  if (hasGames !== hasComics) covers = hasGames ? 'games only' : 'comics'
  const nextMeta = readNext && readNextMeta(readNext, comics)

  return (
    <section className="now [overflow-wrap:anywhere]">
      <h1 className={PROSE_H1}>Now</h1>
      <p className="prose mt-4">
        <Link to={spine.path}>{spine.name}</Link> writes this page every night,
        and it covers {covers}. My work is on the <Link to="/about">About</Link>{' '}
        page.
      </p>
      {asOf && <p className="muted mt-2">As of {DAY.format(utc(asOf))}.</p>}

      {items === null && (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {empty && (
        <p className="muted">
          Nothing here yet. The full list is on{' '}
          <Link to={spine.path}>{spine.name}</Link>.
        </p>
      )}

      {hasGames && (
        <section className="mt-10" aria-labelledby="now-games">
          <h2 id="now-games" className={PROSE_SECTION_HEAD}>
            Games
          </h2>
          {playing.length > 0 && (
            <div>
              <h3 className={PROSE_SUB_HEAD}>Playing</h3>
              {playing.length === 1 ? (
                <PlayingCard item={playing[0]} />
              ) : (
                <PosterGrid
                  items={playing}
                  size="compact"
                  renderCard={(item) => (
                    <PosterCard item={item} to={itemPath(item)} />
                  )}
                />
              )}
            </div>
          )}

          {/* The snapshot carries no journal, so a paused row has its date and
            no hours. */}
          {paused.length > 0 && (
            <div>
              <h3 className={PROSE_SUB_HEAD}>Paused</h3>
              <ul className={LIST}>
                {paused.map((item) => (
                  <li key={item.id} className={ROW}>
                    <Link to={itemPath(item)} className={PHONE_LINK}>
                      {item.title}
                    </Link>
                    {item.paused_on && (
                      <span className="muted">
                        {' '}
                        · since {MONTH.format(utc(item.paused_on))}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {upNext && (
            <div>
              <h3 className={PROSE_SUB_HEAD}>
                {isPick ? spine.next.sections.tonight : 'Up next'}
              </h3>
              <RecordCard className="max-w-[45rem]">
                <p className="p-4">
                  <Link
                    to={itemRowPath(upNext)}
                    className="font-heading text-xl font-medium text-foreground underline decoration-primary decoration-[1.5px] underline-offset-4"
                  >
                    {upNext.title}
                  </Link>
                  {upNext.platform && (
                    <span className="muted"> · {upNext.platform}</span>
                  )}
                </p>
              </RecordCard>
            </div>
          )}

          {finished.length > 0 && (
            <div>
              <h3 className={PROSE_SUB_HEAD}>Recently finished</h3>
              <ul className={LIST}>
                {finished.map((item) => (
                  <li key={item.id} className={ROW}>
                    <Link to={itemPath(item)} className={PHONE_LINK}>
                      {item.title}
                    </Link>
                    {item.again && <AgainTag />}
                    <span className="muted">
                      {' '}
                      · {finishedOn(item.finished_at)}
                      {item.again && ` · ${timeWord(item.finish_number)}`}
                      {item.rating ? ' · ' : null}
                    </span>
                    <Rating rating={item.rating} />
                  </li>
                ))}
              </ul>
              <p className={`muted now-rss ${NOW_RSS}`}>
                Also as an{' '}
                <a href={`${spine.path}/feed.xml`}>
                  RSS feed of finished games
                </a>
                .
              </p>
            </div>
          )}
        </section>
      )}

      {hasComics && (
        <section className="mt-10" aria-labelledby="now-comics">
          <h2 id="now-comics" className={PROSE_SECTION_HEAD}>
            Comics
          </h2>
          {readNext && (
            <div>
              <h3 className={PROSE_SUB_HEAD}>Read next</h3>
              <CoverCard
                to={itemRowPath(readNext)}
                title={readNext.title}
                cover={readNext.cover_url}
                type="comic"
                meta={nextMeta}
              />
            </div>
          )}
          {reads.length > 0 && (
            <div>
              <h3 className={PROSE_SUB_HEAD}>Recently read</h3>
              <ul className={LIST}>
                {reads.map((row) => (
                  <li key={readKey(row)} className={ROW}>
                    <Link to={readPath(row)} className={PHONE_LINK}>
                      {readLabel(row)}
                    </Link>
                    <span className="muted">
                      {' '}
                      · {DAY.format(utc(row.read_on))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {undated > 0 && (
            <p className="muted mt-3">{undatedNote(undated, 'listed')}</p>
          )}
        </section>
      )}
    </section>
  )
}
