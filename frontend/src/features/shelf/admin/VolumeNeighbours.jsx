import { Link } from 'react-router'
import {
  EDITION_NEIGHBOUR,
  EDITION_NEIGHBOURS,
} from '../../../components/comicAdminClasses.js'
import { volume as COPY } from '../../../content/adminVolume.js'
import { spine } from '../../../content/spine.js'
import { adminVolumePath } from '../../../lib/volumeEdits.js'

/** The previous or next book: the admin sees every book, owned or not. */
function Neighbour({ side, itemId, book }) {
  return (
    <Link
      className={`edition-neighbour ${EDITION_NEIGHBOUR} ${side}`}
      to={adminVolumePath(itemId, book.slug)}
    >
      <span className="tiny">
        {side === 'prev' ? COPY.neighbours.previous : COPY.neighbours.next}
      </span>
      <strong>{book.label}</strong>
      {book.line_number != null && (
        <span className="tiny">
          {spine.comics.volume.number(book.line_number)}
        </span>
      )}
      {!book.owned && <span className="tiny">{COPY.neighbours.notOwned}</span>}
    </Link>
  )
}

/** The nav under the Collects panel: the book before and the book after. */
export default function VolumeNeighbours({ volume }) {
  return (
    <nav
      aria-label={COPY.neighbours.label}
      className={`edition-neighbours ${EDITION_NEIGHBOURS}`}
    >
      {volume.prev ? (
        <Neighbour side="prev" itemId={volume.item_id} book={volume.prev} />
      ) : (
        <p className="tiny">{COPY.neighbours.first}</p>
      )}
      {volume.next ? (
        <Neighbour side="next" itemId={volume.item_id} book={volume.next} />
      ) : (
        <p className="tiny">{COPY.neighbours.last}</p>
      )}
    </nav>
  )
}
