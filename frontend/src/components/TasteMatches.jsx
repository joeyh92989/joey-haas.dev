import { Link } from 'react-router'
import { tasteMatch } from '../content/tasteMatch.js'
import { facts, tagLabel } from '../lib/tasteMatchPage.js'
import { itemPath } from '../lib/spinePaths.js'
import CoverImage from './CoverImage.jsx'
import Rating from './Rating.jsx'
import {
  COVER_SMALL,
  HINT,
  MATCH,
  MATCHES,
  MATCH_FACTS,
  MATCH_LINK,
  MATCH_SHARES,
  MATCH_TITLE,
  MATCH_WHY,
  MATCH_SUB_HEAD,
  TAG,
  TAGS,
} from './tasteMatchClasses.js'

const copy = tasteMatch.matches

/**
 * Taste Match's "Three more from my shelf": the games `matches()` found, each a
 * link to its page with the tags it shares with the picks as the reason.
 *
 * @param {object} props
 * @param {{item: object, sharedTags: {group: string, tag: string}[]}[]} props.found
 */
export default function TasteMatches({ found }) {
  if (found.length === 0) {
    return (
      <>
        <h3 className={MATCH_SUB_HEAD}>{copy.headingFew}</h3>
        <p>{copy.none}</p>
      </>
    )
  }
  return (
    <>
      <h3 className={MATCH_SUB_HEAD}>
        {found.length === 3 ? copy.heading : copy.headingFew}
      </h3>
      <p className={`${HINT} mb-3`}>{copy.intro}</p>
      <ol className={MATCHES}>
        {found.map(({ item, sharedTags }) => (
          <li key={item.id} className={MATCH}>
            <span className={`${COVER_SMALL} row-span-2`}>
              <CoverImage src={item.cover_url} type="game" />
            </span>
            <p className={MATCH_TITLE}>
              <Link to={itemPath(item)} className={MATCH_LINK}>
                {item.title}
              </Link>
              <span className={MATCH_FACTS}>{facts(item)}</span>
            </p>
            <Rating rating={item.rating} />
            <div className={MATCH_WHY}>
              <span className={MATCH_SHARES}>{copy.shares}</span>
              <ul className={TAGS}>
                {sharedTags.map((t) => (
                  <li key={`${t.group}/${t.tag}`} className={TAG}>
                    {tagLabel(t.group, t.tag)}
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </>
  )
}
