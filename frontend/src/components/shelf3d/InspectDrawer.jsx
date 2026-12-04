import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { cx } from '../../lib/cx.js'
import { statusLabel } from '../../lib/shelf.js'
import { itemPath } from '../../lib/spinePaths.js'
import CoverImage from '../CoverImage.jsx'
import Rating from '../Rating.jsx'
import RecordCard from '../RecordCard.jsx'
import StatusMark from '../StatusMark.jsx'

const BTN =
  'inline-flex min-h-11 items-center justify-center border border-line-card bg-surface px-4 py-2 text-sm text-foreground hover:bg-(--accent-soft) focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:border-dashed disabled:text-muted-foreground disabled:hover:bg-surface md:min-h-9'
const PRIMARY =
  'inline-flex min-h-11 items-center justify-center bg-primary px-4 py-2 text-sm font-medium text-primary-foreground no-underline hover:opacity-90 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent) md:min-h-9'

/**
 * The selected game's card beside the 3D scene: a labelled region, not a
 * dialog, so the scene stays usable and nothing traps focus. Focus moves to
 * the heading when the drawer mounts (not on Previous/Next, so a reader can
 * keep pressing Next); Escape or Close calls `onClose`, then `returnFocus`.
 *
 * @param {object} props
 * @param {object} props.item The game (`id`, `slug`, `title`, `status`,
 *   `cover_url`, and optionally `rating`, `year`, `creator`).
 * @param {number} props.number Its catalogue number.
 * @param {string|null} [props.prevId] Previous visible game; null disables.
 * @param {string|null} [props.nextId] Next visible game; null disables.
 * @param {(id: string) => void} props.onSelect Previous/Next.
 * @param {() => void} props.onClose
 * @param {() => void} [props.returnFocus] Called after `onClose`: puts focus
 *   back where it came from (the list option or the canvas wrapper).
 * @param {boolean} [props.focusOnMount] Focus the heading on mount (default
 *   true); the page turns it off so arrowing the list never loses focus.
 */
export default function InspectDrawer({
  item,
  number,
  prevId = null,
  nextId = null,
  onSelect,
  onClose,
  returnFocus,
  focusOnMount = true,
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

  const meta = [item.year, item.creator].filter(Boolean).join(' · ')

  return (
    <RecordCard
      number={number}
      label={
        <StatusMark status={item.status}>
          {statusLabel(item.status, item.type)}
        </StatusMark>
      }
      role="region"
      aria-labelledby="shelf3d-drawer-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          // Handled here: keeps the window's Escape (deselect) from also
          // firing, and the focus return from racing it.
          event.stopPropagation()
          event.preventDefault()
          close()
        }
      }}
    >
      <div className="flex flex-col gap-4 p-4">
        <div className="flex gap-4">
          <div className="w-24 shrink-0">
            <CoverImage src={item.cover_url} type="game" alt="" />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <h2
              id="shelf3d-drawer-title"
              ref={headingRef}
              tabIndex={-1}
              className="m-0 text-xl focus:outline-none"
            >
              {item.title}
            </h2>
            {meta && (
              <p className="m-0 text-sm text-muted-foreground">{meta}</p>
            )}
            <Rating rating={item.rating} />
          </div>
        </div>
        <Link to={itemPath(item)} className={PRIMARY}>
          {shelf3dCopy.drawerOpen}
        </Link>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            ref={prevRef}
            className={cx(BTN)}
            disabled={!prevId}
            onClick={() => onSelect(prevId)}
          >
            {shelf3dCopy.drawerPrevious}
          </button>
          <button
            type="button"
            ref={nextRef}
            className={cx(BTN)}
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
    </RecordCard>
  )
}
