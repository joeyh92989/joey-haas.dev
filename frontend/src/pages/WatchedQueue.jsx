import EmptyState from '../components/EmptyState.jsx'
import JustWatchCredit from '../components/JustWatchCredit.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import TmdbCredit from '../components/TmdbCredit.jsx'
import WatchedQueueList from '../components/WatchedQueueList.jsx'
import { watchedQueue } from '../content/watchedQueue.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { queueRows } from '../lib/watchedQueue.js'

/**
 * /shelf/queue: this week's queue (#1071). Live only, with no snapshot, so a
 * cold API shows the waking line (`LoadState`). It shows title, year, poster,
 * Film or Show and a state, and nothing else, whatever the answer carries. An
 * answer with no `entries` list is a failed read, not an empty queue. Both
 * credits come once at the end, only while entries are on screen.
 */
export default function WatchedQueue() {
  usePageTitle(watchedQueue.headTitle)
  const { data, live, failed, retry } = useLiveRead('/api/public/queue')
  const entries = Array.isArray(data?.entries) ? data.entries : null
  const rows = entries ? queueRows(entries) : []
  const broke = failed || (!!data && !entries)
  return (
    <section className="watched-queue-page">
      <SpineHeader />
      <PageHeader title={watchedQueue.title} lede={watchedQueue.lede} />
      <LoadState
        className="mt-3"
        loading={!data && !broke}
        failed={broke}
        stale={!!entries}
        live={live}
        onRetry={retry}
      />
      {!entries ? null : rows.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={watchedQueue.empty} />
        </div>
      ) : (
        <>
          <WatchedQueueList rows={rows} />
          <TmdbCredit className="mt-8" />
          <JustWatchCredit className="mt-1" />
        </>
      )}
    </section>
  )
}
