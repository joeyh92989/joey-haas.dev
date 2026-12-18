import { SOURCE_LINE } from './detailClasses.js'

/** The credit JustWatch's terms ask for, as plain text. */
const JUSTWATCH_CREDIT = 'Streaming availability from JustWatch.'

/**
 * The JustWatch credit: one line in the smallest type, once, at the end of
 * any page that shows streaming availability. Text only, with no link or
 * logo. It sits under the TMDB credit, which carries the data's other source.
 * The page owns its spacing above.
 *
 * @param {object} props
 * @param {string} [props.className] Extra classes for the paragraph.
 */
export default function JustWatchCredit({ className = '' }) {
  return (
    <p className={`justwatch-credit ${SOURCE_LINE} ${className}`.trim()}>
      {JUSTWATCH_CREDIT}
    </p>
  )
}
