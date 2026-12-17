import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import LoadState from '../components/LoadState.jsx'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import { adminCopy } from '../content/adminCopy.js'
import {
  MUTED,
  SMALL,
  DATA_TABLE,
  TABLE_WRAP,
  DATA_TH,
} from '../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'
import {
  KIND_ORDER,
  TOTAL_LABELS,
  unmatchedWords,
} from '../features/shelf/admin/catalogueLib.js'
import CatalogueDisagreements from '../features/shelf/admin/CatalogueDisagreements.jsx'
import CatalogueNeedsMatch from '../features/shelf/admin/CatalogueNeedsMatch.jsx'
import CatalogueSourceRow from '../features/shelf/admin/CatalogueSourceRow.jsx'
import { useAdminCatalogue } from '../features/shelf/admin/useAdminCatalogue.js'

const copy = adminCopy.catalogue

/**
 * The physical catalogue: where each source stands, and the presses that
 * refresh it. Every refresh is synchronous on the server, so a press can take
 * a minute; the buttons say what is running and stay disabled until it ends.
 * Resolve loops by itself until nothing is left to search, and stops on the
 * first error rather than hammering IGDB.
 */
export default function AdminCatalogue() {
  const {
    state,
    status,
    running,
    message,
    error,
    round,
    load,
    retryStatus,
    refreshStores,
    refreshRegistry,
    refreshN64,
    refreshSwitch1,
    resolveAll,
  } = useAdminCatalogue()

  if (state === 'unauthorized') {
    return (
      <section>
        <AdminPageHeader title={copy.sources} />
        <p>
          <Link className={RUNNING_TEXT_LINK} to="/admin">
            {copy.signIn}
          </Link>{' '}
          {copy.toSeeSources}
        </p>
      </section>
    )
  }

  const busy = running !== null
  const sources = status
    ? [...status.sources].sort(
        (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
      )
    : []

  return (
    <section>
      <AdminPageHeader
        title={copy.sources}
        description="What exists physically, and in which format: the r/NSCollectors registries for Switch 2 and Switch 1, the boutique stores, and IGDB’s N64 list."
      >
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={() => refreshStores()}
        >
          {copy.refreshStores}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={refreshRegistry}
        >
          {copy.refreshRegistry}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={refreshN64}
        >
          {copy.refreshN64}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={refreshSwitch1}
        >
          {copy.refreshSwitch1}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={resolveAll}
        >
          {copy.resolve}
        </button>
      </AdminPageHeader>

      <p
        className="min-h-6 text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        {running ?? message ?? ''}
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      <LoadState
        loading={state === 'loading'}
        failed={state === 'error'}
        stale={!!status}
        onRetry={retryStatus}
      />

      {status && (
        <>
          <StatTiles label="Source totals">
            {TOTAL_LABELS.map(([key, label]) => (
              <StatTile
                key={key}
                label={label}
                value={status.totals[key] ?? 0}
              />
            ))}
          </StatTiles>
          {status.totals.switch1_unmatched > 0 && (
            <p className={MUTED}>
              {unmatchedWords(status.totals.switch1_unmatched)}
            </p>
          )}

          <div className={TABLE_WRAP}>
            <table className={DATA_TABLE}>
              <caption className="visually-hidden">{copy.sources}</caption>
              <thead>
                <tr>
                  <th scope="col" className={DATA_TH}>
                    {copy.source}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    {copy.lastRefreshed}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    {copy.rows}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    {copy.state}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    <span className="visually-hidden">{copy.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sources.map((source) => (
                  <CatalogueSourceRow
                    key={source.source}
                    source={source}
                    busy={busy}
                    onRefreshStore={(key) => refreshStores([key])}
                  />
                ))}
              </tbody>
            </table>
          </div>

          <CatalogueNeedsMatch
            key={`needs-${round}`}
            onChange={load}
            noPlatform={status.totals.keys_without_platform ?? 0}
          />
          <CatalogueDisagreements key={`disagreements-${round}`} />
        </>
      )}
    </section>
  )
}
