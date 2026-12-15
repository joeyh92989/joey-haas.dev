import { useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ApplyLookSheet from '../components/ApplyLookSheet.jsx'
import EditLookSheet from '../components/EditLookSheet.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import LookPieces from '../components/LookPieces.jsx'
import {
  LOOK_ACT,
  LOOK_APPLY_OFF,
  LOOK_NAME,
  LOOK_ROW,
  LOOK_WHY,
  WEEK_LEDGER,
  WEEK_OCC,
  WEEK_SRC,
  WEEK_STATUS_LINE,
  WEEK_WHAT,
  btn,
  closetCard,
} from '../components/closetClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import {
  loadLooks,
  lookMeta,
  occasionWords,
  unavailableReason,
} from '../lib/closetLooks.js'
import { useLiveRead } from '../lib/useLiveRead.js'

const copy = adminCopy.closetLooks

/** One look: its words and pieces, Apply and Edit, and why it cannot apply. */
function LookRow({ look, onApply, onEdit }) {
  const whyId = useId()
  const why = unavailableReason(look)
  return (
    <li className={`${closetCard} ${LOOK_ROW}`}>
      <h2 className={LOOK_NAME}>{look.name}</h2>
      <div className={WEEK_WHAT}>
        <span className={WEEK_OCC}>{occasionWords(look)}</span>
        <span className={WEEK_SRC}>{lookMeta(look)}</span>
      </div>
      <LookPieces garments={look.garments} />
      <div className={LOOK_ACT}>
        <button
          type="button"
          className={`${btn('plain', 'sm')} ${LOOK_APPLY_OFF}`}
          aria-label={copy.applyLook(look.name)}
          aria-disabled={why ? true : undefined}
          aria-describedby={why ? whyId : undefined}
          onClick={() => {
            if (!why) onApply(look)
          }}
        >
          {copy.apply}
        </button>
        <button
          type="button"
          className={btn('plain', 'sm')}
          aria-label={copy.editLook(look.name)}
          onClick={() => onEdit(look)}
        >
          {copy.edit}
        </button>
      </div>
      {why && (
        <p id={whyId} className={LOOK_WHY}>
          {why}
        </p>
      )}
    </li>
  )
}

/**
 * The saved looks, at /admin/closet/looks: History's row with Apply and Edit
 * at the end, last applied first. Apply, Edit and the rest each open a sheet;
 * every outcome is one status line, with a link to the day an apply landed on.
 */
export default function AdminClosetLooks() {
  const read = useLiveRead((signal) => loadLooks({ signal }), ['looks'])
  const [sheet, setSheet] = useState({ kind: null, look: null })
  const [status, setStatus] = useState(null)
  const statusRef = useRef(null)
  const looks = read.data

  const close = () => setSheet((s) => ({ ...s, kind: null }))

  function done(next) {
    close()
    setStatus(next)
    read.retry()
    // The sheet closes and its opener may be gone (a deleted look's Edit):
    // the status line takes the focus and says what happened.
    setTimeout(() => statusRef.current?.focus(), 0)
  }

  const sheets = (
    <>
      <EditLookSheet
        open={sheet.kind === 'edit'}
        look={sheet.look}
        onClose={close}
        onChanged={({ text }) => done({ text })}
        onDeleted={({ text }) => done({ text })}
      />
      <ApplyLookSheet
        open={sheet.kind === 'apply'}
        look={sheet.look}
        onClose={close}
        onApplied={({ text, day, today }) =>
          done({
            text,
            link: today
              ? { to: '/admin/closet/today', label: copy.seeToday }
              : {
                  to: `/admin/closet/week?day=${day}`,
                  label: copy.seeWeek,
                },
          })
        }
      />
    </>
  )

  const header = (
    <AdminPageHeader title={copy.title} description={copy.description} />
  )

  if (!looks) {
    return (
      <section>
        {header}
        <LoadState
          loading={!read.failed}
          failed={read.failed}
          message={copy.loadFailed}
          onRetry={read.retry}
        />
      </section>
    )
  }

  return (
    <section>
      {header}
      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        className={status ? `${WEEK_STATUS_LINE} mb-4` : 'sr-only'}
      >
        {status && (
          <>
            <span>{status.text}</span>
            {status.link && (
              <Link to={status.link.to} className="underline">
                {status.link.label}
              </Link>
            )}
          </>
        )}
      </p>
      {looks.length === 0 ? (
        <EmptyState
          title={copy.emptyTitle}
          line={copy.emptyLine}
          action={{ label: copy.emptyAction, to: '/admin/closet/today' }}
        />
      ) : (
        <>
          <ol className={WEEK_LEDGER}>
            {looks.map((look) => (
              <LookRow
                key={look.id}
                look={look}
                onApply={(l) => setSheet({ kind: 'apply', look: l })}
                onEdit={(l) => setSheet({ kind: 'edit', look: l })}
              />
            ))}
          </ol>
          <p className={`mt-4 mb-0 ${WEEK_SRC}`}>{copy.count(looks.length)}</p>
          {read.failed && (
            <p className="admin-error" role="alert">
              {copy.loadFailed}
            </p>
          )}
        </>
      )}
      {sheets}
    </section>
  )
}
