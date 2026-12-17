import { Link, Navigate } from 'react-router'
import {
  ITEM_DETAIL,
  ITEM_DETAIL_COVER,
  ITEM_DETAIL_LINK,
  ITEM_RELINK,
} from '../components/adminPageClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import CoverImage from '../components/CoverImage.jsx'
import MetadataPicker from '../components/MetadataPicker.jsx'
import { adminListPath } from '../lib/shelf.js'
import PlayJournal from '../components/PlayJournal.jsx'
import LoadState from '../components/LoadState.jsx'
import { WAKING } from '../content/status.js'
import { MUTED, SMALL } from '../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'
import ItemForm from '../features/shelf/admin/ItemForm.jsx'
import ItemPlaythroughs from '../features/shelf/admin/ItemPlaythroughs.jsx'
import { useAdminItem } from '../features/shelf/admin/useAdminItem.js'

/**
 * One item, fully editable.
 *
 * A separate route rather than inline editing because the collection table
 * already carries six columns, and this page also has to host the metadata
 * picker for re-linking — a search field and a candidate list do not fit in a
 * table row.
 */
export default function AdminItem() {
  const {
    id,
    item,
    form,
    setForm,
    state,
    slow,
    error,
    saving,
    runBusy,
    savedAt,
    relinking,
    pinBusy,
    retry,
    writeRuns,
    save,
    remove,
    relink,
    applyServerItem,
    setPinned,
    restoreToPlayNext,
    set,
  } = useAdminItem()

  // One header for every state: "Item" until the row loads, then its title.
  const header = (
    <AdminPageHeader
      title={state === 'ready' && item ? item.title : 'Item'}
      description={
        <Link className={RUNNING_TEXT_LINK} to={adminListPath(item?.type)}>
          ← Back to {item?.type === 'comic' ? 'Comics' : 'Games'}
        </Link>
      }
    />
  )

  if (state === 'loading') {
    return (
      <section>
        {header}
        <p className={MUTED} role="status">
          {slow ? WAKING : 'Loading…'}
        </p>
      </section>
    )
  }

  if (state === 'unauthorized') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          {adminCopy.item.notSignedIn}{' '}
          <Link className={RUNNING_TEXT_LINK} to="/admin">
            {adminCopy.item.goToAdmin}
          </Link>
          .
        </p>
      </section>
    )
  }

  if (state === 'missing') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          {adminCopy.itemMissing}
        </p>
      </section>
    )
  }

  if (state === 'error') {
    return (
      <section>
        {header}
        <LoadState failed onRetry={retry} />
      </section>
    )
  }

  // A comic is edited on its own page.
  if (item.type === 'comic') {
    return <Navigate replace to={`/admin/shelf/comics/${id}`} />
  }

  return (
    <section>
      {header}

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {savedAt && (
        <p className={MUTED} role="status">
          {adminCopy.item.saved}
        </p>
      )}

      <div className="mb-4 grid justify-items-start gap-2 [&_p]:m-0">
        {item.pinned_at ? (
          <p>
            Up next.{' '}
            <button
              type="button"
              className={SMALL}
              disabled={pinBusy}
              onClick={() => setPinned('DELETE')}
            >
              {adminCopy.item.unpin}
            </button>
          </p>
        ) : (
          <p>
            <button
              type="button"
              className={SMALL}
              disabled={pinBusy}
              onClick={() => setPinned('POST')}
            >
              {adminCopy.item.pinAsUpNext}
            </button>
          </p>
        )}
        {item.play_next_excluded && (
          <p>
            <span className={MUTED}>{adminCopy.item.excludedFromPlayNext}</span>{' '}
            <button
              type="button"
              className={SMALL}
              disabled={pinBusy}
              onClick={restoreToPlayNext}
            >
              {adminCopy.item.restore}
            </button>
          </p>
        )}
      </div>

      <div className={`item-detail ${ITEM_DETAIL}`}>
        <div className={`item-detail-cover ${ITEM_DETAIL_COVER}`}>
          <CoverImage src={item.cover_url} type={item.type} alt="" />
          <p className={`${MUTED} item-detail-link ${ITEM_DETAIL_LINK}`}>
            {item.external_source ? (
              <>
                Linked to {item.external_source} #{item.external_id}
              </>
            ) : (
              'Not linked to a source'
            )}
          </p>
          {item.creator && <p className={MUTED}>{item.creator}</p>}

          <div className={`item-relink ${ITEM_RELINK}`}>
            <h2>{adminCopy.item.relink}</h2>
            <p className={MUTED}>{adminCopy.item.relinkHelp}</p>
            {relinking && (
              <p className={MUTED} role="status">
                {adminCopy.item.relinking}
              </p>
            )}
            <MetadataPicker type={form.type} onSelect={relink} />
          </div>

          <PlayJournal itemId={item.id} type={item.type} />
        </div>

        <div className="item-detail-main">
          <ItemForm
            id={id}
            item={item}
            form={form}
            setForm={setForm}
            set={set}
            save={save}
            saving={saving}
            remove={remove}
            applyServerItem={applyServerItem}
          />

          <ItemPlaythroughs
            item={item}
            runBusy={runBusy}
            writeRuns={writeRuns}
          />
        </div>
      </div>
    </section>
  )
}
