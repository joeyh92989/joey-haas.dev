import { Link } from 'react-router'
import LoadState from '../../../components/LoadState.jsx'
import { MUTED } from '../../../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../../../components/detailClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { useLiveRead } from '../../../lib/useLiveRead.js'
import { FORMAT_WORDS } from './catalogueLib.js'

const copy = adminCopy.catalogue

/** Copies whose recorded format the registry contradicts. */
export default function Disagreements() {
  const { data, failed, retry } = useLiveRead('/api/physical/disagreements')
  const items = data?.items ?? []

  return (
    <section className="mt-8" aria-labelledby="disagreements-heading">
      <h2 id="disagreements-heading">{copy.disagreements}</h2>
      <LoadState loading={!data && !failed} failed={failed} onRetry={retry} />
      {data && items.length === 0 && (
        <p className={MUTED}>{copy.noDisagreements}</p>
      )}
      <ul className="m-0 list-none p-0">
        {items.map((item) => (
          <li
            key={item.item_id}
            className="border-b border-border py-3 [overflow-wrap:anywhere]"
          >
            <Link
              className={RUNNING_TEXT_LINK}
              to={`/admin/collection/${item.item_id}`}
            >
              {item.title}
            </Link>{' '}
            <span className={MUTED}>({item.region})</span>
            <p className="m-0">
              Yours: {FORMAT_WORDS[item.yours] ?? 'not recorded'}
              {item.yours_source && ` (${item.yours_source})`} · Registry:{' '}
              {FORMAT_WORDS[item.registry] ?? item.registry}
              {item.cart_id && ` (${item.cart_id})`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}
