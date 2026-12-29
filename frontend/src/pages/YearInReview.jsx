import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import LoadState from '../components/LoadState.jsx'
import { DIARY_FAILED } from '../content/status.js'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import CoverImage from '../components/CoverImage.jsx'
import BarList from '../components/BarList.jsx'
import AgainTag from '../components/AgainTag.jsx'
import Rating from '../components/Rating.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import PageHeader from '../components/PageHeader.jsx'
import SaveCardButton from '../components/SaveCardButton.jsx'
import YearComics from '../components/YearComics.jsx'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui/tabs.jsx'
import { libraryCard } from '../content/libraryCard.js'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import { buttonVariants } from '../components/ui/button-variants.js'
import {
  DIARY,
  DIARY_ROW,
  PHONE_TARGET,
  SECTION_H2,
  DETAIL_SUB_HEAD,
  YEAR_CHIP,
  YEAR_COLUMNS,
  PAGE_WRAP,
} from '../components/detailClasses.js'
import { cx } from '../lib/cx.js'
import {
  BAR,
  BARS,
  BARS_BASELINE,
  BAR_AXIS,
  BAR_AXIS_CAPPED,
  BAR_AXIS_MONTHS,
  BAR_COLUMN,
  BAR_COUNT_FIGURE,
} from '../components/overviewClasses.js'
import {
  readLabel,
  readYears,
  readsOf,
  undatedCount,
  yearReads,
} from '../lib/comicReads.js'
import { readSnapshot } from '../lib/snapshot.js'
import { cn } from '../lib/utils.js'
import { spine } from '../content/spine.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { usePublicDiaryState } from '../lib/usePublicDiary.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import { ownerYear } from '../lib/formatDate.js'
import { isoMonth } from '../lib/monthInReview.js'
import { finishYears, yearInReview } from '../lib/yearInReview.js'
import { yearHighlights } from '../lib/yearHighlights.js'
import NotFound from './NotFound.jsx'
import {
  itemPath,
  itemRowPath,
  yearPath,
  monthPath,
} from '../lib/spinePaths.js'
import { DAY } from '../lib/formatDate.js'

// A month that opens its journal is a whole column (the plot's height, 64px),
// not the painted bar: a one-finish month's bar is 13px tall. Its count is
// drawn at rest, since a touch screen has no hover (#666).
const MONTH_LINK =
  'group/bar relative flex h-full min-h-11 flex-[1_1_0] items-end rounded-t-[2px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground'
const MONTH_FILL =
  'relative block h-[calc(var(--share)*100%)] min-h-[2px] w-full rounded-t-[2px] bg-chart-1 group-hover/bar:brightness-90'
const COUNT_SHOWN = BAR_COUNT_FIGURE.replace('opacity-0', 'opacity-100')
// The month letters under an active month read as links.
const AXIS_ACTIVE = 'font-semibold text-accent-text underline'

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

// A year in the nav is a chip, 44px tall on a phone.
const chip = cn(buttonVariants({ variant: 'chip', size: 'chip' }), PHONE_TARGET)

function shortDate(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number)
  return DAY.format(new Date(Date.UTC(year, month - 1, day)))
}

function plural(count, word, many = `${word}s`) {
  return `${count} ${count === 1 ? word : many}`
}

// A tab panel reads at the page's own text size, and shows its focus.
const PANEL =
  'text-[length:inherit] leading-[inherit] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring'

/** A year's comic reads as the Library Card takes them. */
function cardComics({ issues, books, rows }) {
  const latest = rows
    .slice(0, 3)
    .map((row) => ({ title: readLabel(row), cover_url: row.cover_url }))
  return { issues, books, latest }
}

/**
 * The comics snapshot body: `undefined` until the read settles, `null` when
 * there is none. Snapshot only, so the page makes no new API call.
 */
function useComicsSnapshot() {
  const [body, setBody] = useState(undefined)
  useEffect(() => {
    let current = true
    readSnapshot('comics').then((read) => {
      if (current) setBody(read)
    })
    return () => {
      current = false
    }
  }, [])
  return body
}

/** One type's tab: its name and how many rows the year has of it. */
function TypeTab({ value, label, count, year }) {
  return (
    <TabsTrigger value={value} className="min-h-11">
      {label}{' '}
      <span aria-hidden="true" className="font-mono text-xs">
        {count}
      </span>
      <span className="sr-only">
        , {count} in {year}
      </span>
    </TabsTrigger>
  )
}

/** /spine/year: this calendar year's page. */
export function CurrentYear() {
  return <Navigate to={yearPath(ownerYear())} replace />
}

/**
 * A year on the shelf. Games: the numbers, the months, the genres, how my
 * ratings compare with IGDB's community, and a diary of every finish, from the
 * public items (snapshot first, then live). Comics: the numbers, the months
 * and every dated read, from the comics snapshot. Each type gets a tab when the
 * year has both, so the page shows nothing the shelf does not.
 */
export default function YearInReview() {
  const { year: param } = useParams()
  const valid = /^\d{4}$/.test(param ?? '')
  const year = Number(param)
  const { data, failed, retry } = useSnapshotThenLive('items')
  const comicsBody = useComicsSnapshot()
  // The year is drawn once both reads have settled, so a tab row never pushes
  // content down. It then stays drawn: a retry clears `failed` while there may
  // still be no items.
  const settled = comicsBody !== undefined && (!!data || failed)
  const [drawn, setDrawn] = useState(false)
  if (settled && !drawn) setDrawn(true)
  const ready = settled || drawn
  // Hooks run before the not-found return below; an invalid year asks for
  // nothing.
  const diary = usePublicDiaryState(valid ? year : null)
  const played = diary.sessions
  const daysPlayed = new Set(played.map((row) => row.played_on)).size
  const playedMonths = new Set(played.map((row) => isoMonth(row.played_on)))
  usePageTitle(valid ? `${year} in review · ${spine.name}` : null)

  if (!valid) return <NotFound />

  const items = Array.isArray(data) ? data : []
  const review = yearInReview(items, year)
  const highlights = yearHighlights(items, year)
  const reads = readsOf(comicsBody)
  const comics = yearReads(reads, year)
  const years = [...new Set([...finishYears(items), ...readYears(reads)])].sort(
    (a, b) => b - a,
  )
  const hasGames = review.count > 0
  const hasComics = comics.rows.length > 0
  const most = Math.max(...review.byMonth, 1)
  const { versusCommunity: versus } = review

  const gamesContent = hasGames && (
    <>
      <div className="year-numbers mt-5">
        <StatTiles>
          <StatTile label="Finished" value={review.count} />
          {review.averageRating != null && (
            <StatTile
              label="Average rating"
              value={<Rating rating={review.averageRating} size="large" />}
            />
          )}
          {review.timedCount > 0 && (
            <StatTile
              label={`Hours to beat${
                review.timedCount < review.count
                  ? ` (${review.timedCount} of ${review.count})`
                  : ''
              }`}
              value={review.hours}
            />
          )}
          {daysPlayed > 0 && (
            <StatTile label="Days played" value={daysPlayed} />
          )}
          {review.favourites.length > 0 && (
            <StatTile label="Favorites" value={review.favourites.length} />
          )}
        </StatTiles>
      </div>

      <section aria-labelledby="year-highlights" className="year-highlights">
        <h2 id="year-highlights" className={SECTION_H2}>
          Highlights
        </h2>
        <h3 className={cx(DETAIL_SUB_HEAD, 'mt-4')}>Top finishes</h3>
        <ol className={cx('year-top', DIARY)}>
          {highlights.topFinishes.map((item) => (
            <li
              key={item.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b border-line-card pb-2 max-[700px]:[&_a]:inline-flex max-[700px]:[&_a]:min-h-11 max-[700px]:[&_a]:items-center"
            >
              <Link to={itemPath(item)}>{item.title}</Link>
              <Rating rating={item.rating} />
            </li>
          ))}
        </ol>
        {highlights.favouriteTags.length > 0 && (
          <>
            <h3 className={cx(DETAIL_SUB_HEAD, 'mt-4')}>Favorite tags</h3>
            <ul className="year-tags m-0 flex list-none flex-wrap gap-2 p-0">
              {highlights.favouriteTags.map((tag) => (
                <li
                  key={tag.key}
                  className="rounded-full border border-line-card px-3 py-1 text-sm text-foreground"
                >
                  {tag.label}
                  <span aria-hidden="true" className="text-muted-foreground">
                    {' '}
                    ×{tag.count}
                  </span>
                  <span className="sr-only">
                    {' '}
                    in {plural(tag.count, 'finish', 'finishes')}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {highlights.biggest && (
          <>
            <h3 className={cx(DETAIL_SUB_HEAD, 'mt-4')}>Biggest game</h3>
            <p className="prose">
              <Link to={itemPath(highlights.biggest)}>
                {highlights.biggest.title}
              </Link>
              : about {highlights.biggest.time_to_beat_hours}{' '}
              {highlights.biggest.time_to_beat_hours === 1 ? 'hour' : 'hours'}{' '}
              to beat, by IGDB&rsquo;s estimate.
            </p>
          </>
        )}
        {highlights.takes.length > 0 && (
          <>
            <h3 className={cx(DETAIL_SUB_HEAD, 'mt-4')}>My takes</h3>
            <ul className="year-takes m-0 grid max-w-[45rem] list-none gap-2 p-0">
              {highlights.takes.map((item) => (
                <li key={item.id}>
                  <Link to={itemPath(item)}>{item.title}</Link>: &ldquo;
                  {item.take}&rdquo;
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* Two columns at desktop widths: the months and the finishes
              beside the genres and the crowd; one column below that. */}
      <div className={cx('year-columns', YEAR_COLUMNS)}>
        <div>
          <section aria-labelledby="year-months">
            <h2 id="year-months" className={SECTION_H2}>
              By month
            </h2>
            <div className={cx('bar-column year-months', BAR_COLUMN)}>
              <div className={cx('month-bars mt-5', BARS, BARS_BASELINE)}>
                {review.byMonth.map((count, index) => {
                  const month = `${year}-${String(index + 1).padStart(2, '0')}`
                  const label = `${MONTHS[index]} ${year}: ${count} finished${
                    playedMonths.has(month) ? ', played' : ''
                  }`
                  const bar = {
                    className: cx('month-bar', BAR),
                    'aria-label': label,
                    title: label,
                    style: { '--share': count / most },
                  }
                  const open = count > 0 || playedMonths.has(month)
                  const figure = (
                    <span
                      className={cx(
                        'rating-bar-count',
                        open && count > 0 ? COUNT_SHOWN : BAR_COUNT_FIGURE,
                      )}
                    >
                      {count}
                    </span>
                  )
                  // A month with a finish or a session opens its journal
                  // page; an empty one stays a plain mark.
                  return open ? (
                    <Link
                      key={month}
                      to={monthPath(month)}
                      aria-label={label}
                      title={label}
                      style={bar.style}
                      className={cx('month-bar', MONTH_LINK)}
                    >
                      <span className={cx('month-bar-fill', MONTH_FILL)}>
                        {figure}
                      </span>
                    </Link>
                  ) : (
                    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the bar is focusable by design so a keyboard user reaches its value; its aria-label carries it (Games.test.jsx pins this)
                    <span key={month} role="img" tabIndex={0} {...bar}>
                      {figure}
                    </span>
                  )
                })}
              </div>
              <div
                className={cx(
                  'bar-axis bar-axis-months',
                  BAR_AXIS,
                  BAR_AXIS_MONTHS,
                  BAR_AXIS_CAPPED,
                )}
                aria-hidden="true"
              >
                {MONTHS.map((month, index) => (
                  <span
                    key={month}
                    className={
                      review.byMonth[index] > 0 ||
                      playedMonths.has(
                        `${year}-${String(index + 1).padStart(2, '0')}`,
                      )
                        ? AXIS_ACTIVE
                        : undefined
                    }
                  >
                    {month[0]}
                  </span>
                ))}
              </div>
            </div>
          </section>

          <section aria-labelledby="year-diary">
            <h2 id="year-diary" className={SECTION_H2}>
              Finishes
            </h2>
            <ol className={cx('year-diary', DIARY)}>
              {[...review.finished].reverse().map((item) => (
                <li key={item.finish_key ?? item.id} className={DIARY_ROW}>
                  <time dateTime={item.finished_at}>
                    {shortDate(item.finished_at)}
                  </time>
                  <span className="year-diary-title flex items-center gap-3">
                    <span className="year-diary-cover w-9 flex-none">
                      <CoverImage src={item.cover_url} type={item.type} />
                    </span>
                    <span>
                      <Link to={itemPath(item)}>{item.title}</Link>
                      {item.again && <AgainTag />}
                    </span>
                  </span>
                  <Rating rating={item.rating} />
                </li>
              ))}
            </ol>
          </section>
        </div>
        {(review.topGenres.length > 0 || versus.compared > 0) && (
          <div>
            {review.topGenres.length > 0 && (
              <section aria-labelledby="year-genres">
                <h2 id="year-genres" className={SECTION_H2}>
                  Most played genres
                </h2>
                <BarList
                  label="Most played genres"
                  rows={review.topGenres.map(({ genre, count }) => ({
                    value: genre,
                    count,
                  }))}
                />
              </section>
            )}

            {versus.compared > 0 && (
              <section aria-labelledby="year-versus">
                <h2 id="year-versus" className={SECTION_H2}>
                  Against the crowd
                </h2>
                <p className="prose">
                  Of {plural(versus.compared, 'rated finish', 'rated finishes')}{' '}
                  with an IGDB community score, I went higher than the crowd on{' '}
                  {versus.higher} and lower on {versus.lower}.
                  {versus.furthest && versus.furthest.gap !== 0 && (
                    <>
                      {' '}
                      Biggest gap:{' '}
                      <Link to={itemPath(versus.furthest.item)}>
                        {versus.furthest.item.title}
                      </Link>
                      . I gave it{' '}
                      <Rating rating={versus.furthest.item.rating} />; the
                      community gave it{' '}
                      <span className="year-community whitespace-nowrap text-foreground">
                        {Math.round(versus.furthest.item.community_score)} / 100
                      </span>
                      .
                    </>
                  )}
                </p>
              </section>
            )}
          </div>
        )}
      </div>

      {review.favourites.length > 0 && (
        <section aria-labelledby="year-favourites">
          <h2 id="year-favourites" className={SECTION_H2}>
            Favorites
          </h2>
          <PosterGrid
            items={review.favourites}
            size="compact"
            renderCard={(item) => (
              <PosterCard item={item} to={itemPath(item)} />
            )}
          />
        </section>
      )}
    </>
  )
  const comicsContent = hasComics && (
    <YearComics
      year={year}
      comics={comics}
      undated={undatedCount(comicsBody)}
      months={MONTHS}
      formatDay={shortDate}
    />
  )
  const playedContent = (
    <>
      {diary.failed && (
        <LoadState failed message={DIARY_FAILED} onRetry={diary.retry} />
      )}

      {played.length > 0 && (
        <section aria-labelledby="year-played">
          <h2 id="year-played" className={SECTION_H2}>
            Played
          </h2>
          <p className="muted text-muted-foreground">
            {daysPlayed} {daysPlayed === 1 ? 'day' : 'days'} with a session
            logged.
          </p>
          <ol className={cx('year-diary', DIARY)}>
            {played.map((row, index) => (
              <li
                key={`${row.item_id}-${row.played_on}-${index}`}
                className={DIARY_ROW}
              >
                <time dateTime={row.played_on}>{shortDate(row.played_on)}</time>
                <Link to={itemRowPath(row)}>{row.title}</Link>
                {row.minutes != null && (
                  <span className="muted">{row.minutes} min</span>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  )

  return (
    <section className={cx('year-review', PAGE_WRAP)}>
      <SpineHeader />
      <PageHeader
        title={`${year} in review`}
        className="mt-5 [&_h1]:[overflow-wrap:anywhere]"
        actions={
          // Needs both reads, so a card never leaves a type out.
          ready &&
          !!data &&
          (hasGames || hasComics) && (
            <SaveCardButton
              fileName={libraryCard.yearFile(year)}
              draw={(mod) =>
                mod.renderYearCard({
                  year,
                  count: review.count,
                  averageRating: review.averageRating,
                  topFinishes: highlights.topFinishes,
                  favouriteTags: highlights.favouriteTags,
                  ...(hasComics && { comics: cardComics(comics) }),
                })
              }
            />
          )
        }
      />

      {/* Shown whenever another year has anything: in January the redirect
          lands on a year with nothing yet, and the way back is this nav. */}
      {ready && years.some((other) => other !== year) && (
        <nav className="year-nav mt-2 flex flex-wrap gap-2" aria-label="Years">
          {years.map((other) =>
            other === year ? (
              <span
                key={other}
                aria-current="page"
                className={cn(chip, YEAR_CHIP)}
              >
                {other}
              </span>
            ) : (
              <Link key={other} to={yearPath(other)} className={chip}>
                {other}
              </Link>
            ),
          )}
        </nav>
      )}

      <LoadState
        loading={!ready || (!data && !failed)}
        failed={failed}
        stale={!!data}
        onRetry={retry}
      />

      {ready && data && !hasGames && !hasComics && (
        <p className="muted text-muted-foreground">
          {Array.isArray(comicsBody?.reads)
            ? `Nothing finished or read in ${year} yet.`
            : `Nothing finished in ${year} yet.`}{' '}
          {years.length > 0 ? (
            <Link to={yearPath(years[0])}>See {years[0]}</Link>
          ) : (
            <Link to={spine.path}>Back to the shelf</Link>
          )}
          .
        </p>
      )}

      {ready && hasGames && hasComics && (
        // Keyed by year, so another year opens on Games again.
        <Tabs key={year} defaultValue="games" className="mt-5 gap-0">
          <TabsList activateOnFocus aria-label={`${year} by type`}>
            <TypeTab
              value="games"
              label="Games"
              count={review.count}
              year={year}
            />
            <TypeTab
              value="comics"
              label="Comics"
              count={comics.rows.length}
              year={year}
            />
          </TabsList>
          <TabsContent value="games" className={PANEL}>
            {gamesContent}
            {playedContent}
          </TabsContent>
          <TabsContent value="comics" className={PANEL}>
            {comicsContent}
          </TabsContent>
        </Tabs>
      )}

      {ready && !(hasGames && hasComics) && (
        <>
          {hasGames && gamesContent}
          {hasComics && comicsContent}
          {playedContent}
        </>
      )}
    </section>
  )
}
