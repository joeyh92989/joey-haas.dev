import { useRef, useState } from 'react'
import { RATINGS } from '../../lib/watch.js'
import { RATE_KEY, RATE_KEYS } from '../watchRateClasses.js'

/**
 * The 1 to 10 scale: a labelled group of ten buttons with one tab stop.
 * Arrow keys move the stop (Home and End jump), Enter or Space rates. They are
 * buttons, not radios, because a pick saves at once. While `busy` a press does
 * nothing (`aria-disabled`, so focus stays where it is).
 *
 * @param {object} props
 * @param {string} props.label  What is rated, for the group's name.
 * @param {number | null} [props.value]  The rating shown pressed.
 * @param {boolean} [props.busy]
 * @param {(rating: number) => void} props.onRate
 */
export default function RatingScale({ label, value = null, busy, onRate }) {
  const [stop, setStop] = useState((value || 1) - 1)
  const group = useRef(null)

  function move(event) {
    const keys = [...group.current.querySelectorAll('button')]
    const at = keys.indexOf(event.target)
    const columns =
      getComputedStyle(group.current).gridTemplateColumns.split(' ').length ||
      10
    const to = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      ArrowDown: at + columns,
      ArrowUp: at - columns,
      Home: 0,
      End: keys.length - 1,
    }[event.key]
    if (to === undefined) return
    event.preventDefault()
    if (to >= 0 && to < keys.length) {
      setStop(to)
      keys[to].focus()
    }
  }

  return (
    // The group only observes the arrow keys its buttons bubble.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={group}
      role="group"
      aria-label={`Rate ${label}, 1 to 10`}
      className={RATE_KEYS}
      onKeyDown={move}
    >
      {RATINGS.map((n) => (
        <button
          key={n}
          type="button"
          className={RATE_KEY}
          tabIndex={n - 1 === stop ? 0 : -1}
          aria-pressed={n === value}
          aria-disabled={busy || undefined}
          onClick={() => {
            if (busy) return
            setStop(n - 1)
            onRate(n)
          }}
        >
          {n}
        </button>
      ))}
    </div>
  )
}
