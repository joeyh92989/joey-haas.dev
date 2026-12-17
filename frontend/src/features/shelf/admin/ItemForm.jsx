import { Link } from 'react-router'
import ShelfConfirm from '../../../components/ShelfConfirm.jsx'
import {
  CARTRIDGE_ERA_PLATFORMS,
  COMPLETENESS_OPTIONS,
  FORMAT_OPTIONS,
  PLATFORM_OPTIONS,
} from '../../../components/ItemForm.jsx'
import TagPicker from '../../../components/TagPicker.jsx'
import {
  ARMED,
  DATA_CHECKBOX,
  DANGER,
  FIELD,
  FORM_ACTIONS,
  FORM_GRID,
  LABEL,
  FORM_PRIMARY,
  TEXTAREA,
} from '../../../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../../../components/detailClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { itemPath } from '../../../lib/spinePaths.js'
import { OWNED_FORMATS, SWITCH_2, TAKE_MAX, TYPES } from './adminItemLib.js'
import RegistryLine from './RegistryLine.jsx'

/** The item edit form: fields, Save and Delete. State and writes live in `useAdminItem`. */
export default function ItemForm({
  id,
  item,
  form,
  setForm,
  set,
  save,
  saving,
  remove,
  applyServerItem,
}) {
  return (
    <form className={FORM_GRID} onSubmit={save}>
      <label htmlFor="title" className={LABEL}>
        {adminCopy.item.title}
      </label>
      <input
        className={FIELD}
        id="title"
        value={form.title}
        onChange={set('title')}
        required
      />

      <label htmlFor="type" className={LABEL}>
        {adminCopy.item.type}
      </label>
      <select
        className={FIELD}
        id="type"
        value={form.type}
        onChange={set('type')}
      >
        {TYPES.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>

      <label htmlFor="year" className={LABEL}>
        {adminCopy.item.year}
      </label>
      <input
        className={FIELD}
        id="year"
        type="number"
        min="1880"
        max="2100"
        value={form.year}
        onChange={set('year')}
      />

      <label htmlFor="owned_format" className={LABEL}>
        {adminCopy.item.format}
      </label>
      <select
        className={FIELD}
        id="owned_format"
        value={form.owned_format}
        onChange={set('owned_format')}
      >
        <option value="">{adminCopy.item.unspecified}</option>
        {OWNED_FORMATS.map((value) => (
          <option key={value} value={value}>
            {value === 'none' ? 'want (not owned)' : value}
          </option>
        ))}
      </select>

      {form.type === 'game' && (
        <>
          <label htmlFor="platform_id" className={LABEL}>
            {adminCopy.item.platform}
          </label>
          <select
            className={FIELD}
            id="platform_id"
            value={form.platform_id}
            onChange={set('platform_id')}
          >
            <option value="">{adminCopy.item.unspecified}</option>
            {PLATFORM_OPTIONS.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>

          <label htmlFor="physical_format" className={LABEL}>
            {adminCopy.item.copyFormat}
          </label>
          <select
            className={FIELD}
            id="physical_format"
            value={form.physical_format}
            onChange={set('physical_format')}
          >
            <option value="">{adminCopy.item.notRecorded}</option>
            {FORMAT_OPTIONS.map(([format, label]) => (
              <option key={format} value={format}>
                {label}
              </option>
            ))}
          </select>
          {item.platform_id === SWITCH_2 && (
            <RegistryLine item={item} onAdopted={applyServerItem} />
          )}

          {/* The code on a Switch 2 label decides the format; the server
                    refuses one that contradicts it. */}
          <label htmlFor="cart_id" className={LABEL}>
            {adminCopy.item.cartId}
          </label>
          <input
            className={FIELD}
            id="cart_id"
            placeholder={adminCopy.item.cartIdPlaceholder}
            value={form.cart_id}
            onChange={set('cart_id')}
          />

          <label htmlFor="region" className={LABEL}>
            {adminCopy.item.region}
          </label>
          <input
            className={FIELD}
            id="region"
            placeholder={adminCopy.item.regionPlaceholder}
            maxLength={4}
            value={form.region}
            onChange={set('region')}
          />

          {CARTRIDGE_ERA_PLATFORMS.includes(Number(form.platform_id)) && (
            <>
              <label htmlFor="completeness" className={LABEL}>
                {adminCopy.item.completeness}
              </label>
              <select
                className={FIELD}
                id="completeness"
                value={form.completeness}
                onChange={set('completeness')}
              >
                <option value="">{adminCopy.item.unspecified}</option>
                {COMPLETENESS_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </>
          )}
        </>
      )}

      <label htmlFor="acquired_at" className={LABEL}>
        {adminCopy.item.acquired}
      </label>
      <input
        className={FIELD}
        id="acquired_at"
        type="date"
        value={form.acquired_at}
        onChange={set('acquired_at')}
      />

      {/* On a linked item a metadata refresh overwrites this: the source
              is the truth for a release date, since announced dates move. */}
      <label htmlFor="release_date" className={LABEL}>
        {adminCopy.item.releaseDate}
      </label>
      <input
        className={FIELD}
        id="release_date"
        type="date"
        value={form.release_date}
        onChange={set('release_date')}
      />

      <label htmlFor="rating" className={LABEL}>
        {adminCopy.item.rating}
      </label>
      <input
        className={FIELD}
        id="rating"
        type="number"
        min="1"
        max="10"
        value={form.rating}
        onChange={set('rating')}
      />

      <label htmlFor="notes" className={LABEL}>
        {adminCopy.item.notes}
      </label>
      <textarea
        className={TEXTAREA}
        id="notes"
        rows="3"
        value={form.notes}
        onChange={set('notes')}
      />

      <label htmlFor="take" className={LABEL}>
        {adminCopy.item.take}
      </label>
      <div className="flex flex-col gap-1">
        <textarea
          className={TEXTAREA}
          id="take"
          rows="2"
          maxLength={TAKE_MAX}
          aria-describedby="take-count"
          value={form.take}
          onChange={set('take')}
        />
        <span
          id="take-count"
          className="font-mono text-xs text-muted-foreground"
        >
          {form.take.length} / {TAKE_MAX}
        </span>
      </div>

      <label htmlFor="favorite" className={LABEL}>
        {adminCopy.item.favorite}
      </label>
      <input
        className={DATA_CHECKBOX}
        id="favorite"
        type="checkbox"
        checked={form.favorite}
        onChange={set('favorite')}
      />

      <label htmlFor="is_public" className={LABEL}>
        {adminCopy.item.isPublic}
      </label>
      <input
        className={DATA_CHECKBOX}
        id="is_public"
        type="checkbox"
        checked={form.is_public}
        onChange={set('is_public')}
      />
      {item.is_public && (
        <>
          <span aria-hidden="true" className="hidden min-[560px]:block" />
          <Link className={RUNNING_TEXT_LINK} to={itemPath(item)}>
            {adminCopy.publish.viewPublic}
          </Link>
        </>
      )}

      {form.type === 'game' && (
        <TagPicker
          type="game"
          value={form.tags}
          onChange={(tags) => setForm((current) => ({ ...current, tags }))}
        />
      )}

      <div className={FORM_ACTIONS}>
        <button type="submit" className={FORM_PRIMARY} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <ShelfConfirm
          ids={[id]}
          title={item.title}
          className={DANGER}
          armedClassName={ARMED}
          onConfirm={remove}
        />
      </div>
    </form>
  )
}
