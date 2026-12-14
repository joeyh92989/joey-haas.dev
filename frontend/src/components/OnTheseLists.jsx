import { Link } from 'react-router'
import { cx } from '../lib/cx.js'
import { listPath } from '../lib/spinePaths.js'
import { gameSheet } from '../content/gameSheet.js'
import { CAPTION, DETAIL_PANEL_HEAD } from './detailClasses.js'
import { LIST_LINK } from './shelfListClasses.js'
import { FACTS_PANEL } from './FactsRail.jsx'

/**
 * The lists a game is on: one row each, "4 of 5" in mono and the list's
 * title linking to it, and the entry's own note (when it has one) under the
 * row. Nothing at all when the game is on no list.
 *
 * @param {object} props
 * @param {Array<{slug: string, title: string, position: number, count: number, entry_note?: string|null}>} [props.lists]
 * @param {string} [props.className]
 */
export default function OnTheseLists({ lists, className }) {
  if (!lists?.length) return null
  return (
    <section
      className={cx('item-lists', FACTS_PANEL, className)}
      aria-labelledby="item-lists-heading"
    >
      <h2 id="item-lists-heading" className={DETAIL_PANEL_HEAD}>
        {gameSheet.lists.heading}
      </h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {lists.map((list) => (
          <li
            key={list.slug}
            className="border-b border-line-card py-2 last:border-b-0 last:pb-0"
          >
            <div className="flex items-baseline gap-3">
              <span className={cx(CAPTION, 'shrink-0 tabular-nums')}>
                {list.position} {gameSheet.lists.of} {list.count}
              </span>
              <Link to={listPath(list.slug)} className={LIST_LINK}>
                {list.title}
              </Link>
            </div>
            {list.entry_note && (
              <p className={cx(CAPTION, 'm-0 mt-1 [overflow-wrap:anywhere]')}>
                {list.entry_note}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
