import { useMemo } from 'react'
import { shelf3dWall } from '../../content/shelf3d.js'
import { cn } from '../../lib/utils.js'
import { Button } from '../ui/button.jsx'
import { useShelfSelectionState } from './SelectionContext.jsx'
import { stepFocus, wallHighlight } from './room/coverWall.js'
import { cardLines, spokenLine, tagFields } from './room/tagAtlas.js'

/**
 * A status mark in the DOM, the same five shapes the tags draw on the canvas
 * (`room/tagAtlas.js`): a dot, a solid square, an outlined one, a half-filled
 * one and a struck one. Decorative: the word beside it says the status.
 */
export function StatusShape({ shape, size = 12 }) {
  const box = { x: 1, y: 1, width: 10, height: 10 }
  return (
    <svg
      viewBox="0 0 12 12"
      width={size}
      height={size}
      aria-hidden="true"
      data-shape={shape}
      className="shrink-0"
    >
      {shape === 'filled' ? (
        <circle cx="6" cy="6" r="5.2" fill="var(--status-active)" />
      ) : shape === 'solid' ? (
        <rect x="0.5" y="0.5" width="11" height="11" fill="currentColor" />
      ) : (
        <>
          <rect {...box} fill="none" stroke="currentColor" strokeWidth="1.5" />
          {shape === 'half' && (
            <rect x="0.5" y="0.5" width="5.5" height="11" fill="currentColor" />
          )}
          {shape === 'struck' && (
            <path
              d="M2 10 L10 2"
              stroke="currentColor"
              strokeWidth="1.5"
              fill="none"
            />
          )}
        </>
      )}
    </svg>
  )
}

/**
 * The hover card beside a wall cover, and the keyboard's ring on it (#758).
 * Both are DOM nodes the canvas positions each frame from the cover's
 * projected corners (`CoverWall`'s `placeOverlay`, so no React render); this
 * draws their content and says nothing to assistive technology (`aria-hidden`:
 * the list and the live line carry the same words). The card shows the number
 * and status word, the title, year and creator, the rating, the format in
 * words, the replays and the upcoming date, and "Click to open". It sits
 * under the drawer (z-order) and never takes the pointer.
 *
 * @param {object} props
 * @param {ReturnType<import('./room/coverWall.js').layoutWall>|null} props.wall
 * @param {Array<object>} props.items
 * @param {Map<*, number>} props.numbers
 * @param {*} [props.focusId] The keyboard's highlighted cover.
 * @param {boolean} [props.ring] The keyboard is in the wall (else its highlight is off).
 * @param {{ current: HTMLElement|null }} props.cardRef
 * @param {{ current: HTMLElement|null }} props.ringRef
 */
export function WallCard({
  wall,
  items,
  numbers,
  focusId = null,
  ring = false,
  cardRef,
  ringRef,
}) {
  const selection = useShelfSelectionState()
  const id = wallHighlight(wall, { ...selection, focusId, ring })
  const lines = useMemo(() => {
    const item = id == null ? null : items.find((entry) => entry.id === id)
    if (!item) return null
    const fields = tagFields(item, numbers.get(id))
    return { fields, ...cardLines(fields) }
  }, [id, items, numbers])
  return (
    <>
      <div
        ref={ringRef}
        aria-hidden="true"
        data-wall-ring
        style={{ visibility: 'hidden' }}
        className="pointer-events-none absolute left-0 top-0 z-[4] rounded-sm border-2 border-highlight shadow-[0_0_0_2px_var(--bg)]"
      />
      <div
        ref={cardRef}
        aria-hidden="true"
        data-wall-card={id ?? undefined}
        style={{ visibility: 'hidden' }}
        className={cn(
          'pointer-events-none absolute left-0 top-0 z-[5] w-60 rounded-md border border-border',
          'bg-background/95 p-3 text-sm text-foreground shadow-lg',
        )}
      >
        {lines && (
          <>
            <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-mono">{lines.number}</span>
              {lines.status && (
                <span className="inline-flex items-center gap-1.5 text-foreground">
                  <StatusShape shape={lines.fields.shape} />
                  {lines.status}
                </span>
              )}
            </p>
            <p className="mt-1 font-serif text-base font-semibold leading-snug">
              {lines.title}
              {lines.favourite && (
                <span
                  className="ml-1.5 text-[var(--accent)]"
                  title={shelf3dWall.favourite}
                >
                  ♥
                </span>
              )}
            </p>
            {lines.meta && (
              <p className="mt-0.5 text-muted-foreground">{lines.meta}</p>
            )}
            {lines.rating && <p className="mt-1.5">{lines.rating}</p>}
            {lines.format && (
              <p className="text-muted-foreground">{lines.format}</p>
            )}
            {lines.replays && (
              <p className="text-muted-foreground">{lines.replays}</p>
            )}
            {lines.upcoming && (
              <p className="text-muted-foreground">{lines.upcoming}</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">{lines.prompt}</p>
          </>
        )}
      </div>
    </>
  )
}

/**
 * The wall's page controls on the stage: "‹ Switch 63 · Page 1 of 2 ›". The
 * buttons turn the page (disabled at either end); the label is a polite live
 * region, so a turn is announced.
 *
 * @param {object} props
 * @param {string} props.name The section's name ("Switch", "All games").
 * @param {number} props.total Covers in the whole wall.
 * @param {number} props.page The current page, from 0.
 * @param {number} props.pages
 * @param {(page: number) => void} props.onPage
 */
export function WallHeader({ name, total, page, pages, onPage }) {
  return (
    <div
      role="group"
      aria-label={shelf3dWall.pagesLabel}
      data-wall-header
      className="flex items-center gap-1 rounded-md border border-border bg-background/90"
    >
      <Button
        type="button"
        variant="ghost"
        size="lg"
        aria-label={shelf3dWall.previous}
        disabled={page <= 0}
        onClick={() => onPage(page - 1)}
      >
        <span aria-hidden="true">‹</span>
      </Button>
      <p aria-live="polite" className="m-0 flex items-baseline gap-2 text-sm">
        <span className="font-semibold">{name}</span>
        <span className="tabular-nums text-muted-foreground">{total}</span>
        {pages > 1 && (
          <span className="tabular-nums">
            {shelf3dWall.page(page + 1, pages)}
          </span>
        )}
      </p>
      <Button
        type="button"
        variant="ghost"
        size="lg"
        aria-label={shelf3dWall.next}
        disabled={page >= pages - 1}
        onClick={() => onPage(page + 1)}
      >
        <span aria-hidden="true">›</span>
      </Button>
    </div>
  )
}

/**
 * The wall's one tab stop and its keyboard: a labelled group over the stage
 * that takes the arrows (along and between ledges, turning the page at either
 * end), Page Up and Page Down (a page), Home and End, and Enter or Space (open
 * the highlighted cover). The highlight is read out through a polite live
 * region as one line (number, title, status, rating, favourite, replays,
 * format), and the stage shows a focus outline and the cover's ring
 * (`WallCard`). It is idle while a case is shown: the drawer has the keys then.
 *
 * @param {object} props
 * @param {NonNullable<ReturnType<import('./room/coverWall.js').layoutWall>>} props.wall
 * @param {string} props.name The section's name.
 * @param {Array<object>} props.items
 * @param {Map<*, number>} props.numbers
 * @param {*} props.focusId The highlighted cover, or null.
 * @param {(id: *, page: number) => void} props.onFocus Moves the highlight (and the page).
 * @param {(id: *) => void} props.onOpen Opens a cover (selects it).
 * @param {(on: boolean) => void} props.onRing The keyboard entered or left the wall.
 * @param {boolean} [props.disabled] A case is shown.
 */
export function WallKeys({
  wall,
  name,
  items,
  numbers,
  focusId,
  onFocus,
  onOpen,
  onRing,
  disabled = false,
}) {
  const onPage = wall.pageIds[wall.page].includes(focusId)
  const line = useMemo(() => {
    const item = onPage ? items.find((entry) => entry.id === focusId) : null
    return item ? spokenLine(tagFields(item, numbers.get(focusId))) : ''
  }, [onPage, items, numbers, focusId])
  function keyDown(event) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Enter' || event.key === ' ') {
      if (onPage) {
        event.preventDefault()
        onOpen(focusId)
      }
      return
    }
    const next = stepFocus(wall, onPage ? focusId : null, event.key)
    if (
      next ||
      [
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'PageUp',
        'PageDown',
      ].includes(event.key)
    ) {
      event.preventDefault()
    }
    if (next) onFocus(next.id, next.page)
  }
  return (
    <>
      <div
        role="group"
        tabIndex={0}
        data-wall-keys
        aria-label={shelf3dWall.keysLabel(name, wall.pageIds[wall.page].length)}
        onKeyDown={keyDown}
        onFocus={() => {
          onRing(true)
          if (!onPage) onFocus(wall.pageIds[wall.page][0], wall.page)
        }}
        onBlur={() => onRing(false)}
        className="pointer-events-none absolute inset-0 z-[3] rounded-md focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--highlight)]"
      />
      <p role="status" className="sr-only">
        {line}
      </p>
    </>
  )
}
