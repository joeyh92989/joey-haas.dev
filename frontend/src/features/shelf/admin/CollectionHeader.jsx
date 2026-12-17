import { Link } from 'react-router'
import AdminPageHeader from '../../../components/AdminPageHeader.jsx'
import ConfirmDelete from '../../../components/ConfirmDelete.jsx'
import { Button } from '../../../components/ui/button.jsx'
import {
  HEAD_BULK,
  HEAD_GROUP,
  HEAD_LINK,
} from '../../../components/adminHomeClasses.js'
import {
  ACTION,
  ARMED_NEUTRAL,
  PHONE_TARGET,
  TOGGLE,
} from '../../../components/adminShelfClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { publishAllDetail } from '../../../content/shelfPublish.js'
import { gamesPath } from '../../../lib/spinePaths.js'
import { REFRESH_TYPE } from './collectionLib.js'

/**
 * One header for every state. The bulk controls join it once there are rows:
 * the counts are the point, since publishing a whole collection should be a
 * deliberate act, not an unlabelled button.
 */
export default function CollectionHeader({
  ready,
  items,
  publicCount,
  bulkBusy,
  refreshing,
  refreshMetadata,
  setAllVisibility,
  view,
  changeView,
}) {
  return (
    <AdminPageHeader
      title={adminCopy.collection.gamesTitle}
      description={
        ready ? `${publicCount} of ${items.length} public` : undefined
      }
    >
      <div className={HEAD_GROUP}>
        <Link className={HEAD_LINK} to={gamesPath()}>
          View {gamesPath()} <span aria-hidden="true">↗</span>
        </Link>
        <Button
          variant="outline"
          size="sm"
          className={PHONE_TARGET}
          nativeButton={false}
          render={<Link to="/admin/collection/add" />}
        >
          {adminCopy.collection.addGames}
        </Button>
      </div>
      {ready && (
        <>
          <div
            className={HEAD_BULK}
            role="group"
            aria-label={adminCopy.collection.bulkActions}
          >
            <ConfirmDelete
              className={ACTION}
              armedClassName={ARMED_NEUTRAL}
              label={`Publish all ${items.length}`}
              subject={`${items.length} games`}
              name={`Publish all ${items.length}`}
              confirmLabel="Yes, publish"
              detail={publishAllDetail(items.length, 'game')}
              disabled={bulkBusy || publicCount === items.length}
              onConfirm={() => setAllVisibility(true)}
            />
            <Button
              variant="outline"
              size="sm"
              className={PHONE_TARGET}
              disabled={bulkBusy || publicCount === 0}
              onClick={() => setAllVisibility(false)}
            >
              {adminCopy.collection.hideAll}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={PHONE_TARGET}
              disabled={refreshing !== null}
              onClick={() => refreshMetadata(REFRESH_TYPE)}
            >
              {refreshing === REFRESH_TYPE
                ? 'Refreshing…'
                : `Refresh ${REFRESH_TYPE} metadata`}
            </Button>
          </div>
          <div
            className={HEAD_GROUP}
            role="group"
            aria-label={adminCopy.collection.view}
          >
            {[
              ['shelf', 'Shelf'],
              ['list', 'List'],
            ].map(([value, label]) => (
              <Button
                key={value}
                variant="chip"
                size="chip"
                className={TOGGLE}
                aria-pressed={view === value}
                onClick={() => changeView(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </>
      )}
    </AdminPageHeader>
  )
}
