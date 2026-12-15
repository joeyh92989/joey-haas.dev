import { POSTER_MD, POSTER_SM } from '../watchLogClasses.js'

/**
 * A film's poster, or its first letter where there is none. Decorative: the
 * title beside it names the film.
 *
 * @param {object} props
 * @param {{title: string, poster_url?: string | null}} props.film
 * @param {'sm'|'md'} [props.size]
 */
export default function FilmPoster({ film, size = 'sm' }) {
  return (
    <span className={size === 'md' ? POSTER_MD : POSTER_SM} aria-hidden="true">
      {film.poster_url ? (
        <img src={film.poster_url} alt="" loading="lazy" />
      ) : (
        film.title.replace(/^The /, '').charAt(0)
      )}
    </span>
  )
}
