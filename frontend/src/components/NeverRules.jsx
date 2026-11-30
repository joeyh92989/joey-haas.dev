import { useEffect, useId, useRef, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { OCCASION_LABELS, categoryLabel, shortDate } from '../lib/closet.js'
import ConfirmDelete from './ConfirmDelete.jsx'
import { Swatch } from './OutfitSwatches.jsx'
import {
  btn,
  closetCard,
  GARMENT_STAT,
  ROW_NAME,
  ROW_STATUS_LINE,
  RULES_BODY,
  RULES_GROUP_TITLE,
  RULES_HEAD,
  RULES_PANEL,
  RULES_ROW,
  RULES_SUMMARY,
  RULES_TITLE,
  RULES_SWATCH,
  RULES_TEXT,
} from './closetClasses.js'

const copy = adminCopy.closetToday.rules
const word = (occasion) => OCCASION_LABELS[occasion] ?? occasion

/** The rules in the order shown: the chip's occasion first, then the rest. */
function grouped(rules, chip) {
  const order = [chip, ...Object.keys(OCCASION_LABELS)]
  const others = rules.map((r) => r.occasion).filter((o) => !order.includes(o))
  const seen = []
  for (const o of [...order, ...others])
    if (!seen.includes(o) && rules.some((r) => r.occasion === o)) seen.push(o)
  return seen.map((occasion) => ({
    occasion,
    rules: rules.filter((r) => r.occasion === occasion),
  }))
}

/**
 * The never-for-an-occasion rules, under the outfit: a disclosure that is
 * shut by default, loads on first open and again whenever `refreshKey`
 * changes (a rule added or removed on Today, by an answer, an Undo or Remove). Removing a rule asks in place
 * and does not plan again: the outfit on screen stays as it is.
 *
 * @param {object} props
 * @param {string} props.occasion  The occasion chip in view; its rules list first.
 * @param {unknown} [props.refreshKey]  Bumped when a feedback row was added or deleted outside the panel.
 */
export default function NeverRules({ occasion, refreshKey = null }) {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  // null until the first load lands; then every never rule in force.
  const [rules, setRules] = useState(null)
  const [error, setError] = useState(null)
  const [removeError, setRemoveError] = useState(null)
  const [note, setNote] = useState(null)
  const wanted = useRef(false)
  const latest = useRef(0)
  const noteRef = useRef(null)
  const focusNote = useRef(false)
  const removeRef = useRef(null)
  const focusRemove = useRef(false)

  async function load(keepRemoveError = false) {
    const mine = ++latest.current
    try {
      const response = await apiFetch('/api/closet/feedback')
      if (!response.ok) throw new Error(await errorMessage(response))
      const body = await response.json()
      if (mine !== latest.current) return
      setRules(body.feedback.filter((row) => row.kind === 'never_for_occasion'))
      setError(null)
      if (!keepRemoveError) setRemoveError(null)
    } catch {
      if (mine === latest.current) setError(copy.loadFailed)
    }
  }

  useEffect(() => {
    if (!wanted.current) return
    load()
  }, [refreshKey])

  useEffect(() => {
    if (!note || !focusNote.current) return
    focusNote.current = false
    noteRef.current?.focus()
  }, [note])

  useEffect(() => {
    if (!removeError || !focusRemove.current) return
    focusRemove.current = false
    removeRef.current?.focus()
  }, [removeError])

  function toggle() {
    if (!open) {
      wanted.current = true
      if (rules === null) load()
    }
    setOpen(!open)
  }

  async function remove(rule) {
    setNote(null)
    setRemoveError(null)
    try {
      const response = await apiFetch(`/api/closet/feedback/${rule.id}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        // The rule may already be gone (404): read the list again.
        focusRemove.current = true
        setRemoveError(await errorMessage(response))
        await load(true)
        return
      }
    } catch {
      setRemoveError(copy.removeFailed)
      return
    }
    focusNote.current = true
    setNote(copy.removed(rule.name, word(rule.occasion)))
    await load()
  }

  const chipCount = rules?.filter((r) => r.occasion === occasion).length ?? 0
  const summary = rules
    ? copy.summary({ count: chipCount, label: word(occasion) }, rules.length)
    : null

  return (
    <section className={`${closetCard} never-rules ${RULES_PANEL}`}>
      <h2 className="m-0">
        <button
          type="button"
          className={`${RULES_HEAD} font-display text-[1.125rem] font-medium`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={toggle}
        >
          <span className={RULES_TITLE}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            <span>{copy.title}</span>
          </span>
          {summary && <span className={RULES_SUMMARY}>{summary}</span>}
        </button>
      </h2>
      {open && (
        <div id={bodyId} className={RULES_BODY}>
          {error && (
            <p className="admin-error m-0" role="alert">
              {error}{' '}
              <button
                type="button"
                className={btn('plain', 'sm')}
                onClick={() => load()}
              >
                {copy.tryAgain}
              </button>
            </p>
          )}
          {removeError && (
            <p
              ref={removeRef}
              className="admin-error m-0"
              role="alert"
              tabIndex={-1}
            >
              {removeError}
            </p>
          )}
          {note && (
            <p
              ref={noteRef}
              className={ROW_STATUS_LINE}
              role="status"
              tabIndex={-1}
            >
              {note} {copy.notReplanned}
            </p>
          )}
          {rules === null && !error && (
            <p className="muted m-0">{copy.loading}</p>
          )}
          {rules?.length === 0 && <p className="muted m-0">{copy.empty}</p>}
          {rules &&
            grouped(rules, occasion).map((group) => (
              <div key={group.occasion}>
                <h3 className={RULES_GROUP_TITLE}>
                  {copy.group(word(group.occasion))}
                </h3>
                <ul className="m-0 list-none p-0">
                  {group.rules.map((rule) => (
                    <li key={rule.id} className={RULES_ROW}>
                      <Swatch garment={rule} className={RULES_SWATCH} />
                      <span className={RULES_TEXT}>
                        <span className={ROW_NAME}>{rule.name}</span>
                        <span className={GARMENT_STAT}>
                          {[
                            categoryLabel(rule.slot),
                            copy.added(shortDate(rule.created_at)),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <ConfirmDelete
                        subject={rule.name}
                        label={copy.remove}
                        name={copy.removeName(rule.name, word(rule.occasion))}
                        confirmLabel={copy.removeThe}
                        detail={copy.detail(rule.name, word(rule.occasion))}
                        className={btn('plain', 'sm')}
                        armedClassName={{
                          confirm: btn('danger', 'sm'),
                          keep: btn('ghost', 'sm'),
                        }}
                        onConfirm={() => remove(rule)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
      )}
    </section>
  )
}
