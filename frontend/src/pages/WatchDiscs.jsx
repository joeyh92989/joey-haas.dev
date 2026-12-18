import { useEffect, useRef, useState } from 'react'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import TmdbCredit from '../components/TmdbCredit.jsx'
import DiscRow from '../components/watch/DiscRow.jsx'
import { Card } from '../components/ui/card.jsx'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui/tabs.jsx'
import {
  DISC_VIEWS,
  JUSTWATCH_CREDIT,
  LOAD_FAILED,
  PAGE_LINE,
  POOL_EMPTY,
  SKIPPED_HELP,
  cutOff,
  poolBuilt,
  skippedSummary,
} from '../content/watchDiscs.js'
import { DAY } from '../lib/formatDate.js'
import { fetchDiscs } from '../lib/watch.js'
import {
  DISC_ABOUT,
  DISC_CREDITS,
  DISC_CREDIT_PLAIN,
  DISC_LIST,
  DISC_SKIPPED,
  DISC_SKIPPED_LINK,
  DISC_SKIPPED_LIST,
  DISC_SKIPPED_SUMMARY,
  DISC_TAB,
  DISC_TAB_COUNT,
  DISC_TABS,
  DISC_TALLY,
  DISC_WRAP,
} from '../components/watchDiscClasses.js'
import { Link } from 'react-router'
import { YEAR } from '../components/watchLogClasses.js'

/** The discs the pool cannot check, as a disclosure. */
function Skipped({ discs, count }) {
  if (count === 0) return null
  return (
    <details className={`group ${DISC_SKIPPED}`}>
      <summary className={DISC_SKIPPED_SUMMARY}>
        {skippedSummary(count)}
      </summary>
      <ul className={DISC_SKIPPED_LIST}>
        {discs.map((disc) => (
          <li key={disc.item_id}>
            <Link
              className={DISC_SKIPPED_LINK}
              to={`/admin/collection/${disc.item_id}`}
            >
              {disc.title}
            </Link>{' '}
            {disc.year != null && <span className={YEAR}>{disc.year}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 mb-0">{SKIPPED_HELP}</p>
    </details>
  )
}

/** One tab's body: loading, failed, a state, or the list. */
function ViewBody({ view, answer, total, failed, onRetry }) {
  if (failed)
    return <LoadState failed message={LOAD_FAILED} onRetry={onRetry} />
  if (!answer) return <LoadState loading />
  const onService = view.key === 'on_service'
  if (onService && answer.pool_empty) return <EmptyState {...POOL_EMPTY} />
  const skipped = onService ? (
    <Skipped discs={answer.unlinked} count={answer.unlinked_count} />
  ) : null
  if (answer.rows.length === 0)
    return (
      <>
        <EmptyState {...view.empty} />
        {skipped}
      </>
    )
  const built =
    onService && answer.pool_built_at
      ? ` ${poolBuilt(DAY.format(new Date(answer.pool_built_at)))}`
      : ''
  return (
    <>
      <p className={DISC_ABOUT}>
        {view.about}
        {built}
      </p>
      <Card className="gap-0 py-0">
        <ul className={DISC_LIST} aria-label={view.label}>
          {answer.rows.map((disc) => (
            <DiscRow key={disc.item_id} disc={disc} />
          ))}
        </ul>
      </Card>
      {answer.truncated && (
        <p className={DISC_ABOUT}>{cutOff(answer.rows.length, total)}</p>
      )}
      {skipped}
    </>
  )
}

/**
 * Disc shelf views (`/admin/watching/discs`): the movie discs you own, as
 * three tabs with counts over one list: unwatched, worth upgrading (DVDs) and
 * also on a streaming service. Each view is read once, when its tab first
 * opens; the counts come from whichever answer arrived.
 */
export default function WatchDiscs() {
  const [view, setView] = useState(DISC_VIEWS[0].key)
  const [answers, setAnswers] = useState({})
  const [failed, setFailed] = useState({})
  const [tries, setTries] = useState({})
  const asked = useRef(new Set())

  const attempt = tries[view] ?? 0
  useEffect(() => {
    const seen = asked.current
    const key = `${view}:${attempt}`
    if (seen.has(key)) return
    seen.add(key)
    const controller = new AbortController()
    let settled = false
    fetchDiscs(view, controller.signal)
      .then((data) => {
        settled = true
        setAnswers((old) => ({ ...old, [view]: data }))
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return
        settled = true
        setFailed((old) => ({ ...old, [view]: true }))
      })
    return () => {
      // Leaving mid-read cancels it; opening the tab again asks again.
      if (settled) return
      controller.abort()
      seen.delete(key)
    }
  }, [view, attempt])

  function retry(key) {
    setFailed((old) => ({ ...old, [key]: false }))
    setTries((old) => ({ ...old, [key]: (old[key] ?? 0) + 1 }))
  }

  const known = answers[view] ?? Object.values(answers)[0]
  const counts = known?.counts
  const countOf = (key) =>
    !counts || (key === 'on_service' && known.pool_empty) ? null : counts[key]

  return (
    <div className={DISC_WRAP}>
      <AdminPageHeader title="Disc shelf views" description={PAGE_LINE}>
        {known && (
          <span className={DISC_TALLY}>
            <b>{known.disc_count}</b> movie discs
          </span>
        )}
      </AdminPageHeader>
      <Tabs value={view} onValueChange={setView}>
        <TabsList aria-label="Disc views" className={DISC_TABS}>
          {DISC_VIEWS.map((v) => (
            <TabsTrigger key={v.key} value={v.key} className={DISC_TAB}>
              {v.label}
              {countOf(v.key) !== null && (
                <>
                  {' '}
                  <span className={DISC_TAB_COUNT}>{countOf(v.key)}</span>
                </>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        {DISC_VIEWS.map((v) => (
          <TabsContent key={v.key} value={v.key}>
            <ViewBody
              view={v}
              answer={answers[v.key]}
              total={counts?.[v.key]}
              failed={failed[v.key]}
              onRetry={() => retry(v.key)}
            />
          </TabsContent>
        ))}
      </Tabs>
      <TmdbCredit className={DISC_CREDITS} />
      <p className={DISC_CREDIT_PLAIN}>{JUSTWATCH_CREDIT}</p>
    </div>
  )
}
