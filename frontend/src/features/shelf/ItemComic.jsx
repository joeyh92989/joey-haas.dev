import RecordCard from '../../components/RecordCard.jsx'
import {
  CAPTION,
  DETAIL_BELOW,
  DETAIL_PANEL,
  DETAIL_PANEL_HEAD,
  SOURCE_LINE,
} from '../../components/detailClasses.js'
import { cx } from '../../lib/cx.js'
import {
  ITEM_CARD_TOP,
  SERIES_PILL_OK,
  SERIES_PILL_PLAIN,
} from '../../components/comicClasses.js'
import BookWall from '../../components/BookWall.jsx'
import CoverWall from '../../components/CoverWall.jsx'
import SingleBookCard from '../../components/SingleBookCard.jsx'
import RunBox from '../../components/RunBox.jsx'
import RunLanes, { RunKey } from '../../components/RunLanes.jsx'
import { shortDate } from '../../lib/comics.js'
import { titleKind } from '../../lib/titleKind.js'
import { laneSpans, lanesLabel, runSentence } from '../../lib/comicRun.js'
import { MONTH_YEAR as SHORT_MONTH_YEAR } from '../../lib/formatDate.js'
import EmptyState from '../../components/EmptyState.jsx'
import { COMICS, SERIES, BOOKS, COMIC_VINE, parseDate } from './itemLib.js'

/** "58 of 72+" and its pill, then the format and the "as of" note. */
export function ComicSummary({ comic, model, issues }) {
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
export function WhatsNext({ model }) {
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
export function ComicCards({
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
