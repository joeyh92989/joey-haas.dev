import { Link, Navigate } from 'react-router'
import { ITEM_ATTRIBUTION } from '../components/adminPageClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import Breadcrumb from '../components/Breadcrumb.jsx'
import CoverImage from '../components/CoverImage.jsx'
import CoverWall from '../components/CoverWall.jsx'
import BooksPanel from '../components/BooksPanel.jsx'
import Panel from '../components/Panel.jsx'
import ShelfConfirm from '../components/ShelfConfirm.jsx'
import { spine } from '../content/spine.js'
import { WAKING } from '../content/status.js'
import LoadState from '../components/LoadState.jsx'
import {
  ARMED,
  DANGER,
  MUTED,
  FORM_PLAIN,
} from '../components/adminDataClasses.js'
import { expandRanges } from '../lib/comics.js'
import { itemPath } from '../lib/spinePaths.js'
import { kindWord } from '../lib/titleKind.js'
import { adminListPath } from '../lib/shelf.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'
import ComicIssuesPanel from '../features/shelf/admin/ComicIssuesPanel.jsx'
import ComicMatchPanel from '../features/shelf/admin/ComicMatchPanel.jsx'
import ComicSeriesForm from '../features/shelf/admin/ComicSeriesForm.jsx'
import { useAdminComic } from '../features/shelf/admin/useAdminComic.js'
import {
  ADMIN_COMIC_COLS,
  ADMIN_COMIC_HEAD,
} from '../components/comicAdminClasses.js'

const COPY = spine.comics.admin
const COMIC_VINE = 'https://comicvine.gamespot.com/'

/**
 * The comic edit page, `/admin/shelf/comics/:id`: the admin twin of the
 * public series page. Series fields, the issues as the same cover wall (a
 * tap marks a book), the books (each has its own page), the Comic Vine
 * match and Delete. Owned and
 * read are never typed here: the covers are the one place they are edited.
 *
 * Remounted per id (see App.jsx), so one comic's form never carries to
 * another.
 */
export default function AdminComic() {
  const {
    id,
    item,
    form,
    setForm,
    wall,
    state,
    slow,
    error,
    saving,
    savedAt,
    runBusy,
    relinking,
    refreshing,
    addNumber,
    setAddNumber,
    adding,
    addError,
    single,
    retry,
    markIssue,
    addIssue,
    save,
    changeStatus,
    refreshComic,
    relink,
    remove,
    set,
  } = useAdminComic()

  const trail = [
    { label: COPY.shelf, to: '/admin/shelf/games' },
    { label: COPY.comics, to: adminListPath('comic') },
    { label: item?.title ?? COPY.fallbackTitle },
  ]
  const ready = state === 'ready' && item
  const viewOnSite = ready && item.is_public && (
    <Link className={FORM_PLAIN} to={itemPath(item)}>
      {COPY.viewOnSite}
    </Link>
  )
  const header = (
    <>
      <Breadcrumb trail={trail} />
      {!ready && <AdminPageHeader title={COPY.fallbackTitle} />}
    </>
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
          {adminCopy.comic.notSignedIn}{' '}
          <Link className={RUNNING_TEXT_LINK} to="/admin">
            {adminCopy.comic.goToAdmin}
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
  // A game opened here goes to its own page.
  if (item.type !== 'comic') {
    return <Navigate replace to={`/admin/collection/${id}`} />
  }

  const skipped = new Set(expandRanges(item.issues_skipped))
  const comic = wall?.comic
  const run = item.comic_run
  const deletePanel = (
    <Panel title={COPY.delete}>
      <p className={MUTED}>{COPY.deleteLine}</p>
      <ShelfConfirm
        ids={[id]}
        title={item.title}
        className={DANGER}
        armedClassName={ARMED}
        onConfirm={remove}
      />
    </Panel>
  )

  return (
    <section className="admin-comic">
      {header}

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      <div className={`admin-comic-head ${ADMIN_COMIC_HEAD}`}>
        <div className="admin-comic-cover">
          <CoverImage src={item.cover_url} type="comic" alt="" />
        </div>
        <AdminPageHeader
          title={item.title}
          description={[
            COPY.kicker,
            comic ? kindWord(comic) : null,
            item.creator,
            item.year,
            item.is_public ? COPY.public : COPY.private,
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          {viewOnSite}
        </AdminPageHeader>
      </div>

      <div className={`admin-comic-cols ${ADMIN_COMIC_COLS}`}>
        <div>
          <ComicSeriesForm
            item={item}
            form={form}
            setForm={setForm}
            set={set}
            comic={comic}
            runBusy={runBusy}
            changeStatus={changeStatus}
            save={save}
            saving={saving}
            savedAt={savedAt}
          />

          {!single && deletePanel}
        </div>

        <div>
          <ComicIssuesPanel
            run={run}
            comic={comic}
            addNumber={addNumber}
            setAddNumber={setAddNumber}
            adding={adding}
            addIssue={addIssue}
            addError={addError}
          />
          {comic &&
            (wall.wall.issues.length > 0 ||
              comic.released > 0 ||
              (run?.owned ?? 0) > 0) && (
              <CoverWall
                wall={wall.wall}
                detail={{ comic }}
                series={{ id: item.id, slug: item.slug, title: item.title }}
                skipped={skipped}
                onMark={markIssue}
                linked={Boolean(item.is_public)}
              />
            )}

          <BooksPanel itemId={id} />

          <ComicMatchPanel
            item={item}
            refreshing={refreshing}
            refreshComic={refreshComic}
            relinking={relinking}
            relink={relink}
          />
          {single && deletePanel}
        </div>
      </div>

      <p className={`item-attribution ${ITEM_ATTRIBUTION} muted`}>
        {spine.comics.attribution.before}{' '}
        <a className={RUNNING_TEXT_LINK} href={COMIC_VINE}>
          {spine.comics.attribution.label}
        </a>
        {spine.comics.attribution.after}
      </p>
    </section>
  )
}
