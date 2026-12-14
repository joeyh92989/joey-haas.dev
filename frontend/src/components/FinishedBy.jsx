import { Link } from 'react-router'
import { STAT_CARD } from './shelfClasses.js'
import { BAR_FILL, BAR_TRACK, STAT_HEAD } from './overviewClasses.js'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.jsx'
import { spine } from '../content/spine.js'
import { linkableChips, platformLink, tagLink } from '../lib/gameShelf.js'
import {
  FINISHED_BY_TABS,
  finishedBy,
  finishedByLink,
} from '../lib/finishedBy.js'
import { decadeGroup, studioGroup } from '../lib/shelf.js'

const copy = spine.shelf.finishedBy

/**
 * The Games Overview's "Finished, by" card: tabs for platform, play style,
 * decade and studio, and under each the biggest groups of the grid's games
 * as "24 of 31" with a bar (the track is the group's size against the
 * largest, the fill the finished share of it).
 *
 * A row links to the list filtered the same way only when the list offers
 * that filter (a chip it would draw); otherwise the name is plain text.
 *
 * @param {object} props
 * @param {object[]} props.items - The grid's games.
 * @param {2|3} [props.headingLevel]
 */
export default function FinishedBy({ items, headingLevel = 3 }) {
  const Heading = `h${headingLevel}`
  const links = linkableChips(items)
  const decades = new Set(decadeGroup(items)?.options.map((o) => o.value))
  const studios = new Set(studioGroup(items)?.options.map((o) => o.value))
  const tabs = FINISHED_BY_TABS.map((tab) => ({
    ...tab,
    rows: finishedBy(items, tab.key),
  })).filter((tab) => tab.rows.length > 0)
  if (tabs.length === 0) return null

  function linkFor(tab, value) {
    if (tab === 'platform')
      return platformLink(links, value) && finishedByLink(tab, value)
    if (tab === 'decade')
      return decades.has(value) && finishedByLink(tab, value)
    if (tab === 'studio')
      return studios.has(value) && finishedByLink(tab, value)
    return tagLink(links, tab, value) && finishedByLink(tab, value)
  }

  return (
    <section
      className={`stat-card stat-finished-by ${STAT_CARD}`}
      aria-label={copy.title}
    >
      <Heading className={STAT_HEAD}>{copy.title}</Heading>
      <Tabs defaultValue={tabs[0].key}>
        <TabsList aria-label={copy.tabs}>
          {tabs.map((tab) => (
            <TabsTrigger key={tab.key} value={tab.key}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((tab) => {
          const most = Math.max(...tab.rows.map((row) => row.total), 1)
          return (
            <TabsContent key={tab.key} value={tab.key}>
              <ul className="m-0 list-none p-0">
                {tab.rows.map((row) => {
                  const to = linkFor(tab.key, row.value)
                  return (
                    <li
                      key={row.value}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t border-line py-2 text-sm first:border-t-0"
                    >
                      {to ? (
                        <Link
                          to={to}
                          className="min-w-0 underline decoration-primary underline-offset-[3px] [@media(max-width:700px)]:flex tap-phone [@media(max-width:700px)]:items-center"
                        >
                          <span className="min-w-0 truncate">{row.label}</span>
                        </Link>
                      ) : (
                        <span className="truncate">{row.label}</span>
                      )}
                      <span className="text-right tabular-nums text-(color:--text-2)">
                        {copy.of(row.finished, row.total)}
                      </span>
                      <span
                        className={`col-span-2 ${BAR_TRACK}`}
                        style={{ width: `${(row.total / most) * 100}%` }}
                        aria-hidden="true"
                      >
                        <span
                          className={BAR_FILL}
                          style={{
                            width: `${(row.finished / row.total) * 100}%`,
                          }}
                        />
                      </span>
                    </li>
                  )
                })}
              </ul>
              <p className="mt-2 mb-0 text-[0.8125rem] text-(color:--text-3)">
                {copy.note}
              </p>
            </TabsContent>
          )
        })}
      </Tabs>
    </section>
  )
}
