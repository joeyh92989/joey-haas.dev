import { Link } from 'react-router'
import { spine } from '../content/spine.js'
import { listPath } from '../lib/spinePaths.js'
import CoverImage from './CoverImage.jsx'
import {
  LIST_CARD,
  LIST_CARD_TEXT,
  LIST_CARD_TITLE,
  LIST_COUNT,
  LIST_DESC,
  LIST_LINK,
  LIST_STRIP,
  LIST_STRIP_COVER,
} from './shelfListClasses.js'

const copy = spine.lists

/**
 * One list on the Lists index (and under "Other lists"): its title as the
 * link to the list, the description, "N games", and a strip of up to five
 * covers. The strip is decoration: the title and count say everything.
 *
 * @param {object} props
 * @param {{slug: string, title: string, description?: string|null,
 *   count: number, covers?: string[]}} props.list - A row of
 *   `GET /api/public/lists`.
 * @param {'h2'|'h3'} [props.as] - The title's heading level.
 */
export default function ShelfListCard({ list, as: Heading = 'h2' }) {
  const covers = (list.covers ?? []).slice(0, 5)
  return (
    <div className={`list-card ${LIST_CARD}`}>
      <div className={LIST_CARD_TEXT}>
        <Heading className={LIST_CARD_TITLE}>
          <Link to={listPath(list.slug)} className={LIST_LINK}>
            {list.title}
          </Link>
        </Heading>
        {list.description && <p className={LIST_DESC}>{list.description}</p>}
        <p className={LIST_COUNT}>{copy.games(list.count)}</p>
      </div>
      {covers.length > 0 && (
        <div className={LIST_STRIP} aria-hidden="true">
          {covers.map((url, index) => (
            <span key={`${index}|${url}`} className={LIST_STRIP_COVER}>
              <CoverImage src={url} type="game" />
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
