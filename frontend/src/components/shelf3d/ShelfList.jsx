import { useEffect, useRef } from 'react'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { cx } from '../../lib/cx.js'
import { statusLabel } from '../../lib/shelf.js'
import CatalogueNumber from '../CatalogueNumber.jsx'
import StatusMark from '../StatusMark.jsx'

/** The option id for a game; stable per item, shared with the drawer's wiring. */
export const optionId = (id) => `shelf3d-option-${id}`

const LIST =
  'relative m-0 max-h-[60vh] list-none overflow-y-auto border border-line-card bg-surface p-0 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent)'
const OPTION =
  'flex min-h-11 cursor-pointer items-center justify-between gap-3 border-b border-line-card px-4 py-2 last:border-b-0 md:min-h-0'
const ACTIVE =
  'bg-(--accent-soft) outline-2 -outline-offset-2 outline-solid outline-(--accent)'

/**
 * The accessible list of the visible games (WAI-ARIA listbox): focus stays on
 * the listbox, `aria-activedescendant` names the active option, and the
 * selection is the active option, so arrowing selects (the 3D case follows).
 * Presentational: the selection lives in the caller.
 *
 * @param {object} props
 * @param {Array<{id: string, title: string, status: string, type?: string}>} props.items
 *   The visible games, in shelf order.
 * @param {Map<string, number>} props.numbers Catalogue number by item id.
 * @param {string|null} [props.selectedId]
 * @param {(id: string) => void} props.onSelect
 * @param {(id: string) => void} [props.onOpen] Enter on the active option.
 */
export default function ShelfList({
  items,
  numbers,
  selectedId = null,
  onSelect,
  onOpen,
}) {
  const listRef = useRef(null)
  const activeRef = useRef(null)
  const index = items.findIndex((item) => item.id === selectedId)

  useEffect(() => {
    // Scroll the list itself: scrollIntoView would scroll the window too and
    // jump the page when a case is picked on the canvas.
    const list = listRef.current
    const option = activeRef.current
    if (!list || !option) return
    const top = option.offsetTop
    const bottom = top + option.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight
  }, [selectedId])

  function onKeyDown(event) {
    if (items.length === 0) return
    let next
    if (event.key === 'ArrowDown') next = index < 0 ? 0 : index + 1
    else if (event.key === 'ArrowUp') next = index < 0 ? 0 : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.length - 1
    else if (event.key === 'Enter') {
      if (index >= 0) {
        event.preventDefault()
        onOpen?.(items[index].id)
      }
      return
    } else return
    event.preventDefault()
    next = Math.max(0, Math.min(items.length - 1, next))
    if (next !== index) onSelect(items[next].id)
  }

  return (
    <ul
      id="shelf3d-list"
      ref={listRef}
      role="listbox"
      tabIndex={0}
      aria-label={shelf3dCopy.listLabel}
      aria-activedescendant={index >= 0 ? optionId(selectedId) : undefined}
      onKeyDown={onKeyDown}
      className={LIST}
    >
      {items.map((item) => {
        const selected = item.id === selectedId
        return (
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- keys are handled on the listbox (the focused element), which points at the active option with aria-activedescendant
          <li
            key={item.id}
            id={optionId(item.id)}
            role="option"
            aria-selected={selected}
            ref={selected ? activeRef : undefined}
            aria-label={[
              numbers.has(item.id) &&
                `No. ${String(numbers.get(item.id)).padStart(3, '0')}`,
              item.title,
              statusLabel(item.status, item.type),
            ]
              .filter(Boolean)
              .join(', ')}
            onClick={() => onSelect(item.id)}
            className={cx(OPTION, selected && ACTIVE)}
          >
            <span className="flex min-w-0 items-baseline gap-3">
              {numbers.has(item.id) && (
                <CatalogueNumber
                  n={numbers.get(item.id)}
                  className="text-xs text-muted-foreground"
                />
              )}
              <span className="truncate">{item.title}</span>
            </span>
            <StatusMark status={item.status}>
              {statusLabel(item.status, item.type)}
            </StatusMark>
          </li>
        )
      })}
    </ul>
  )
}
