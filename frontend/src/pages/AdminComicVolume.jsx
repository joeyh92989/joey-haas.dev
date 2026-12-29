import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import Breadcrumb from '../components/Breadcrumb.jsx'
import CollectsEditor from '../components/CollectsEditor.jsx'
import CoverImage from '../components/CoverImage.jsx'
import EditionLinkPicker from '../components/EditionLinkPicker.jsx'
import LoadState from '../components/LoadState.jsx'
import {
  ARMED,
  DANGER,
  FORM_PLAIN,
  MUTED,
  chipBtn,
} from '../components/adminDataClasses.js'
import Panel from '../components/Panel.jsx'
import ShelfConfirm from '../components/ShelfConfirm.jsx'
import { volume as COPY } from '../content/adminVolume.js'
import { spine } from '../content/spine.js'
import { adminListPath } from '../lib/shelf.js'
import { volumePath } from '../lib/spinePaths.js'
import { deletePreviewResponse } from '../lib/volumeEdits.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'
import {
  ADMIN_COMIC_HEAD,
  ADMIN_VOLUME_BODY,
  COMIC_HINT,
} from '../components/comicAdminClasses.js'
import { useAdminComicVolume } from '../features/shelf/admin/useAdminComicVolume.js'
import VolumeFactsPanel from '../features/shelf/admin/VolumeFactsPanel.jsx'
import VolumeMovePanel from '../features/shelf/admin/VolumeMovePanel.jsx'
import VolumeNeighbours from '../features/shelf/admin/VolumeNeighbours.jsx'
import VolumeStatusLine from '../features/shelf/admin/VolumeStatusLine.jsx'

const KINDS = spine.comics.volume.kinds
const MARKS = [
  ['owned', COPY.status.owned],
  ['read', COPY.status.read],
]

/**
 * The admin page of one book, `/admin/shelf/comics/:id/:slug`: the twin of
 * the public Book page. The same parts in the same order (the cover and name,
 * what it is, what it collects, the books either side), each with its
 * controls, then the owner's own tools: move to another title and delete.
 * Owned and read, a contents action and a Comic Vine link save the moment
 * they are made, with a status line and Undo where one is exact; the facts
 * form has its own Save.
 */
export default function AdminComicVolume() {
  const {
    id,
    ids,
    load,
    retry,
    volume,
    facts,
    factsError,
    factsSaved,
    savingFacts,
    busy,
    line,
    error,
    target,
    setTarget,
    titles,
    set,
    toggle,
    saveFacts,
    saveCollects,
    readContents,
    moveTo,
    remove,
    onLinked,
  } = useAdminComicVolume()

  const here = {
    label: volume?.label ?? COPY.fallbackTitle,
    titleName: volume?.title.title ?? spine.comics.admin.fallbackTitle,
    titleId: volume?.title.id ?? id,
  }
  const trail = [
    { label: spine.comics.admin.shelf, to: '/admin/shelf/games' },
    { label: spine.comics.admin.comics, to: adminListPath('comic') },
    {
      label: here.titleName,
      to: `/admin/shelf/comics/${encodeURIComponent(here.titleId)}`,
    },
    { label: here.label },
  ]

  if (load !== 'ready') {
    return (
      <section>
        <Breadcrumb trail={trail} />
        <AdminPageHeader title={COPY.fallbackTitle} />
        {load === 'loading' && <LoadState loading />}
        {load === 'error' && <LoadState failed onRetry={retry} />}
        {load === 'missing' && (
          <p className="admin-error" role="alert">
            {COPY.missing}
          </p>
        )}
        {load === 'unauthorized' && (
          <p className="admin-error" role="alert">
            {COPY.signIn}{' '}
            <Link className={RUNNING_TEXT_LINK} to="/admin">
              {COPY.adminHome}
            </Link>
            .
          </p>
        )}
      </section>
    )
  }

  const kindWord = KINDS[volume.kind] ?? volume.kind
  const cover = volume.large_url || volume.cover_url

  return (
    <section className="admin-volume">
      <Breadcrumb trail={trail} />

      <div className={`admin-comic-head ${ADMIN_COMIC_HEAD}`}>
        <div className="admin-comic-cover">
          <CoverImage
            src={cover}
            type="comic"
            alt={COPY.coverAlt(volume.title.title, volume.label)}
          />
        </div>
        <div className="min-w-0">
          <AdminPageHeader
            title={volume.label}
            description={[
              COPY.kicker,
              kindWord,
              volume.line_number != null
                ? spine.comics.volume.number(volume.line_number)
                : null,
              volume.title.is_public ? COPY.public : COPY.private,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
          <EditionLinkPicker
            volumeId={volume.id}
            name={volume.label}
            cvId={volume.cv_id}
            onLinked={onLinked}
          />
        </div>
      </div>

      <div className={`admin-volume-body ${ADMIN_VOLUME_BODY}`}>
        <Panel title={COPY.status.heading}>
          <div
            className="chip-row"
            role="group"
            aria-label={COPY.status.heading}
          >
            {MARKS.map(([field, word]) => (
              <button
                key={field}
                type="button"
                className={chipBtn}
                aria-pressed={volume[field]}
                disabled={busy}
                onClick={() => toggle(field, word)}
              >
                {word}
              </button>
            ))}
          </div>
          <p className={`${MUTED} comic-hint ${COMIC_HINT}`}>
            {COPY.status.hint}
          </p>
          <VolumeStatusLine
            line={line}
            area="shelf"
            error={error}
            busy={busy}
          />
        </Panel>

        <VolumeFactsPanel
          ids={ids}
          facts={facts}
          factsError={factsError}
          factsSaved={factsSaved}
          savingFacts={savingFacts}
          set={set}
          saveFacts={saveFacts}
        />

        <Panel title={COPY.collects.heading}>
          <CollectsEditor
            entries={volume.collects}
            titles={titles}
            busy={busy}
            onSave={saveCollects}
            onParse={readContents}
            volumeId={volume.id}
          />
          <VolumeStatusLine line={line} area="collects" error={error} />
        </Panel>

        <VolumeNeighbours volume={volume} />

        <VolumeMovePanel
          ids={ids}
          volume={volume}
          titles={titles}
          target={target}
          setTarget={setTarget}
          busy={busy}
          moveTo={moveTo}
          line={line}
          error={error}
        />

        <Panel title={COPY.delete.heading}>
          <p className={MUTED}>{COPY.delete.line}</p>
          <ShelfConfirm
            ids={[volume.id]}
            title={volume.label}
            className={DANGER}
            armedClassName={ARMED}
            source={{
              load: () => deletePreviewResponse(volume.id),
              describe: COPY.delete.detail,
            }}
            onConfirm={remove}
          />
          <VolumeStatusLine line={line} area="delete" error={error} />
        </Panel>

        {volume.owned && volume.title.is_public && (
          <p>
            <Link
              className={FORM_PLAIN}
              to={volumePath(volume.title.slug ?? volume.item_id, volume.slug)}
            >
              {COPY.viewPublic}
            </Link>
          </p>
        )}
      </div>
    </section>
  )
}
