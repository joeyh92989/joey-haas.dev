import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { ADMIN_KEYS, readCached } from '../lib/adminQueries.js'
import { refreshGarments } from '../lib/closetLaundry.js'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import { LOAD_ERROR, SESSION_ENDED, WAKING } from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import {
  CATEGORIES,
  WEEKDAY_NAMES,
  profileBody,
  profileForm,
} from '../lib/closet.js'
import Panel from '../components/Panel.jsx'
import {
  btn,
  field,
  PROFILE_DAY,
  PROFILE_FIELDS_2,
  PROFILE_FIELDS_3,
  PROFILE_FORM,
  PROFILE_RANK,
  PROFILE_WEEK,
  textarea,
} from '../components/closetClasses.js'
import {
  GARMENT_FIELD_LABEL,
  GARMENT_FORM_ACTS,
  GARMENT_LABEL,
} from '../components/intakeFormClasses.js'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const COLORING = [
  ['hair', 'Hair'],
  ['skin', 'Skin'],
  ['undertone', 'Undertone'],
]

/**
 * The closet profile, at /admin/closet/profile: what the tagger and (later)
 * the outfit planner read about the person wearing the clothes: sizes,
 * colouring, fit, style words and dislikes, the usual week, when the
 * seasons turn, how soon things may repeat, and how many photos the
 * nightly job may tag. One Save sends the whole form as one PATCH.
 */
export default function AdminClosetProfile() {
  const queryClient = useQueryClient()
  const [form, setForm] = useState(null)
  // The form as loaded or last saved: the switch is sent only when changed.
  const [loaded, setLoaded] = useState(null)
  const [occasions, setOccasions] = useState([])
  const [error, setError] = useState(null)
  const [slow, setSlow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  // After a first threshold: how many pieces now read as in the wash.
  const [washNow, setWashNow] = useState(null)

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => setSlow(true), 3000)
    apiFetch('/api/closet/profile')
      .then(async (response) => {
        if (!live) return
        if (!response.ok) {
          setError(
            response.status === 401 || response.status === 403
              ? SESSION_ENDED
              : LOAD_ERROR,
          )
          return
        }
        const body = await response.json()
        if (!live) return
        setOccasions(body.occasions)
        setForm(profileForm(body))
        setLoaded(profileForm(body))
      })
      .catch(() => live && setError(LOAD_ERROR))
      .finally(() => clearTimeout(timer))
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [])

  const set = (key) => (value) => {
    setSaved(false)
    setForm((current) => ({ ...current, [key]: value }))
  }
  const setIn = (key, sub) => (value) =>
    set(key)({ ...form[key], [sub]: value })
  const setDay = (key, day) => (value) =>
    set(key)(form[key].map((v, i) => (i === day ? value : v)))

  async function save(event) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setSaved(false)
    setWashNow(null)
    try {
      const response = await apiFetch('/api/closet/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profileBody(form, loaded)),
      })
      if (!response.ok) {
        setError(await errorMessage(response))
        return
      }
      const next = profileForm(await response.json())
      const first = CATEGORIES.some(
        (c) =>
          loaded.wears_before_wash[c.value] === '' &&
          next.wears_before_wash[c.value] !== '',
      )
      setForm(next)
      setLoaded(next)
      setSaved(true)
      // The thresholds move what reads as in the wash: the garments list and
      // the badge's counts are read again.
      await refreshGarments(queryClient)
      if (first) setWashNow(await piecesInWash())
    } catch {
      setError('The save did not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  /** `counts.in_hamper` from the Closet list; a failed read says nothing. */
  async function piecesInWash() {
    try {
      const n = (await readCached(queryClient, ADMIN_KEYS.closetGarments))
        .counts?.in_hamper
      return n > 0 ? n : null
    } catch {
      return null
    }
  }

  const header = (
    <AdminPageHeader
      title={adminCopy.closetProfile.title}
      description="what the tagger and the planner know about me"
    />
  )

  if (!form) {
    return (
      <section>
        {header}
        {error ? (
          <p className="admin-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="muted" role="status">
            {slow ? WAKING : 'Loading…'}
          </p>
        )}
      </section>
    )
  }

  const number = (key, label, min, max, hint) => (
    <label className={GARMENT_LABEL}>
      <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
        {label}
      </span>
      <input
        className={field}
        type="number"
        min={min}
        max={max}
        value={form[key]}
        onChange={(e) => set(key)(e.target.value)}
      />
      {hint && <span className="muted">{hint}</span>}
    </label>
  )

  return (
    <section className="closet-profile">
      {header}
      <form className={`garment-form ${PROFILE_FORM}`} onSubmit={save}>
        <Panel title={adminCopy.closetProfile.sizes}>
          <fieldset className={PROFILE_FIELDS_3}>
            <legend className="sr-only">{adminCopy.closetProfile.sizes}</legend>
            {CATEGORIES.map((c) => (
              <label key={c.value} className={GARMENT_LABEL}>
                <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
                  {c.plural}
                </span>
                <input
                  className={field}
                  type="text"
                  maxLength={40}
                  value={form.sizes[c.value]}
                  onChange={(e) => setIn('sizes', c.value)(e.target.value)}
                />
              </label>
            ))}
          </fieldset>
        </Panel>

        <Panel title={adminCopy.closetProfile.coloring}>
          <fieldset className={PROFILE_FIELDS_3}>
            <legend className="sr-only">
              {adminCopy.closetProfile.coloring}
            </legend>
            {COLORING.map(([key, label]) => (
              <label key={key} className={GARMENT_LABEL}>
                <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
                  {label}
                </span>
                <input
                  className={field}
                  type="text"
                  maxLength={40}
                  value={form.coloring[key]}
                  onChange={(e) => setIn('coloring', key)(e.target.value)}
                />
              </label>
            ))}
          </fieldset>
        </Panel>

        <Panel title={adminCopy.closetProfile.washAfter}>
          <fieldset
            className={PROFILE_FIELDS_3}
            aria-describedby="wash-after-help"
          >
            <legend className="sr-only">
              {adminCopy.closetProfile.washAfter}
            </legend>
            {CATEGORIES.map((c) => (
              <label key={c.value} className={GARMENT_LABEL}>
                <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
                  {c.plural}
                </span>
                <input
                  className={field}
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  value={form.wears_before_wash[c.value]}
                  onChange={(e) =>
                    setIn('wears_before_wash', c.value)(e.target.value)
                  }
                />
              </label>
            ))}
          </fieldset>
          <p id="wash-after-help" className="muted m-0">
            {adminCopy.closetProfile.washAfterHelp}
          </p>
        </Panel>

        <Panel title={adminCopy.closetProfile.fitStyle} className="grid gap-3">
          <label className={GARMENT_LABEL}>
            <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
              {adminCopy.closetProfile.buildFit}
            </span>
            <textarea
              className={textarea}
              rows={3}
              maxLength={500}
              value={form.build_fit}
              onChange={(e) => set('build_fit')(e.target.value)}
            />
          </label>
          <label className={GARMENT_LABEL}>
            <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
              {adminCopy.closetProfile.styleWords}
            </span>
            <input
              className={field}
              type="text"
              value={form.style_words}
              placeholder={adminCopy.closetProfile.styleWordsPlaceholder}
              onChange={(e) => set('style_words')(e.target.value)}
            />
            <span className="muted">
              {adminCopy.closetProfile.commaSeparated}
            </span>
          </label>
          <label className={GARMENT_LABEL}>
            <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
              {adminCopy.closetProfile.dislikes}
            </span>
            <input
              className={field}
              type="text"
              value={form.dislikes}
              placeholder={adminCopy.closetProfile.dislikesPlaceholder}
              onChange={(e) => set('dislikes')(e.target.value)}
            />
            <span className="muted">
              {adminCopy.closetProfile.commaSeparated}
            </span>
          </label>
        </Panel>

        <Panel title={adminCopy.closetProfile.usualWeek}>
          <fieldset className={`closet-week ${PROFILE_WEEK}`}>
            <legend className="sr-only">
              {adminCopy.closetProfile.usualWeek}
            </legend>
            {DAYS.map((day, i) => (
              <div key={day} className={`closet-week-day ${PROFILE_DAY}`}>
                <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
                  {day}
                </span>
                <select
                  className={field}
                  aria-label={`${day} occasion`}
                  value={form.weekly_occasions[i]}
                  onChange={(e) =>
                    setDay('weekly_occasions', i)(e.target.value)
                  }
                >
                  {occasions.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    aria-label={`${day} bike`}
                    checked={form.weekly_bike[i]}
                    onChange={(e) => setDay('weekly_bike', i)(e.target.checked)}
                  />{' '}
                  Bike
                </label>
              </div>
            ))}
          </fieldset>
        </Panel>

        <Panel title={adminCopy.closetProfile.seasonsTurn}>
          <fieldset className={PROFILE_FIELDS_2}>
            <legend className="sr-only">
              {adminCopy.closetProfile.seasonsTurn}
            </legend>
            {[
              ['spring_turn', 'Spring'],
              ['autumn_turn', 'Autumn'],
            ].map(([key, label]) => (
              <label key={key} className={GARMENT_LABEL}>
                <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
                  {label}
                </span>
                <input
                  className={field}
                  type="text"
                  inputMode="numeric"
                  placeholder="04-25"
                  pattern="\d{2}-\d{2}"
                  value={form[key]}
                  onChange={(e) => set(key)(e.target.value)}
                />
              </label>
            ))}
          </fieldset>
        </Panel>

        <Panel title={adminCopy.closetProfile.repeatsTagging}>
          <fieldset className={PROFILE_FIELDS_2}>
            <legend className="sr-only">
              {adminCopy.closetProfile.repeatsTagging}
            </legend>
            {number('repeat_top_days', 'Days before a top repeats', 1, 30)}
            {number(
              'repeat_outfit_weeks',
              'Weeks before an outfit repeats',
              1,
              12,
            )}
            {number(
              'tag_budget',
              'Photos tagged a night',
              0,
              50,
              '0 turns the nightly tagging off.',
            )}
            {number(
              'plan_budget',
              adminCopy.closetProfile.planBudget,
              0,
              20,
              adminCopy.closetProfile.planBudgetHelp,
            )}
            <label className={GARMENT_LABEL}>
              <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
                {adminCopy.closetProfile.planDay}
              </span>
              <select
                className={field}
                value={form.plan_day}
                onChange={(e) => set('plan_day')(e.target.value)}
              >
                {WEEKDAY_NAMES.map((name, i) => (
                  <option key={name} value={String(i)}>
                    {name}
                  </option>
                ))}
              </select>
              <span className="muted">
                {adminCopy.closetProfile.planDayHelp}
              </span>
            </label>
            <div className={`${GARMENT_LABEL} ${PROFILE_RANK}`}>
              {/* A 44px row on a phone only (#1335); flex drops the space. */}
              <label className="tap-phone [@media(max-width:700px)]:flex [@media(max-width:700px)]:items-center [@media(max-width:700px)]:gap-2">
                <input
                  type="checkbox"
                  checked={form.rank_images}
                  aria-describedby="rank-images-help"
                  onChange={(e) => set('rank_images')(e.target.checked)}
                />{' '}
                {adminCopy.closetProfile.rankImages}
              </label>
              <span id="rank-images-help" className="muted">
                {adminCopy.closetProfile.rankImagesHelp}
              </span>
            </div>
          </fieldset>
        </Panel>

        {error && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        {saved && (
          <p className="muted" role="status">
            {adminCopy.closetProfile.saved}
          </p>
        )}
        {washNow && (
          <p className="muted" role="status">
            {adminCopy.closetProfile.washNow(washNow)}{' '}
            <Link to="/admin/closet">
              {adminCopy.closetProfile.washNowLink}
            </Link>
            .
          </p>
        )}
        <div className={`garment-form-acts ${GARMENT_FORM_ACTS}`}>
          <button type="submit" className={btn('primary')} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </section>
  )
}
