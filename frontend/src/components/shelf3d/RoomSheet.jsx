import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { cx } from '../../lib/cx.js'
import { releaseFact } from '../../lib/recordFacts.js'
import { statusLabel } from '../../lib/shelf.js'
import { itemPath } from '../../lib/spinePaths.js'
import { CAPTION } from '../detail-classes.js'
import Rating from '../Rating.jsx'
import StatusMark from '../StatusMark.jsx'
import RoomPanel from './RoomPanel.jsx'
import { sheetFacts, verdictWords } from './room/sheetFacts.js'

const BTN =
  'inline-flex min-h-11 items-center justify-center border border-line-card bg-surface px-4 py-2 text-sm text-foreground hover:bg-(--accent-soft) focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:border-dashed disabled:text-muted-foreground disabled:hover:bg-surface lg:min-h-9'
const PRIMARY =
  'inline-flex min-h-11 flex-[1_1_100%] items-center justify-center bg-primary px-4 py-2 text-sm font-medium text-primary-foreground no-underline hover:opacity-90 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent) lg:min-h-9'

export const SHEET_TITLE_ID = 'shelf3d-drawer-title'

/**
 * The picked game's mini record sheet: the game page's record, cut down to
 * what a drawer holds. A labelled region, not a dialog, so the scene stays
 * usable and nothing traps focus. Over the stage it is a 320 px panel on the
 * right (lg and up) or a bottom sheet (below lg). Escape or Close calls
 * `onClose`, then `returnFocus`. Focus moves to the heading on mount unless
 * `focusOnMount` is off, and never on Previous/Next, so a reader can keep
 * pressing Next.
 *
 * @param {object} props
 * @param {object} props.item The game: `title`, `status`, `type`, `platform`,
 *   `creator`, `rating`, `take`, `favorite`, the release and play dates, `tags`.
 * @param {number} props.number Its catalogue number.
 * @param {string|null} [props.prevId] Previous visible game; null disables.
 * @param {string|null} [props.nextId] Next visible game; null disables.
 * @param {(id: string) => void} props.onSelect Previous/Next.
 * @param {() => void} props.onClose
 * @param {() => void} [props.returnFocus] Called after `onClose`.
 * @param {boolean} [props.focusOnMount] Default true; the page turns it off so
 *   arrowing the list never loses focus.
 * @param {'stage'|'inline'} [props.placement] See `RoomPanel`.
 * @param {string} [props.to] The game page's link; the page adds the shelf's
 *   `from` so the game page walks the same list. Default: the bare game path.
 */
export default function RoomSheet({
  item,
  number,
  prevId = null,
  nextId = null,
  onSelect,
  onClose,
  returnFocus,
  focusOnMount = true,
  placement = 'stage',
  to = undefined,
}) {
  const headingRef = useRef(null)
  const prevRef = useRef(null)
  const nextRef = useRef(null)
  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus()
  }, [focusOnMount])

  // A native-disabled button drops focus to <body>: when the button that had
  // focus is disabled by a move, hand focus to the other one, else the heading.
  useEffect(() => {
    const active = document.activeElement
    if (active === prevRef.current && !prevId) {
      ;(nextId ? nextRef : headingRef).current?.focus()
    } else if (active === nextRef.current && !nextId) {
      ;(prevId ? prevRef : headingRef).current?.focus()
    }
  }, [prevId, nextId])

  function close() {
    onClose()
    returnFocus?.()
  }

  const release = releaseFact(item)
  const line = [release && `${release.label} ${release.value}`, item.creator]
    .filter(Boolean)
    .join(' · ')
  const none = verdictWords(item)

  return (
    <RoomPanel
      labelledBy={SHEET_TITLE_ID}
      number={number}
      placement={placement}
      strip={
        <span className="flex items-center gap-3">
          <StatusMark status={item.status}>
            {statusLabel(item.status, item.type)}
          </StatusMark>
          {item.favorite && (
            <span
              className="leading-none text-(--rating)"
              role="img"
              aria-label="Favorite"
            >
              ♥
            </span>
          )}
        </span>
      }
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          // Handled here: keeps the window's Escape (the next layer, the
          // zoom) from also firing, and the focus return from racing it.
          event.stopPropagation()
          event.preventDefault()
          close()
        }
      }}
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="min-w-0">
          <h2
            id={SHEET_TITLE_ID}
            ref={headingRef}
            tabIndex={-1}
            className="m-0 text-2xl [overflow-wrap:anywhere] focus:outline-none max-lg:text-xl"
          >
            {item.title}
          </h2>
          {line && (
            <p className="m-0 mt-1 text-[0.8125rem] text-muted-foreground">
              {line}
            </p>
          )}
        </div>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 border-t border-line-card pt-3">
          {none ? (
            <p className="m-0 text-sm text-muted-foreground">{none}</p>
          ) : (
            <p className="m-0 flex items-baseline gap-1.5">
              <Rating rating={item.rating} size="large" />
              <span
                aria-hidden="true"
                className="text-xs text-muted-foreground"
              >
                out of 10
              </span>
            </p>
          )}
          {item.take && (
            <blockquote className="m-0 min-w-0 border-l-[3px] border-l-(--accent) pl-3 font-heading text-base leading-snug text-foreground italic [overflow-wrap:anywhere]">
              {item.take}
            </blockquote>
          )}
        </div>
        <dl className="m-0">
          {sheetFacts(item).map(([label, value]) => (
            <div
              key={label}
              className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 border-t border-line-card py-1.5"
            >
              <dt className={cx(CAPTION, 'leading-relaxed')}>{label}</dt>
              <dd className="m-0 text-sm text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={to ?? itemPath(item)} className={PRIMARY}>
            {shelf3dCopy.drawerOpen}
          </Link>
          <button
            type="button"
            ref={prevRef}
            className={BTN}
            disabled={!prevId}
            onClick={() => onSelect(prevId)}
          >
            {shelf3dCopy.drawerPrevious}
          </button>
          <button
            type="button"
            ref={nextRef}
            className={BTN}
            disabled={!nextId}
            onClick={() => onSelect(nextId)}
          >
            {shelf3dCopy.drawerNext}
          </button>
          <button type="button" className={cx(BTN, 'ml-auto')} onClick={close}>
            {shelf3dCopy.drawerClose}
          </button>
        </div>
      </div>
    </RoomPanel>
  )
}
