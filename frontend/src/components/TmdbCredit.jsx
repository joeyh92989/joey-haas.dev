import { SOURCE_LINE } from './detailClasses.js'

/** The credit TMDB's terms ask for, word for word. */
export const TMDB_CREDIT =
  'This product uses the TMDB API but is not endorsed or certified by TMDB'

/** Where the credit links. */
export const TMDB_URL = 'https://www.themoviedb.org'

/**
 * The TMDB credit: one line in the smallest type, once, at the end of any
 * page that shows TMDB data (docs/design-system.md → The source line). The
 * whole sentence is the link. The page owns its spacing above.
 *
 * @param {object} props
 * @param {string} [props.className] Extra classes for the paragraph.
 */
export default function TmdbCredit({ className = '' }) {
  return (
    <p
      className={`tmdb-credit ${SOURCE_LINE} [&_a]:inline-flex [&_a]:items-center [&_a]:py-1 [&_a]:tap-phone ${className}`.trim()}
    >
      <a href={TMDB_URL} rel="noreferrer noopener" target="_blank">
        {TMDB_CREDIT}
      </a>
    </p>
  )
}
