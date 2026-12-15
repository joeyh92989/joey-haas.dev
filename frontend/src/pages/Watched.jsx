import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import TmdbCredit from '../components/TmdbCredit.jsx'
import WatchedDiary from '../components/WatchedDiary.jsx'
import { SUMMARY } from '../components/watchedClasses.js'
import { watched } from '../content/watched.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import { groupWatched, sinceLabel } from '../lib/watchedDiary.js'

/**
 * /shelf/watched: the film diary (#1063). Live only: the API's answer is the
 * page's one source, with no build-time snapshot, so a cold API shows the
 * waking line (`LoadState`). It shows title, release year, date and rating
 * and nothing else (the API sends nothing else). An answer with no `entries`
 * list is a failed read, not an empty diary. The TMDB credit comes once at
 * the end, only while films are on screen.
 */
export default function Watched() {
  usePageTitle(watched.headTitle)
  const { data, live, failed, retry } = useLiveRead('/api/public/watched')
  const entries = Array.isArray(data?.entries) ? data.entries : null
  const years = entries ? groupWatched(entries) : []
  const broke = failed || (!!data && !entries)
  return (
    <section className="watched-page">
      <SpineHeader />
      <PageHeader title={watched.title} lede={watched.lede} />
      <LoadState
        className="mt-3"
        loading={!data && !broke}
        failed={broke}
        stale={!!entries}
        live={live}
        onRetry={retry}
      />
      {!entries ? null : years.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={watched.empty} />
        </div>
      ) : (
        <>
          <p className={SUMMARY}>{sinceLabel(entries)}</p>
          <WatchedDiary years={years} />
          <TmdbCredit className="mt-8" />
        </>
      )}
    </section>
  )
}
