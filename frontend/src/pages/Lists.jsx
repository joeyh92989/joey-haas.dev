import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import ShelfListCard from '../components/ShelfListCard.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import { LISTS_COLUMN } from '../components/shelfListClasses.js'
import { spine } from '../content/spine.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'

const copy = spine.lists

/**
 * /shelf/lists: every public list as a card, in the order the API sends.
 * The build snapshot paints first; the live read replaces it, and a cold API
 * shows the waking line (`LoadState`). A snapshot written before any list
 * existed is an empty array, which reads as "No lists yet." rather than as a
 * missing snapshot, so an old build never flashes a wait.
 */
export default function Lists() {
  usePageTitle(`${copy.title} · ${spine.name}`)
  const { data, live, failed, retry } = useSnapshotThenLive('lists')
  return (
    <section className="lists-page">
      <SpineHeader />
      <PageHeader title={copy.title} lede={copy.lede} />
      <LoadState
        className="mt-3"
        loading={!data && !failed}
        failed={failed}
        stale={!!data}
        live={live}
        onRetry={retry}
      />
      {!data ? null : data.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={copy.empty} />
        </div>
      ) : (
        <ul className={`lists ${LISTS_COLUMN}`}>
          {data.map((list) => (
            <li key={list.slug}>
              <ShelfListCard list={list} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
