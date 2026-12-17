import MetadataPicker from '../../../components/MetadataPicker.jsx'
import Panel from '../../../components/Panel.jsx'
import { MUTED, SMALL } from '../../../components/adminDataClasses.js'
import { ITEM_RELINK } from '../../../components/adminPageClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { spine } from '../../../content/spine.js'

const COPY = spine.comics.admin

/** The Comic Vine match panel: the linked volume, Refresh and the relink picker. State and writes live in `useAdminComic`. */
export default function ComicMatchPanel({
  item,
  refreshing,
  refreshComic,
  relinking,
  relink,
}) {
  const meta = item.source_metadata ?? {}
  const linked = item.external_source === 'comicvine' && item.external_id
  return (
    <Panel title={COPY.match}>
      {linked ? (
        <>
          <p className="match-line min-w-0 [overflow-wrap:anywhere]">
            {item.title}
          </p>
          <p className={MUTED}>
            {[
              meta.publisher,
              item.year,
              meta.issue_count
                ? spine.comics.series.issueCount(meta.issue_count)
                : null,
              `volume ${item.external_id}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p>
            <button
              type="button"
              className={SMALL}
              disabled={refreshing}
              onClick={refreshComic}
            >
              {refreshing ? 'Refreshing…' : COPY.refresh}
            </button>
          </p>
        </>
      ) : (
        <p className={MUTED}>{COPY.unlinked}</p>
      )}
      <div className={`item-relink ${ITEM_RELINK}`}>
        <p className={MUTED}>{COPY.relinkLine}</p>
        {relinking && (
          <p className={MUTED} role="status">
            {adminCopy.comic.relinking}
          </p>
        )}
        <MetadataPicker type="comic" onSelect={relink} />
      </div>
    </Panel>
  )
}
