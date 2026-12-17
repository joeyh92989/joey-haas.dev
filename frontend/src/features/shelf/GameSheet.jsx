import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { gameSheet } from '../../content/gameSheet.js'
import { ShelfTrail } from '../../components/ShelfByline.jsx'
import RecordHeader from '../../components/RecordHeader.jsx'
import SaveCardButton from '../../components/SaveCardButton.jsx'
import { libraryCard } from '../../content/libraryCard.js'
import FactsRail, { FACTS_PANEL } from '../../components/FactsRail.jsx'
import ActivityPanel from '../../components/ActivityPanel.jsx'
import OnTheseLists from '../../components/OnTheseLists.jsx'
import GameNeighbours, {
  NEIGHBOURS_HEIGHT,
} from '../../components/GameNeighbours.jsx'
import {
  linkableChips,
  neighboursOf,
  useListWalk,
  platformLink,
  tagLink,
  useGridGames,
} from '../../lib/gameShelf.js'
import {
  describeFrom,
  isListFrom,
  readFrom,
  sanitizeFrom,
} from '../../lib/shelfFrom.js'
import { releaseFact } from '../../lib/recordFacts.js'
import { buttonVariants } from '../../components/ui/button-variants.js'
import {
  DETAIL_PANEL_HEAD,
  PHONE_TARGET,
} from '../../components/detailClasses.js'
import { cx } from '../../lib/cx.js'
import { adminItemPath } from '../../lib/shelf.js'
import { itemKey } from '../../lib/spinePaths.js'
import { statusInWords, itemTrail } from './itemLib.js'
import { Description } from './ItemDescription.jsx'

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
export function GameSheet({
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
