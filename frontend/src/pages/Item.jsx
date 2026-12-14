import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  CLAMP_6,
  ITEM_TILE_FIGURE,
  ITEM_TTB,
} from '../components/sharedClasses.js'
import {
  Link,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import { useCanonicalKey } from '../lib/useCanonicalKey.js'
import { spine } from '../content/spine.js'
import { gameSheet } from '../content/gameSheet.js'
import { platformsLabel } from '../content/tags.js'
import { itemTagGroups } from '../lib/tags.js'
import LoadState from '../components/LoadState.jsx'
import { ShelfTrail } from '../components/ShelfByline.jsx'
import PageHeader from '../components/PageHeader.jsx'
import RecordCard from '../components/RecordCard.jsx'
import RecordHeader from '../components/RecordHeader.jsx'
import SaveCardButton from '../components/SaveCardButton.jsx'
import { libraryCard } from '../content/libraryCard.js'
import FactsRail, { FACTS_PANEL } from '../components/FactsRail.jsx'
import ActivityPanel from '../components/ActivityPanel.jsx'
import OnTheseLists from '../components/OnTheseLists.jsx'
import GameNeighbours, {
  NEIGHBOURS_HEIGHT,
} from '../components/GameNeighbours.jsx'
import {
  linkableChips,
  neighboursOf,
  useListWalk,
  platformLink,
  tagLink,
  useGridGames,
} from '../lib/gameShelf.js'
import {
  describeFrom,
  fromCrumb,
  isListFrom,
  readFrom,
  sanitizeFrom,
} from '../lib/shelfFrom.js'
import { releaseFact } from '../lib/recordFacts.js'
import StatusMark from '../components/StatusMark.jsx'
import { badgeVariants } from '../components/ui/badge-variants.js'
import { buttonVariants } from '../components/ui/button-variants.js'
import {
  CAPTION,
  CHIP_GROUPS,
  CHIP_GROW,
  DETAIL_BELOW,
  DETAIL_COVER,
  DETAIL_HEAD,
  DETAIL_HEADING,
  ITEM_PLAYTHROUGHS,
  DETAIL_PANEL,
  DETAIL_PANEL_HEAD,
  PHONE_TARGET,
  PLAYTHROUGHS_NOTE,
  SECTION_H2,
  SOURCE_LINE,
  PAGE_WRAP,
} from '../components/detailClasses.js'
import { SKELETON_BLOCK, SKELETON_COVER } from '../components/shelfClasses.js'
import { cx } from '../lib/cx.js'
import CoverImage from '../components/CoverImage.jsx'
import {
  ITEM_CARD_TOP,
  SERIES_PILL_OK,
  SERIES_PILL_PLAIN,
} from '../components/comicClasses.js'
import BookWall from '../components/BookWall.jsx'
import CoverWall from '../components/CoverWall.jsx'
import SingleBookCard from '../components/SingleBookCard.jsx'
import RunBox from '../components/RunBox.jsx'
import RunLanes, { RunKey } from '../components/RunLanes.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PlaythroughTable from '../components/PlaythroughTable.jsx'
import Rating from '../components/Rating.jsx'
import { apiFetch } from '../lib/api.js'
import { expandRanges, shortDate } from '../lib/comics.js'
import { titleKind } from '../lib/titleKind.js'
import { restoreSeries, setMark, toggleSkip } from '../lib/comicEdits.js'
import {
  laneSpans,
  lanesLabel,
  runModel,
  runSentence,
} from '../lib/comicRun.js'
import { readSnapshot } from '../lib/snapshot.js'
import { adminItemPath, runWords, STATUS_LABEL } from '../lib/shelf.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import NotFound from './NotFound.jsx'
import { isItemId, itemKey, itemPath } from '../lib/spinePaths.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import { SAVED_NOT_REFRESHED, WAKING } from '../content/status.js'
import { useElapsed } from '../lib/useElapsed.js'
import { SLOW_LOAD_AFTER_S } from '../lib/waits.js'
import { useRefreshAfterWrite } from '../lib/useRefreshAfterWrite.js'
import {
  MONTH_YEAR as SHORT_MONTH_YEAR,
  MONTH_YEAR_LONG as MONTH_YEAR,
  DAY_YEAR as DAY,
} from '../lib/formatDate.js'
import EmptyState from '../components/EmptyState.jsx'
import { LOAD_STATE } from '../components/sharedClasses.js'

const COMICS = spine.comics
const SERIES = COMICS.series
const BOOKS = COMICS.books
const ITEM = spine.item
const COMIC_VINE = 'https://comicvine.gamespot.com/'

/** A "YYYY-MM-DD" column value as a UTC date, so no day shifts by zone. */
function parseDate(value) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

/**
 * A snapshot description as plain text.
 *
 * Comic Vine descriptions arrive as HTML. Parsing into an inert document and
 * reading its text drops the markup without ever rendering it; nothing here
 * is inserted as HTML.
 */
function plainText(value) {
  if (!value.includes('<')) return value
  const document = new DOMParser().parseFromString(value, 'text/html')
  return (document.body.textContent ?? '').trim()
}

/** "once", "twice", "3 times". */
function timesWord(count) {
  if (count === 1) return 'once'
  if (count === 2) return 'twice'
  return `${count} times`
}

/**
 * The hero's status line; comics in comic words.
 *
 * "Finished · June 2026", "Finished twice · last Oct 2026", "Paused · since
 * Aug 2026", "Playing · since Oct 24, 2026". A replay in progress says
 * "again" instead of a date: the public `started_at` is the first run's.
 */
function statusInWords(item) {
  const labels = item.type === 'comic' ? COMICS.status : STATUS_LABEL
  const label =
    item.type === 'comic' && item.comic?.caught_up
      ? COMICS.caughtUp
      : (labels[item.status] ?? item.status)
  const times = item.times_completed ?? 0
  if (item.status === 'finished' && item.finished_at) {
    const when = parseDate(item.finished_at)
    return times > 1
      ? `${label} ${timesWord(times)} · last ${SHORT_MONTH_YEAR.format(when)}`
      : `${label} · ${MONTH_YEAR.format(when)}`
  }
  if (item.status === 'paused' && item.paused_on) {
    return `${label} · since ${SHORT_MONTH_YEAR.format(parseDate(item.paused_on))}`
  }
  if (item.status === 'active') {
    if (times > 0) return `${label} again`
    // The open run's start: after Try again, not the abandoned run's.
    const since = item.playing_since ?? item.started_at
    if (since) return `${label} · since ${DAY.format(parseDate(since))}`
  }
  return label
}

/**
 * The Played tile's muted line: "Last Oct 19, 2026 · first Mar 2024" over
 * the dated finishes, "Playing again" while a replay is open, or the date
 * range when nothing was finished.
 */
function playedLine(item) {
  const times = item.times_completed ?? 0
  const finishes = item.finishes ?? []
  if (times > 0 && (item.status === 'active' || item.status === 'paused')) {
    const verb =
      item.status === 'paused'
        ? `${runWords(item.type).replay} paused`
        : runWords(item.type).again
    const last = item.finished_at
      ? ` · last finished ${DAY.format(parseDate(item.finished_at))}`
      : ''
    return `${verb}${last}`
  }
  if (finishes.length > 1) {
    const first = SHORT_MONTH_YEAR.format(parseDate(finishes[0]))
    const last = DAY.format(parseDate(finishes[finishes.length - 1]))
    return `Last ${last} · first ${first}`
  }
  return playedRange(item)
}

/** Dates played as "Jan 2, 2026 → Jun 12, 2026", or whichever end exists. */
function playedRange(item) {
  const ends = [item.started_at, item.finished_at]
  if (!ends.some(Boolean)) return null
  return ends.map((end) => (end ? DAY.format(parseDate(end)) : '…')).join(' → ')
}

const FORMAT_LABEL = {
  game_card: 'Full game on cartridge',
  game_key_card: 'Game-Key Card',
  code_in_box: 'Code in a box',
  disc: 'Disc',
}

const COMPLETENESS_LABEL = {
  loose: 'Loose',
  boxed: 'Boxed',
  cib: 'Complete in box',
  sealed: 'Sealed',
}

/**
 * The format in words, or null.
 *
 * A Switch 2 copy with no recorded format says so: it may be a Game-Key
 * Card, so silence would read as a cartridge. Elsewhere no format means
 * nothing to say.
 */
function formatText(item) {
  if (item.physical_format) return FORMAT_LABEL[item.physical_format] ?? null
  return item.platform === 'Nintendo Switch 2' ? 'Format not recorded' : null
}

/**
 * The owner's copy as a Facts row: a different kind of fact from the genre
 * chips -- this copy, not the game -- so it is kept out of them.
 *
 * @returns {{label: string, value: string}|null} "My copy" with "Nintendo
 *   Switch 2 · Full game on cartridge · Complete in box", "Want list" with
 *   "Wanted for …" / "On my want list" for the want list, or null when
 *   nothing about the copy is known.
 */
function copyFact(item) {
  if (item.wanted) {
    return {
      label: 'Want list',
      value: item.platform ? `Wanted for ${item.platform}` : 'On my want list',
    }
  }
  const parts = [
    item.platform,
    formatText(item),
    COMPLETENESS_LABEL[item.completeness],
  ].filter(Boolean)
  return parts.length > 0
    ? { label: 'My copy', value: parts.join(' · ') }
    : null
}

/** Hours as a tile figure, or null when IGDB has none. */
function hours(value) {
  return value == null ? null : `${Math.round(value)} h`
}

/** Main story and To complete as labelled figures; a missing one is omitted. */
function timeToBeatFigures(timeToBeat) {
  if (!timeToBeat) return []
  const main = hours(timeToBeat.normally)
  const full = hours(timeToBeat.completely)
  return [
    main && [ITEM.mainStory, `≈ ${main}`],
    full && [ITEM.toComplete, full],
  ].filter(Boolean)
}

/**
 * My rating always; the community, length and play history only with the
 * detail response, which the snapshot preview does not have.
 */
function Tiles({ item, detail }) {
  const played = playedLine(item)
  const showPlayed = item.times_completed > 0 || played
  const timeToBeat = timeToBeatFigures(item.time_to_beat)
  return (
    <StatTiles figures>
      <StatTile label="My rating">
        {item.rating ? (
          <>
            <Rating rating={item.rating} size="large" />
            <span className="muted" aria-hidden="true">
              {ITEM.outOfTen}
            </span>
          </>
        ) : (
          <span className="muted">Not rated</span>
        )}
      </StatTile>
      {detail && item.community_score != null && (
        <StatTile label="Community">
          <span className={`item-tile-figure ${ITEM_TILE_FIGURE}`}>
            {Math.round(item.community_score)} / 100
          </span>
          {item.community_votes != null && (
            <span className="muted">{item.community_votes} votes</span>
          )}
        </StatTile>
      )}
      {detail && timeToBeat.length > 0 && (
        <StatTile label="Time to beat">
          {timeToBeat.map(([label, figure]) => (
            <span className={`item-ttb ${ITEM_TTB}`} key={label}>
              <span className="muted">{label}</span>
              <span className={`item-tile-figure ${ITEM_TILE_FIGURE}`}>
                {figure}
              </span>
            </span>
          ))}
        </StatTile>
      )}
      {detail && showPlayed && (
        <StatTile label={runWords(item.type).tile}>
          {item.times_completed > 0 && (
            <span className={`item-tile-figure ${ITEM_TILE_FIGURE}`}>
              Finished{' '}
              {item.times_completed === 1
                ? 'once'
                : `${item.times_completed} times`}
            </span>
          )}
          {played && <span className="muted">{played}</span>}
        </StatTile>
      )}
    </StatTiles>
  )
}

/**
 * The trail above the title: My Shelf / Games or Comics / the title, the same
 * pattern for a game and a comic (#474), as the comic issue pages use.
 *
 * @param {string|null} title - Null while nothing is known yet.
 * @param {boolean} comic
 * @param {string} [from] - A valid `from` value; the Games crumb carries it.
 * @param {string|null} [listTitle] - The walked list's title, once loaded.
 */
function itemTrail(title, comic, from = '', listTitle = null) {
  const trail = [{ label: spine.name, to: spine.path }]
  // One pattern for every kind: My Shelf / Games or Comics / the title.
  const tab = comic ? spine.tabs.comics : spine.tabs.games
  // The Games crumb returns to the list the game was opened from.
  trail.push(
    comic
      ? { label: tab.label, to: from ? `${tab.to}?${from}` : tab.to }
      : fromCrumb(from, listTitle),
  )
  if (title) trail.push({ label: title })
  return trail
}

/** "Comic · Image · 2012 – ongoing": the series page's line above the title. */
function comicKicker(item) {
  const publisher = item.comic?.publisher ?? item.creator
  const year = item.year
    ? `${item.year}${item.comic?.ongoing ? ` – ${SERIES.ongoing}` : ''}`
    : null
  return [SERIES.kicker, publisher, year].filter(Boolean).join(' · ')
}

/** A comic's run model from the public detail. Skips are never public. */
function publicRun(item) {
  const comic = item.comic
  return runModel({
    singles: comic.owned_text,
    editions: comic.editions,
    readTo: comic.read_to,
    released: comic.released,
    ongoing: comic.ongoing,
    nextIssue: comic.next_issue?.store_date ? comic.next_issue : null,
    wanted: item.wanted,
  })
}

/** "58 of 72+" and its pill, then the format and the "as of" note. */
function ComicSummary({ comic, model, issues }) {
  // A title of books has no run to count: the Books wall says what is owned.
  const held = issues && model.held > 0
  const pill =
    model.state === 'gaps'
      ? SERIES.pill.gaps(model.missing)
      : SERIES.pill[model.state]
  // "As of" only for an ongoing series: an ended one cannot drift. Whether
  // the owner follows it is private and not in the public body (#301).
  const asOf =
    comic.ongoing && comic.as_of
      ? SERIES.asOf(SHORT_MONTH_YEAR.format(parseDate(comic.as_of)))
      : null
  const notes = [
    COMICS.formats[comic.shelf_format],
    comic.issue_count ? SERIES.issueCount(comic.issue_count) : null,
    asOf,
  ].filter(Boolean)
  // With nothing recorded there is no count to give, only the notes.
  if (!held && notes.length === 0) return null
  return (
    <p className="comic-sum mt-3 mb-0 text-[1rem] text-foreground [&_b]:font-semibold [&_b]:tabular-nums">
      {held && (
        <>
          <b>{SERIES.count(model.held, model.released, model.ongoing)}</b>{' '}
          <span
            className={`series-pill ${model.state === 'gaps' ? SERIES_PILL_PLAIN : SERIES_PILL_OK}`}
            data-ok={model.state === 'gaps' ? undefined : ''}
          >
            {pill}
          </span>
        </>
      )}
      {notes.length > 0 && (
        <span className="muted text-muted-foreground">
          {held ? ' · ' : ''}
          {notes.join(' · ')}
        </span>
      )}
    </p>
  )
}

/**
 * What's next, in the order a reader asks: what to read, what to buy, what
 * to wait for. Next out shows only when the API returns a dated issue. A
 * want or a run with no issues recorded says so in a dashed box instead.
 */
function WhatsNext({ model }) {
  if (model.state === 'want') {
    return (
      <div className={cx('comic-hero-next', DETAIL_BELOW)}>
        <EmptyState title={SERIES.empty.want(model.released, model.ongoing)} />
      </div>
    )
  }
  if (model.state === 'unrecorded') {
    return (
      <div className={cx('comic-hero-next', DETAIL_BELOW)}>
        <EmptyState title={SERIES.empty.unrecorded} />
      </div>
    )
  }
  const N = SERIES.next
  const tiles = []
  if (model.readNext) {
    tiles.push([
      N.toRead,
      `#${model.readNext.n}`,
      model.readNext.edition
        ? N.inEdition(model.readNext.edition.label)
        : N.unread(model.unread),
    ])
  } else {
    tiles.push([
      N.reading,
      N.allRead,
      model.readTo ? N.through(model.readTo) : null,
    ])
  }
  if (model.firstGap) {
    tiles.push([N.gap, `#${model.firstGap.n}`, N.missing(model.missing)])
  } else {
    tiles.push([
      N.run,
      SERIES.pill[model.state],
      SERIES.count(model.held, model.released, model.ongoing),
    ])
  }
  if (model.nextIssue) {
    tiles.push([
      N.out,
      `#${model.nextIssue.number}`,
      shortDate(model.nextIssue.store_date),
    ])
  }
  return (
    <section
      className={cx(
        'comic-hero-next comic-next grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2 max-[700px]:grid-cols-1',
        DETAIL_BELOW,
      )}
      aria-label={N.label}
    >
      {tiles.map(([label, value, note]) => (
        <RecordCard key={label} label={label}>
          <div className="px-3 py-2">
            <b className="block text-[1rem] font-semibold text-foreground">
              {value}
            </b>
            {note && (
              <small className="block text-xs text-muted-foreground">
                {note}
              </small>
            )}
          </div>
        </RecordCard>
      ))}
    </section>
  )
}

/**
 * The run card, the cover wall, the editions and About: the comic's cards,
 * in that order, the same ones the admin comic page shows minus its edit
 * controls and private fields.
 *
 * The run card draws the lanes (the overview) above the box (the detail),
 * except for a run of 12 issues or fewer, where the cells already show
 * everything; the sentence under it is the text equivalent. The wall
 * replaces the box whenever the series has issue rows, and draws even with
 * nothing owned (Show: Missing is the store list). Signed in, each cover
 * on it is a button (`onMark`).
 */
function ComicCards({
  comic,
  detail,
  model,
  description,
  wall,
  skipped,
  series,
  onMark,
}) {
  const kind = titleKind(comic)
  const withBooks = kind !== 'run'
  const withIssues = kind === 'run' || kind === 'both'
  const spans = laneSpans(model)
  // The wall draws for a series with issue rows, anything released, or
  // anything held: the owner marks books on it, so it can't wait for rows.
  const hasWall =
    Boolean(wall) &&
    (wall.issues.length > 0 || comic.released > 0 || model.held > 0)
  return (
    <>
      {kind === 'single_book' && (
        <SingleBookCard comic={comic} series={series} />
      )}
      {(kind === 'book_line' || kind === 'both') && (
        <BookWall comic={comic} series={series} />
      )}

      {withIssues && model.held > 0 && (
        <section
          className={cx('item-card', ITEM_CARD_TOP, DETAIL_PANEL)}
          aria-labelledby="item-run"
        >
          <h2 id="item-run" className={DETAIL_PANEL_HEAD}>
            {kind === 'both' ? BOOKS.issues : SERIES.runCard}
          </h2>
          {!spans.short && (
            <>
              <RunLanes spans={spans} label={lanesLabel(model)} />
              {!hasWall && (
                <p
                  className={cx(
                    'comic-box-kicker mt-4 mb-2 uppercase',
                    CAPTION,
                  )}
                >
                  {SERIES.inTheBox}
                </p>
              )}
            </>
          )}
          {!hasWall && (
            <>
              <RunBox model={model} mode="public" />
              <RunKey variant="box" />
            </>
          )}
          <p className="comic-sentence muted mt-3 mb-0 text-sm text-muted-foreground">
            {runSentence(model)}
          </p>
        </section>
      )}

      {withIssues && hasWall && (
        <CoverWall
          title={kind === 'both' ? BOOKS.issuesWall : undefined}
          wall={wall}
          detail={detail}
          series={series}
          skipped={skipped ?? undefined}
          onMark={onMark}
        />
      )}

      {!withBooks && comic.editions.length > 0 && (
        <section
          className={cx('item-card', ITEM_CARD_TOP, DETAIL_PANEL)}
          aria-labelledby="item-editions"
        >
          <h2 id="item-editions" className={DETAIL_PANEL_HEAD}>
            {SERIES.editions}
          </h2>
          <ul className="item-editions m-0 grid list-none gap-2 p-0">
            {comic.editions.map((edition) => (
              <li
                key={`${edition.kind}-${edition.label}-${edition.from_issue}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
              >
                <span className={cx('item-edition-kind', CAPTION)}>
                  {edition.kind}
                </span>
                <b>{edition.label}</b>
                <span className="muted text-muted-foreground">
                  {SERIES.collects(edition.from_issue, edition.to_issue)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {description && (
        <section
          className={cx('item-card', ITEM_CARD_TOP, DETAIL_PANEL)}
          aria-labelledby="item-about"
        >
          <h2 id="item-about" className={DETAIL_PANEL_HEAD}>
            {SERIES.about}
          </h2>
          <p className="item-description m-0 mb-1 max-w-[min(45rem,68ch)]">
            {description}
          </p>
          <p className={cx('item-card-source muted mt-3 mb-0', SOURCE_LINE)}>
            {SERIES.from} <a href={COMIC_VINE}>{COMICS.attribution.label}</a>
          </p>
        </section>
      )}

      <p className={cx('item-attribution muted mt-5 mb-0', SOURCE_LINE)}>
        {COMICS.attribution.before}{' '}
        <a href={COMIC_VINE}>{COMICS.attribution.label}</a>
        {COMICS.attribution.after}
      </p>
    </>
  )
}

/**
 * "More from this shelf" is at most eight record cards: two columns on a
 * phone, four from 701px, so eight fill two rows and a title wraps in a
 * column wide enough to read it (#704).
 */
const SIMILAR_GRID =
  'm-0 grid list-none grid-cols-2 gap-(--grid-gap) p-0 min-[701px]:grid-cols-4'

/**
 * The description, clamped to six lines. "More" shows only when the clamp
 * hides something (measured on layout and when the box resizes), or while
 * expanded so "Less" stays reachable. On a phone the button is 44px tall.
 */
function Description({ text, expanded, onToggle }) {
  const ref = useRef(null)
  const [overflows, setOverflows] = useState(false)

  useLayoutEffect(() => {
    const node = ref.current
    // Expanded, nothing is clamped to measure; the last answer stands.
    if (!node || expanded) return
    const measure = () => setOverflows(node.scrollHeight > node.clientHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, expanded])

  return (
    <div className="item-description-wrap mb-5 max-w-[min(45rem,68ch)]">
      <p
        ref={ref}
        className={
          expanded
            ? 'item-description m-0 mb-1'
            : `item-description clamp-6 ${CLAMP_6} m-0 mb-1`
        }
      >
        {text}
      </p>
      {(overflows || expanded) && (
        <button
          type="button"
          className={cx(
            buttonVariants({ variant: 'link', size: 'bare' }),
            '[@media(max-width:700px)]:inline-flex tap-phone [@media(max-width:700px)]:min-w-11 [@media(max-width:700px)]:items-center',
          )}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </div>
  )
}

/**
 * One public item: `/shelf/:id`.
 *
 * Keyed on the id so that following a "More from this shelf" card, which
 * reuses this route, starts from a clean load rather than the last item's
 * state.
 */
export default function Item() {
  const { id } = useParams()
  return <ItemPage key={id} itemKey={id} />
}

/**
 * The item page proper.
 *
 * Under /spine, so it may call the API, and it handles the cold start
 * the same way the shelf does. Both an unknown and a private id come back as
 * 404, and both render NotFound. The session comes from the layout's outlet
 * context; this page never asks the API who is signed in.
 */
function ItemPage({ itemKey: id }) {
  const { signedIn = false } = useOutletContext() ?? {}
  const [preview, setPreview] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const [runs, setRuns] = useState(null)
  // The owner's skipped issues, from the same row as the playthroughs.
  const [skipped, setSkipped] = useState(null)
  const [wall, setWall] = useState(null)

  const read = useLiveRead(
    async (signal) => {
      const response = await apiFetch(
        `/api/public/items/${encodeURIComponent(id)}`,
        { signal },
      )
      // 404: unknown or private. 422: the id is not even shaped like one
      // (/shelf/daily), so it can never name an item either.
      if (response.status === 404 || response.status === 422) {
        return { missing: true }
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    },
    [id],
  )
  const { failed, retry } = read
  const { refresh, tryAgain, afterWrite } = useRefreshAfterWrite(retry)
  const missing = read.data?.missing === true
  const loaded = missing ? null : read.data

  // The card-level fields from the build-time snapshot, painted while the
  // API wakes. The API stays authoritative: its 404 wins over a snapshot
  // taken before the item was unpublished.
  useEffect(() => {
    let cancelled = false
    readSnapshot('items').then((items) => {
      const match = items?.find((entry) => entry.id === id || entry.slug === id)
      if (!cancelled && match) setPreview(match)
    })
    return () => {
      cancelled = true
    }
  }, [id])

  // The owner's playthroughs and skips come from the admin read, which a
  // visitor cannot make; the public item carries only the dates. Quiet on
  // failure: the table is an aside, and the edit page is where it matters.
  // The owner's reads and writes are by id; the URL may carry the slug.
  const itemId = loaded?.id ?? (isItemId(id) ? id : (preview?.id ?? null))
  const fetchOwner = useCallback(async () => {
    if (!itemId) return null
    try {
      const response = await apiFetch(
        `/api/items/${encodeURIComponent(itemId)}`,
      )
      return response.ok ? await response.json() : null
    } catch {
      return null
    }
  }, [itemId])
  const applyOwner = useCallback((body) => {
    if (!body) return // The aside stays as it was.
    setRuns(body.playthroughs ?? null)
    setSkipped(new Set(expandRanges(body.issues_skipped)))
  }, [])
  const loadOwner = useCallback(
    async () => applyOwner(await fetchOwner()),
    [fetchOwner, applyOwner],
  )
  useEffect(() => {
    if (!signedIn) return undefined
    let cancelled = false
    fetchOwner().then((body) => {
      if (!cancelled) applyOwner(body)
    })
    return () => {
      cancelled = true
    }
  }, [signedIn, fetchOwner, applyOwner])

  // A comic's issue rows and editions, for the cover wall. Quiet on failure
  // (and while the series has no issue rows): the page draws without it.
  const comicReady = loaded?.type === 'comic'
  const fetchWall = useCallback(async () => {
    try {
      const response = await apiFetch(
        `/api/public/items/${encodeURIComponent(id)}/issues`,
      )
      const body = response.ok ? await response.json() : null
      return Array.isArray(body?.issues) ? body : null
    } catch {
      return null
    }
  }, [id])
  const loadWall = useCallback(async () => {
    // A failed background read keeps the last good wall, as applyOwner does.
    const body = await fetchWall()
    if (body) setWall(body)
  }, [fetchWall])
  useEffect(() => {
    if (!comicReady) return undefined
    let cancelled = false
    fetchWall().then((body) => {
      if (!cancelled) setWall(body)
    })
    return () => {
      cancelled = true
    }
  }, [comicReady, fetchWall])

  /**
   * Sets one book (a tap on a cover): the one mark route, then the public
   * detail, the wall and the owner's skips are read again, so every count on
   * the page follows. A refusal throws its own words to the wall's status line.
   */
  const markIssue = useCallback(
    async (n, state, undo = {}) => {
      const result = await setMark(itemId, n, state)
      // Undo puts back what the first tap moved, and a skip the tap cleared.
      if (undo.skip) await toggleSkip(itemId, n)
      if (undo.restore) await restoreSeries(itemId, undo.restore)
      await Promise.all([refresh(), loadWall(), loadOwner()])
      return result
    },
    [itemId, refresh, loadWall, loadOwner],
  )

  const staleLine = (
    <LoadState
      failed
      stale
      live={read.live}
      staleMessage={afterWrite ? SAVED_NOT_REFRESHED : undefined}
      onRetry={tryAgain}
    />
  )
  const shown = loaded ?? preview
  // Null on a 404, so NotFound's own title stands (see usePageTitle).
  usePageTitle(
    missing
      ? null
      : shown
        ? `${shown.title} · ${spine.name}`
        : `${spine.name} · Joey Haas`,
  )

  // An old /shelf/<uuid>/ link, or a stale key, becomes /shelf/<slug>/ (#479),
  // from the snapshot's slug when it has one, else the API's.
  useCanonicalKey(id, missing ? null : shown?.slug, itemPath)

  if (missing) return <NotFound />

  if (loaded) {
    return (
      <ItemView
        item={loaded}
        detail
        signedIn={signedIn}
        runs={signedIn ? runs : null}
        skipped={signedIn ? skipped : null}
        wall={wall}
        expanded={expanded}
        onToggleDescription={() => setExpanded((current) => !current)}
        onMark={signedIn ? markIssue : undefined}
        loadState={failed ? staleLine : null}
      />
    )
  }

  if (preview) {
    return (
      <ItemView
        item={preview}
        detail={false}
        signedIn={signedIn}
        loadState={failed ? staleLine : <DetailWait />}
      />
    )
  }

  // Nothing to show yet, or the read failed: the same breadcrumb as the
  // loaded page, so nothing shifts when the item arrives.
  return (
    <article className={cx('item-page', PAGE_WRAP)}>
      <ShelfTrail trail={itemTrail(null, false)} />
      <PageHeader className="visually-hidden" title={spine.name} />
      {!failed && <ItemSkeleton />}
      <LoadState loading={!failed} failed={failed} onRetry={retry} />
    </article>
  )
}

/**
 * A game's page above the shared tail: the byline and trail with previous and
 * next beside it, the "In:" line, the record header, then About and Activity
 * beside the Facts rail.
 *
 * The page may have been opened from a Games list (`?from=`): the trail's
 * Games crumb returns to it, previous and next walk it, and the rail's chips
 * open the list narrowed to them. The shelf is read here, snapshot first, with
 * no URL state of its own. Activity needs the detail, so the snapshot preview
 * draws none.
 */
function GameSheet({
  item,
  detail,
  signedIn,
  description,
  expanded,
  onToggleDescription,
  chipGroups,
  copy,
  timeToBeat,
  played,
}) {
  const [searchParams] = useSearchParams()
  const shelf = useGridGames()
  // `from` is untrusted text from the URL: it is read, then written again
  // through the shelf's own serialiser, so only list keys (never game, at,
  // view, show or dim, nor anything else) reach the crumb and the links.
  const from = sanitizeFrom(searchParams.get('from') ?? '')
  const state = readFrom(from)
  const walk = useListWalk(from)
  const where = describeFrom(state, walk.title)
  // A list walk waits on the list's own read (and collapses if it fails);
  // any other `from` waits on the shelf.
  const walking = isListFrom(from)
  const ready = walking ? walk.ready : shelf.ready
  const gone = walking ? walk.failed : shelf.failed
  const neighbours = ready
    ? neighboursOf(shelf.items, from, item.id, walk.items)
    : null
  // Chip links appear when the shelf arrives: until then (or if it never
  // does) every chip is plain text, since only the shelf says which lists exist.
  const links = useMemo(() => linkableChips(shelf.items), [shelf.items])
  const chips = chipGroups.map(([key, label, row]) => [
    key,
    label,
    row.map(([chipKey, chipLabel, muted, target]) => [
      chipKey,
      chipLabel,
      muted,
      target?.platform
        ? platformLink(links, target.platform)
        : target?.tag
          ? tagLink(links, target.group, target.tag)
          : null,
    ]),
  ])
  return (
    <>
      <ShelfTrail
        trail={itemTrail(
          item.title,
          false,
          walk.failed ? '' : from,
          walk.title,
        )}
        end={
          neighbours ? (
            <GameNeighbours neighbours={neighbours} from={from} />
          ) : ready || gone ? null : (
            // Space is held only while the shelf is loading: not once it is
            // known to have failed, or that the game is not in the list.
            <div aria-hidden="true" className={NEIGHBOURS_HEIGHT} />
          )
        }
        endClassName="max-[700px]:w-full"
      />
      {where && (
        <p className="item-from mt-0 mb-3 font-mono text-xs text-muted-foreground">
          {gameSheet.inLabel} {where.join(', ')}
        </p>
      )}
      <RecordHeader item={item} statusWords={statusInWords(item)}>
        {(item.type === 'game' || signedIn) && (
          <div className="item-actions mt-3 flex flex-wrap items-center gap-2">
            {item.type === 'game' && (
              <SaveCardButton
                fileName={libraryCard.gameFile(itemKey(item))}
                draw={(mod) => mod.renderLibraryCard(item)}
              />
            )}
            {signedIn && (
              <Link
                to={adminItemPath(item)}
                className={cx(
                  'item-edit',
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  PHONE_TARGET,
                )}
              >
                Edit
              </Link>
            )}
          </div>
        )}
      </RecordHeader>
      <div className="item-body mb-4 grid grid-cols-[minmax(0,1fr)_20rem] items-start gap-4 max-[900px]:grid-cols-1">
        <div className="item-main grid min-w-0 gap-4 empty:hidden">
          {description && (
            <section
              className={cx('item-about', FACTS_PANEL)}
              aria-labelledby="item-about-heading"
            >
              <h2 id="item-about-heading" className={DETAIL_PANEL_HEAD}>
                About
              </h2>
              <Description
                text={description}
                expanded={expanded}
                onToggle={onToggleDescription}
              />
            </section>
          )}
          {detail && <ActivityPanel item={item} />}
          {detail && <OnTheseLists lists={item.lists} />}
        </div>
        <FactsRail
          className={cx(!description && 'min-[901px]:col-start-2')}
          release={releaseFact(item)}
          studio={item.creator}
          copy={copy}
          chipGroups={chips}
          community={
            detail && item.community_score != null
              ? {
                  score: item.community_score,
                  votes: item.community_votes ?? null,
                }
              : null
          }
          timeToBeat={timeToBeat}
          played={played}
        />
      </div>
    </>
  )
}

/**
 * The snapshot preview's quiet wait for the rest of the item. A warm API
 * answers in a fraction of a second, so this says nothing until the wait is
 * long enough to be a sleeping server, then says so.
 */
function DetailWait() {
  const seconds = useElapsed(true)
  if (seconds < SLOW_LOAD_AFTER_S) return null
  return (
    <p className={`load-state ${LOAD_STATE} muted`} role="status">
      {WAKING}
    </p>
  )
}

/**
 * The item page's shape in `--skeleton`, for an item the snapshot does not
 * have yet (added since the last nightly build) while the API wakes.
 */
function ItemSkeleton() {
  return (
    <div
      className={cx('item-head item-skeleton', DETAIL_HEAD)}
      aria-hidden="true"
    >
      <div className={cx('item-cover', DETAIL_COVER)}>
        <span className={cx('skeleton-cover', SKELETON_COVER)} />
      </div>
      <div className={cx('item-heading', DETAIL_HEADING)}>
        <span
          className={cx(
            'skeleton-line item-skeleton-title',
            SKELETON_BLOCK,
            'mt-3 h-[1.6rem] w-[70%]',
          )}
        />
        <span
          className={cx(
            'skeleton-line skeleton-line-short',
            SKELETON_BLOCK,
            'mt-3 h-[0.9rem] w-[60%]',
          )}
        />
      </div>
    </div>
  )
}

/**
 * The page body for one item.
 *
 * `detail` is false for a snapshot preview: a list row, without the
 * description, the similar strip or the detail-only tiles, which appear when
 * the API answers.
 */
function ItemView({
  item,
  detail,
  signedIn,
  runs = null,
  skipped = null,
  wall = null,
  loadState = null,
  expanded = false,
  onToggleDescription,
  onMark,
}) {
  const isComic = item.type === 'comic'
  // Games get the record sheet (header and Facts rail); movies, board games
  // and comics keep the cover-and-tiles head.
  const isGame = item.type === 'game'
  // The detail's comic block; the snapshot preview has none.
  const comic = detail && isComic ? item.comic : null
  const run = comic ? publicRun(item) : null
  // Singles show a run and what's next; a title of books only does not.
  const kind = titleKind(comic)
  const withIssues = kind === 'run' || kind === 'both'
  const description =
    detail && item.description ? plainText(item.description) : ''
  const meta = [item.year, item.creator].filter(Boolean).join(' · ')
  const copy = copyFact(item)
  // What it is, in the type's curated groups, then where it exists: tags and
  // platforms are separate labelled rows and never mix. The copy on the shelf
  // has its own line.
  const chipGroups = [
    ...itemTagGroups(item).map((group) => [
      group.key,
      group.label,
      group.tags.map((tag) => [
        `${group.key}-${tag.key}`,
        tag.label,
        false,
        { group: group.key, tag: tag.key },
      ]),
    ]),
    [
      'platforms',
      platformsLabel,
      (item.platforms ?? []).map((platform) => [
        `platform-${platform}`,
        platform,
        platform !== item.platform,
        // Only the game's own platform may link; the others it is on are
        // muted text (design-system.md).
        platform === item.platform ? { platform } : null,
      ]),
    ],
  ].filter(([, , chips]) => chips.length > 0)
  // The rail reads platforms first, then the tag groups (the record sheet's
  // order); a comic keeps the groups-then-platforms rows above its tiles.
  const railGroups = [
    ...chipGroups.filter(([key]) => key === 'platforms'),
    ...chipGroups.filter(([key]) => key !== 'platforms'),
  ]
  const timeToBeat = detail ? timeToBeatFigures(item.time_to_beat) : []
  const playedText = playedLine(item)
  const played =
    detail && (item.times_completed > 0 || playedText)
      ? {
          finished:
            item.times_completed > 0
              ? `Finished ${item.times_completed === 1 ? 'once' : `${item.times_completed} times`}`
              : null,
          line: playedText,
        }
      : null
  const similar = detail ? (item.similar_in_collection ?? []) : []

  return (
    <article className={cx('item-page', PAGE_WRAP)}>
      {isGame ? (
        <GameSheet
          item={item}
          detail={detail}
          signedIn={signedIn}
          description={description}
          expanded={expanded}
          onToggleDescription={onToggleDescription}
          chipGroups={railGroups}
          copy={copy}
          timeToBeat={timeToBeat}
          played={played}
        />
      ) : (
        <ShelfTrail trail={itemTrail(item.title, isComic)} />
      )}

      {!isGame && (
        <>
          <div className={cx('item-head', DETAIL_HEAD)}>
            <div className={cx('item-cover', DETAIL_COVER)}>
              <CoverImage
                src={item.cover_url}
                type={item.type}
                alt=""
                priority
              />
            </div>
            <div className={cx('item-heading', DETAIL_HEADING)}>
              <PageHeader
                kicker={isComic ? comicKicker(item) : null}
                title={item.title}
                lede={isComic ? null : meta || null}
                ledeClassName="muted m-0 text-muted-foreground"
                className="[&_h1]:m-0 [&_h1]:mb-1 [&_.kicker]:mb-1"
              />
              <p className="item-status mt-1 mb-0" data-status={item.status}>
                <StatusMark status={item.status} className="text-sm!">
                  {statusInWords(item)}
                </StatusMark>
              </p>
              {copy && (
                <p className="item-copy mt-1 mb-0 text-[1rem] text-muted-foreground">
                  {copy.label === 'My copy'
                    ? `My copy: ${copy.value}`
                    : copy.value}
                </p>
              )}
              {comic && (
                <ComicSummary comic={comic} model={run} issues={withIssues} />
              )}
              {signedIn && (
                <Link
                  to={adminItemPath(item)}
                  className={cx(
                    'item-edit mt-2',
                    buttonVariants({ variant: 'outline', size: 'sm' }),
                    PHONE_TARGET,
                  )}
                >
                  Edit
                </Link>
              )}
            </div>
            {comic && withIssues && <WhatsNext model={run} />}
          </div>

          {chipGroups.length > 0 && (
            <dl className={cx('item-groups', CHIP_GROUPS)}>
              {chipGroups.map(([key, label, chips]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    <ul className="item-chips m-0 flex list-none flex-wrap gap-2 p-0">
                      {chips.map(([chipKey, chipLabel, muted]) => (
                        <li
                          key={chipKey}
                          className={cx(
                            'item-chip',
                            muted && 'item-chip-muted',
                            badgeVariants({
                              variant: muted ? 'outline' : 'default',
                            }),
                            CHIP_GROW,
                          )}
                        >
                          {chipLabel}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {description && !comic && (
            <Description
              text={description}
              expanded={expanded}
              onToggle={onToggleDescription}
            />
          )}

          <Tiles item={item} detail={detail} />
        </>
      )}

      {runs && runs.length > 0 && (
        <section
          className={`item-playthroughs ${ITEM_PLAYTHROUGHS}`}
          aria-label={runWords(item.type).runs}
        >
          <h2>{runWords(item.type).runs}</h2>
          <PlaythroughTable runs={runs} type={item.type} />
          <p className={`muted playthroughs-note ${PLAYTHROUGHS_NOTE}`}>
            Dates change on the <Link to={adminItemPath(item)}>edit page</Link>.
          </p>
        </section>
      )}

      {comic && (
        <ComicCards
          comic={comic}
          detail={item}
          wall={wall}
          skipped={skipped ?? undefined}
          series={{ id: item.id, slug: item.slug, title: item.title }}
          model={run}
          description={description}
          onMark={onMark}
        />
      )}

      {loadState}

      {similar.length > 0 && (
        <section className="item-similar" aria-label="More from this shelf">
          <h2 className={SECTION_H2}>More from this shelf</h2>
          <ul className={SIMILAR_GRID}>
            {similar.map((card) => (
              <li key={card.id}>
                <PosterCard record item={card} to={itemPath(card)} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}
