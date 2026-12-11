import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import CoverImage from './CoverImage.jsx'
import { Button } from './ui/button.jsx'
import { daily } from '../content/daily.js'
import { shortGenre, shortPlatform, yearOf } from '../lib/daily.js'
import { sizeLabel } from '../lib/sizeBand.js'
import { itemPath } from '../lib/spinePaths.js'
import {
  DAILY_RESULT,
  DAILY_RESULT_ACTS,
  DAILY_RESULT_BODY,
  DAILY_RESULT_LINE,
} from './dailyClasses.js'

const copy = daily.result

/**
 * The card under the board once the day is over: the answer's cover and
 * facts, the outcome in a line, Share and the link to the item page.
 *
 * @param {object} props
 * @param {object} props.answer The day's pool item.
 * @param {boolean} props.won Whether the last guess was the answer.
 * @param {number} props.guesses Guesses made.
 * @param {() => void} [props.onShare] Opens the share sheet; omitted in
 *   practice, where the share text (today's number) does not apply.
 * @param {boolean} [props.focusOnMount] Move focus to the outcome line, for a
 *   game that ended in this visit: the guess input it replaces unmounts, which
 *   would otherwise drop a keyboard user's focus to the page. Not set for a day
 *   restored from storage, so a visit never has its focus taken.
 */
export default function DailyResult({
  answer,
  won,
  guesses,
  onShare,
  focusOnMount = false,
}) {
  const titleRef = useRef(null)
  useEffect(() => {
    if (focusOnMount) titleRef.current?.focus()
  }, [focusOnMount])
  const facts = [
    shortPlatform(answer.platform),
    yearOf(answer),
    answer.genres.map(shortGenre).join(', '),
    sizeLabel(answer.time_to_beat_hours),
    copy.hours(Math.round(answer.time_to_beat_hours)),
  ]
  return (
    <section
      className={`daily-result ${DAILY_RESULT}`}
      aria-labelledby="daily-result-title"
    >
      <div className="daily-result-cover">
        <CoverImage src={answer.cover_url} type="game" />
      </div>
      <div className={`daily-result-body ${DAILY_RESULT_BODY}`}>
        <h2 id="daily-result-title" ref={titleRef} tabIndex={-1}>
          {won ? copy.gotIt(guesses) : copy.notToday(answer.title)}
        </h2>
        <p className={`daily-result-name ${DAILY_RESULT_LINE}`}>
          <Link to={itemPath(answer)}>{answer.title}</Link>
        </p>
        <p className={`daily-result-facts muted ${DAILY_RESULT_LINE}`}>
          {facts.join(' · ')}
        </p>
        <div className={`daily-result-acts ${DAILY_RESULT_ACTS}`}>
          {onShare && <Button onClick={onShare}>{copy.share}</Button>}
          <Button
            variant="outline"
            render={<Link to={itemPath(answer)} />}
            nativeButton={false}
          >
            {copy.onShelf}
          </Button>
        </div>
      </div>
    </section>
  )
}
