import { Link } from 'react-router'
import { cx } from '../lib/cx.js'
import { PHONE_LINK } from './sharedClasses.js'
import { badgeVariants } from './ui/badge-variants.js'
import { CAPTION, CHIP_GROW, DETAIL_PANEL_HEAD } from './detailClasses.js'

/**
 * DETAIL_PANEL (detailClasses.js) without its bottom margin: the grid spaces it.
 * `m-0` also beats base.css's `section + section` top margin, which would push
 * the rail 2rem below About's top.
 */
export const FACTS_PANEL =
  'm-0 flex flex-col overflow-hidden rounded-md border border-border bg-card p-4 text-[1rem] text-card-foreground'

/**
 * A chip that opens the Games page narrowed to it: the chip's own text,
 * underlined in the accent as the site's links are, and a 44px target on a
 * phone. The chip's outline stays on the `li`.
 */
const CHIP_LINK = `text-foreground underline decoration-primary decoration-[1.5px] underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-4 focus-visible:outline-ring ${PHONE_LINK}`

/** One row of the rail: a mono label and its value, a hairline between rows. */
function Row({ label, className, children }) {
  return (
    <div
      className={cx(
        'grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 border-b border-line-card py-2 last:border-b-0 max-[700px]:grid-cols-[5.5rem_minmax(0,1fr)]',
        className,
      )}
    >
      <dt className={cx(CAPTION, 'pt-1')}>{label}</dt>
      <dd className="m-0 text-sm text-foreground">{children}</dd>
    </div>
  )
}

/**
 * The facts beside a game's About: release, studio, my copy, platforms, the
 * tag groups (a chip with a path is a link to the Games page), the community score and IGDB's time
 * to beat, labelled as IGDB's. Rows with nothing to say are left out.
 *
 * @param {object} props
 * @param {{label: string, value: string}|null} [props.release]
 * @param {string|null} [props.studio]
 * @param {{label: string, value: string}|null} [props.copy] My copy, or the
 *   want-list line.
 * @param {[string, string, [string, string, boolean, string?][]][]} [props.chipGroups]
 *   `[key, label, chips]`, chips `[key, label, muted, to?]`; platforms first. A chip with `to` links
 *   there, one without is plain text.
 * @param {{score: number, votes: number|null}|null} [props.community]
 * @param {[string, string][]} [props.timeToBeat] `[label, figure]` pairs.
 * @param {{finished: string|null, line: string|null}|null} [props.played]
 */
export default function FactsRail({
  release = null,
  studio = null,
  copy = null,
  chipGroups = [],
  community = null,
  timeToBeat = [],
  played = null,
  className,
}) {
  return (
    <section
      className={cx('item-facts-panel', FACTS_PANEL, className)}
      aria-labelledby="item-facts-heading"
    >
      <h2 id="item-facts-heading" className={DETAIL_PANEL_HEAD}>
        Facts
      </h2>
      <dl className="item-facts m-0">
        {release && <Row label={release.label}>{release.value}</Row>}
        {studio && <Row label="Studio">{studio}</Row>}
        {copy && (
          <Row label={copy.label}>
            <span className="item-copy">{copy.value}</span>
          </Row>
        )}
        {chipGroups.map(([key, label, chips]) => (
          <Row key={key} label={label}>
            <ul className="item-chips m-0 flex list-none flex-wrap gap-2 p-0">
              {chips.map(([chipKey, chipLabel, muted, to]) => (
                <li
                  key={chipKey}
                  className={cx(
                    'item-chip',
                    muted && 'item-chip-muted',
                    badgeVariants({ variant: muted ? 'outline' : 'default' }),
                    CHIP_GROW,
                  )}
                >
                  {to ? (
                    <Link to={to} className={CHIP_LINK}>
                      {chipLabel}
                    </Link>
                  ) : (
                    chipLabel
                  )}
                </li>
              ))}
            </ul>
          </Row>
        ))}
        {community && (
          <Row label="Community">
            <span className="block">
              {Math.round(community.score)} / 100 (IGDB)
            </span>
            {community.votes != null && (
              <span className="muted block text-muted-foreground">
                {community.votes} votes
              </span>
            )}
          </Row>
        )}
        {timeToBeat.length > 0 && (
          <Row label="Time to beat">
            {timeToBeat.map(([label, figure]) => (
              <span className="item-ttb flex gap-2" key={label}>
                <span className="muted text-muted-foreground">{label}</span>
                <span>{figure}</span>
              </span>
            ))}
            <span className="muted block text-muted-foreground">
              IGDB&rsquo;s estimate
            </span>
          </Row>
        )}
        {played && (
          <Row label="Played">
            {played.finished && (
              <span className="block">{played.finished}</span>
            )}
            {played.line && (
              <span className="muted block text-muted-foreground">
                {played.line}
              </span>
            )}
          </Row>
        )}
      </dl>
    </section>
  )
}
