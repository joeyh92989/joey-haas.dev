import { changedPayload } from './formDiff.js'

// A comic has its own page (`AdminComic`), so it is not offered here.
export const TYPES = ['game', 'movie', 'boardgame']
export const OWNED_FORMATS = [
  'physical',
  'digital',
  'subscription',
  'borrowed',
  'none',
]

/** Fields the form owns. Anything absent here is never sent on save. */
const EDITABLE = [
  'type',
  'title',
  'year',
  'rating',
  'owned_format',
  'favorite',
  'notes',
  'take',
  'is_public',
  'platform_id',
  'physical_format',
  'cart_id',
  'region',
  'completeness',
  'acquired_at',
  'release_date',
  'tags',
]

/** Fields only a game has; the form hides them for any other type (#971, #1035). */
const GAME_ONLY = [
  'platform_id',
  'physical_format',
  'cart_id',
  'region',
  'completeness',
  'tags',
]

/** The fields the form shows for this type, so a hidden edit is never sent (#1035). */
const editableFor = (type) =>
  type === 'game'
    ? EDITABLE
    : EDITABLE.filter((key) => !GAME_ONLY.includes(key))

/** A form value as the API wants it: an empty string means "not set". */
const orNull = (value) => (value === '' ? null : value)

/** An item as form state: nulls become empty strings so inputs stay controlled. */
export function toForm(item) {
  return {
    type: item.type,
    title: item.title ?? '',
    year: item.year ?? '',
    rating: item.rating ?? '',
    owned_format: item.owned_format ?? '',
    favorite: Boolean(item.favorite),
    notes: item.notes ?? '',
    take: item.take ?? '',
    is_public: Boolean(item.is_public),
    platform_id: item.platform_id ?? '',
    physical_format: item.physical_format ?? '',
    cart_id: item.cart_id ?? '',
    region: item.region ?? '',
    completeness: item.completeness ?? '',
    acquired_at: item.acquired_at ?? '',
    release_date: item.release_date ?? '',
    tags: item.tags ?? [],
  }
}

/** Form state back to API shape: empty strings become null again. */
function toPayload(form) {
  return {
    type: form.type,
    title: form.title.trim(),
    year: form.year === '' ? null : Number(form.year),
    rating: form.rating === '' ? null : Number(form.rating),
    owned_format: form.owned_format === '' ? null : form.owned_format,
    favorite: form.favorite,
    notes: form.notes === '' ? null : form.notes,
    take: form.take.trim() === '' ? null : form.take.trim(),
    is_public: form.is_public,
    platform_id: form.platform_id === '' ? null : Number(form.platform_id),
    physical_format: orNull(form.physical_format),
    cart_id: orNull(form.cart_id.trim()),
    region: orNull(form.region.trim()),
    completeness: orNull(form.completeness),
    acquired_at: orNull(form.acquired_at),
    release_date: orNull(form.release_date),
    tags: form.tags,
  }
}

/**
 * Only what actually changed.
 *
 * PATCH accepts every field, so sending the whole form would work — but it
 * would also overwrite anything the form does not manage with whatever it
 * happened to render, and quietly re-save fields the user never touched.
 */
export function changedFields(original, form) {
  const after = toPayload(form)
  return changedPayload(
    toPayload(toForm(original)),
    after,
    editableFor(after.type),
  )
}

/** The public take's cap; the API refuses anything longer. */
export const TAKE_MAX = 200

export const SWITCH_2 = 508
