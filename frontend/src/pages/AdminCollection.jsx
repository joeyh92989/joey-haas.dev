import { Link } from 'react-router'
import CollectionAddSection from '../features/shelf/admin/CollectionAddSection.jsx'
import CollectionHeader from '../features/shelf/admin/CollectionHeader.jsx'
import CollectionShelf from '../features/shelf/admin/CollectionShelf.jsx'
import { BULK_LABEL } from '../features/shelf/admin/collectionLib.js'
import { useAdminCollection } from '../features/shelf/admin/useAdminCollection.js'
import { ITEM_COVER_CELL } from '../components/adminPageClasses.js'
import CoverImage from '../components/CoverImage.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { FORMAT_OPTIONS, PLATFORM_OPTIONS } from '../components/ItemForm.jsx'
import LoadState from '../components/LoadState.jsx'
import ShelfConfirm from '../components/ShelfConfirm.jsx'
import { Button } from '../components/ui/button.jsx'
import {
  ARMED,
  DANGER,
  PHONE_TARGET,
  SELECT,
} from '../components/adminShelfClasses.js'
import { ITEM_TABLE, ITEM_TABLE_WRAP } from '../components/adminFormClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { WAKING } from '../content/status.js'
import { spine } from '../content/spine.js'
import { statusMoves } from '../lib/statusMoves.js'

/**
 * The Games list at /admin/shelf/games, the admin twin of /shelf/games
 * (shelf split, item 3): the public page's parts with the owner's controls.
 * Admin-only, like everything under /admin. Comics have their own twin,
 * AdminComics; this page lists games only, so a comic is on one list.
 *
 * Both the API and the database sleep when idle — Render after fifteen minutes,
 * Neon after five — so a first load can wake two services. The slow message
 * exists so that reads as slow rather than broken.
 */
export default function AdminCollection() {
  const c = useAdminCollection()
  const { items, status, slow, retry, view, selected, bulkBusy } = c
  // The header is one for every state; the bulk controls join it once there
  // are rows.
  const ready = status === 'ready' && items.length > 0
  const header = (
    <CollectionHeader
      ready={ready}
      items={items}
      publicCount={c.publicCount}
      bulkBusy={bulkBusy}
      refreshing={c.refreshing}
      refreshMetadata={c.refreshMetadata}
      setAllVisibility={c.setAllVisibility}
      view={view}
      changeView={c.changeView}
    />
  )

  if (status === 'loading') {
    return (
      <section>
        {header}
        <p className="muted" role="status">
          {slow ? WAKING : 'Loading…'}
        </p>
      </section>
    )
  }

  if (status === 'unauthorized') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          {adminCopy.collection.notSignedIn}{' '}
          <Link to="/admin">{adminCopy.collection.goToAdmin}</Link>.
        </p>
      </section>
    )
  }

  if (status === 'error') {
    return (
      <section>
        {header}
        <LoadState failed onRetry={retry} />
      </section>
    )
  }

  return (
    <section>
      {header}

      {c.error && (
        <p className="admin-error" role="alert">
          {c.error}
        </p>
      )}

      {c.notice && <p role="status">{c.notice}</p>}

      {c.savedItem && (
        <p role="status">
          {adminCopy.collection.savedItem(c.savedItem.title)}
          {c.savedItem.id && (
            <>
              {' '}
              <Link to={`/admin/collection/${c.savedItem.id}`}>
                {adminCopy.collection.openItem}
              </Link>
            </>
          )}
        </p>
      )}

      {c.savedComic && (
        <p role="status">
          Saved “{c.savedComic}”. Comics show on{' '}
          <Link to="/admin/shelf/comics">
            {adminCopy.collection.comicsPage}
          </Link>
          {adminCopy.collection.notHere}
        </p>
      )}

      <CollectionAddSection
        wrap={c.wrap}
        setWrap={c.setWrap}
        wrapDone={c.wrapDone}
        fullFormRef={c.fullFormRef}
        fullOpen={c.fullOpen}
        setFullOpen={c.setFullOpen}
        form={c.form}
        setForm={c.setForm}
        applyCandidate={c.applyCandidate}
        addItem={c.addItem}
        saving={c.saving}
        clearLink={c.clearLink}
        listRef={c.listRef}
      >
        {items.length === 0 ? (
          <EmptyState title={spine.games.empty} />
        ) : (
          <>
            {c.refreshResult && (
              <p className="muted" role="status">
                {`Updated ${c.refreshResult.updated} · skipped ${c.refreshResult.skipped} · failed ${c.refreshResult.failed}`}
              </p>
            )}

            {view === 'shelf' ? (
              <CollectionShelf
                items={items}
                allItems={c.allItems}
                query={c.query}
                setQuery={c.setQuery}
                searchField={c.searchField}
                filters={c.filters}
                setFilters={c.setFilters}
                sort={c.sort}
                setSort={c.setSort}
                seed={c.seed}
                setSeed={c.setSeed}
                size={c.size}
                changeSize={c.changeSize}
                dim={c.dim}
                changeDim={c.changeDim}
                nudgeDismissed={c.nudgeDismissed}
                setNudgeDismissed={c.setNudgeDismissed}
                setError={c.setError}
                openWrapUp={c.openWrapUp}
                patchItem={c.patchItem}
                updateStatus={c.updateStatus}
                updateVisibility={c.updateVisibility}
                pinItem={c.pinItem}
                removeItem={c.removeItem}
                redoItem={c.redoItem}
              />
            ) : (
              <div className={`item-table-wrap ${ITEM_TABLE_WRAP}`}>
                {selected.size > 0 && (
                  <div
                    className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border bg-card px-4 py-2"
                    role="group"
                    aria-label={adminCopy.collection.selectedItems}
                  >
                    <span>{selected.size} selected</span>
                    <label className={BULK_LABEL}>
                      {adminCopy.collection.setPlatform}
                      <select
                        className={SELECT}
                        value={c.bulkPlatform}
                        onChange={(event) =>
                          c.setBulkPlatform(event.target.value)
                        }
                      >
                        <option value="">
                          {adminCopy.collection.unchanged}
                        </option>
                        {PLATFORM_OPTIONS.map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={BULK_LABEL}>
                      {adminCopy.collection.setFormat}
                      <select
                        className={SELECT}
                        value={c.bulkFormat}
                        onChange={(event) =>
                          c.setBulkFormat(event.target.value)
                        }
                      >
                        <option value="">
                          {adminCopy.collection.unchanged}
                        </option>
                        {FORMAT_OPTIONS.map(([format, label]) => (
                          <option key={format} value={format}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      variant="outline"
                      size="sm"
                      className={PHONE_TARGET}
                      disabled={
                        bulkBusy ||
                        (c.bulkPlatform === '' && c.bulkFormat === '')
                      }
                      onClick={c.applyBulkSet}
                    >
                      {adminCopy.collection.apply}
                    </Button>
                    <ShelfConfirm
                      key={[...selected].sort().join(',')}
                      many
                      ids={[...selected]}
                      title={`${selected.size} ${selected.size === 1 ? 'item' : 'items'}`}
                      label={`Delete ${selected.size}`}
                      className={DANGER}
                      armedClassName={ARMED}
                      onConfirm={c.removeSelected}
                    />
                  </div>
                )}
                <table className={`item-table ${ITEM_TABLE}`}>
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label={adminCopy.collection.selectAll}
                          checked={
                            items.length > 0 && selected.size === items.length
                          }
                          onChange={c.toggleAll}
                        />
                      </th>
                      <th>
                        <span className="visually-hidden">
                          {adminCopy.collection.cover}
                        </span>
                      </th>
                      <th>{adminCopy.collection.type}</th>
                      <th>{adminCopy.collection.title}</th>
                      <th>{adminCopy.collection.platform}</th>
                      <th>{adminCopy.collection.status}</th>
                      <th>{adminCopy.collection.rating}</th>
                      <th>{adminCopy.collection.isPublic}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${item.title}`}
                            checked={selected.has(item.id)}
                            onChange={() => c.toggleSelected(item.id)}
                          />
                        </td>
                        <td className={`item-cover-cell ${ITEM_COVER_CELL}`}>
                          <CoverImage src={item.cover_url} type={item.type} />
                        </td>
                        <td>{item.type}</td>
                        <td>
                          {/* The row links to the detail view: a wrong match is
                          fixed there, not here. */}
                          <Link to={`/admin/collection/${item.id}`}>
                            {item.title}
                          </Link>
                        </td>
                        <td>{item.platform ?? '—'}</td>
                        <td>
                          <select
                            aria-label={`Status for ${item.title}`}
                            value={item.status}
                            onChange={(event) =>
                              c.updateStatus(item, event.target.value)
                            }
                          >
                            {statusMoves(item).map((entry) => (
                              <option key={entry.status} value={entry.status}>
                                {entry.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>{item.rating ?? '—'}</td>
                        <td>
                          <input
                            type="checkbox"
                            checked={item.is_public}
                            aria-label={`Public: ${item.title}`}
                            onChange={(event) =>
                              c.updateVisibility(item.id, event.target.checked)
                            }
                          />
                        </td>
                        <td>
                          <ShelfConfirm
                            ids={[item.id]}
                            title={item.title}
                            onConfirm={() => c.removeItem(item)}
                          />
                          <ShelfConfirm
                            mode="redo"
                            ids={[item.id]}
                            title={item.title}
                            onConfirm={() => c.redoItem(item)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </CollectionAddSection>
    </section>
  )
}
