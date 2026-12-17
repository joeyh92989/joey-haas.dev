import { Link, useParams } from 'react-router'
import { spine } from '../content/spine.js'
import LoadState from '../components/LoadState.jsx'
import { ShelfTrail } from '../components/ShelfByline.jsx'
import PageHeader from '../components/PageHeader.jsx'
import StatusMark from '../components/StatusMark.jsx'
import { badgeVariants } from '../components/ui/badge-variants.js'
import { buttonVariants } from '../components/ui/button-variants.js'
import {
  CHIP_GROUPS,
  CHIP_GROW,
  DETAIL_COVER,
  DETAIL_HEAD,
  DETAIL_HEADING,
  ITEM_PLAYTHROUGHS,
  PHONE_TARGET,
  PLAYTHROUGHS_NOTE,
  SECTION_H2,
  PAGE_WRAP,
} from '../components/detailClasses.js'
import { cx } from '../lib/cx.js'
import CoverImage from '../components/CoverImage.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PlaythroughTable from '../components/PlaythroughTable.jsx'
import { titleKind } from '../lib/titleKind.js'
import { adminItemPath, runWords } from '../lib/shelf.js'
import NotFound from './NotFound.jsx'
import { itemPath } from '../lib/spinePaths.js'
import { SAVED_NOT_REFRESHED } from '../content/status.js'
import { useItemPage } from '../features/shelf/useItemPage.js'
import {
  comicKicker,
  copyFact,
  itemChipGroups,
  itemRailGroups,
  itemTrail,
  plainText,
  playedLine,
  publicRun,
  statusInWords,
  timeToBeatFigures,
} from '../features/shelf/itemLib.js'
import { GameSheet } from '../features/shelf/GameSheet.jsx'
import {
  ComicCards,
  ComicSummary,
  WhatsNext,
} from '../features/shelf/ItemComic.jsx'
import {
  Description,
  SIMILAR_GRID,
} from '../features/shelf/ItemDescription.jsx'
import { DetailWait, ItemSkeleton } from '../features/shelf/ItemSkeleton.jsx'
import { Tiles } from '../features/shelf/ItemTiles.jsx'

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
  const {
    signedIn,
    preview,
    expanded,
    setExpanded,
    runs,
    skipped,
    wall,
    read,
    failed,
    retry,
    tryAgain,
    afterWrite,
    missing,
    loaded,
    markIssue,
  } = useItemPage(id)

  const staleLine = (
    <LoadState
      failed
      stale
      live={read.live}
      staleMessage={afterWrite ? SAVED_NOT_REFRESHED : undefined}
      onRetry={tryAgain}
    />
  )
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
  const chipGroups = itemChipGroups(item)
  const railGroups = itemRailGroups(chipGroups)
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
