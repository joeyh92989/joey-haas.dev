import { Link } from 'react-router'
import { Badge } from '../ui/badge.jsx'
import { optionLabel } from '../../lib/intake.js'
import { whereLabel } from '../../lib/watch.js'
import FilmPoster from './FilmPoster.jsx'
import { YEAR } from '../watchLogClasses.js'
import {
  DISC_END,
  DISC_META,
  DISC_PILL,
  DISC_PILLS,
  DISC_ROW,
  DISC_TITLE,
  DISC_TOP,
} from '../watchDiscClasses.js'

/** The admin page of a disc. */
const itemPath = (id) => `/admin/collection/${id}`

/**
 * One disc: poster, title (the link to its admin page), year and format. The
 * service view adds the services the disc is on.
 *
 * @param {object} props
 * @param {{item_id: string, title: string, year: number | null,
 *   poster_url: string | null, disc_format: string | null,
 *   services: string[] | null}} props.disc
 */
export default function DiscRow({ disc }) {
  const services = disc.services ?? []
  return (
    <li className={DISC_ROW}>
      <FilmPoster film={disc} size="md" />
      <div className="min-w-0">
        <div className={DISC_TOP}>
          <Link className={DISC_TITLE} to={itemPath(disc.item_id)}>
            {disc.title}
          </Link>
          {disc.year != null && <span className={YEAR}>{disc.year}</span>}
        </div>
        {disc.disc_format && (
          <div className={DISC_META}>
            <Badge>{optionLabel('disc_format', disc.disc_format)}</Badge>
          </div>
        )}
      </div>
      {services.length > 0 && (
        <div className={DISC_END}>
          <ul className={DISC_PILLS} aria-label="On">
            {services.map((key) => (
              <li key={key} className={DISC_PILL}>
                {whereLabel(key) || key}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  )
}
