import { useLayoutEffect, useRef, useState } from 'react'
import { CLAMP_6 } from '../../components/sharedClasses.js'
import { buttonVariants } from '../../components/ui/button-variants.js'
import { cx } from '../../lib/cx.js'

/**
 * "More from this shelf" is at most eight record cards: two columns on a
 * phone, four from 701px, so eight fill two rows and a title wraps in a
 * column wide enough to read it (#704).
 */
export const SIMILAR_GRID =
  'm-0 grid list-none grid-cols-2 gap-(--grid-gap) p-0 min-[701px]:grid-cols-4'

/**
 * The description, clamped to six lines. "More" shows only when the clamp
 * hides something (measured on layout and when the box resizes), or while
 * expanded so "Less" stays reachable. On a phone the button is 44px tall.
 */
export function Description({ text, expanded, onToggle }) {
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
