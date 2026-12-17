import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import JobsList, { NightlyStatus } from '../components/JobsList.jsx'
import {
  JOBS_TABLE,
  TBODY,
  TD_ITEM,
  TD_WHEN,
  TD_WORDS,
  JOBS_TEXT_LINK,
  JOBS_TH,
  THEAD,
  TR,
} from '../components/adminHomeClasses.js'
import Panel from '../components/Panel.jsx'
import { useNightly } from '../lib/adminJobs.js'
import { ADMIN_KEYS, readQuery } from '../lib/adminQueries.js'
import { recentChanges } from '../lib/dashboard.js'
import { whenWords } from '../lib/nightly.js'
import { adminCopy } from '../content/adminCopy.js'

/**
 * Jobs, at /admin/jobs: the API and nightly state, every nightly job with
 * its last run, and the newest edits and runs. Listed under Home and Site.
 */
export default function AdminJobs() {
  // Shared for 30 s; every items writer invalidates it, so Recent changes is current.
  const { data: items } = useQuery({
    ...readQuery(ADMIN_KEYS.items),
    select: (body) => (Array.isArray(body) ? body : null),
  })
  const nightly = useNightly()
  const changes = items ? recentChanges(items, nightly.jobs ?? []) : []

  return (
    <section className="dashboard">
      <AdminPageHeader title={adminCopy.jobs.title}>
        <NightlyStatus nightly={nightly} />
      </AdminPageHeader>

      <JobsList nightly={nightly} />

      <Panel
        title={adminCopy.jobs.recentChanges}
        action={
          // Only while a shelf edit is listed: a table of nightly runs
          // has no shelf to go to.
          changes.some((change) => change.key.startsWith('item-')) ? (
            <Link to="/admin/shelf/games">
              {adminCopy.jobs.shelf} <span aria-hidden="true">→</span>
            </Link>
          ) : undefined
        }
      >
        {changes.length ? (
          <div className="min-w-0">
            <table role="table" className={`recent-table ${JOBS_TABLE}`}>
              <thead role="rowgroup" className={THEAD}>
                <tr role="row">
                  <th scope="col" role="columnheader" className={JOBS_TH}>
                    {adminCopy.jobs.item}
                  </th>
                  <th scope="col" role="columnheader" className={JOBS_TH}>
                    {adminCopy.jobs.change}
                  </th>
                  <th scope="col" role="columnheader" className={JOBS_TH}>
                    {adminCopy.jobs.when}
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup" className={TBODY}>
                {changes.map((change) => (
                  <tr key={change.key} role="row" className={TR}>
                    <td role="cell" className={TD_ITEM}>
                      <Link to={change.to} className={JOBS_TEXT_LINK}>
                        {change.title}
                      </Link>
                    </td>
                    <td role="cell" className={TD_WORDS}>
                      {change.change}
                    </td>
                    <td role="cell" className={`job-when ${TD_WHEN}`}>
                      {whenWords(change.at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" role="status">
            {items ? 'Nothing yet.' : 'Loading…'}
          </p>
        )}
      </Panel>
    </section>
  )
}
