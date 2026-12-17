import { changedPayload } from './formDiff.js'

/** The stored row as form state: nulls become empty strings. */
export function toForm(item) {
  return {
    title: item.title ?? '',
    rating: item.rating ?? '',
    favorite: Boolean(item.favorite),
    following: Boolean(item.following),
    is_public: Boolean(item.is_public),
    notes: item.notes ?? '',
    tags: item.tags ?? [],
  }
}

/** Form state as the API wants it. */
function toPayload(form) {
  return {
    title: form.title.trim(),
    rating: form.rating === '' ? null : Number(form.rating),
    favorite: form.favorite,
    following: form.following,
    is_public: form.is_public,
    notes: form.notes === '' ? null : form.notes,
    tags: form.tags,
  }
}

/** Only what changed, so Save sends nothing the page did not touch. */
export function changedFields(item, form) {
  return changedPayload(toPayload(toForm(item)), toPayload(form))
}

/**
 * The server's fields laid over the form, except those the owner has edited
 * since the page last synced: `before` is the form as last synced.
 */
export function syncUntouched(before, current, fresh) {
  return Object.fromEntries(
    Object.keys(fresh).map((key) => [
      key,
      JSON.stringify(before[key]) === JSON.stringify(current[key])
        ? fresh[key]
        : current[key],
    ]),
  )
}

/**
 * A refusal's own words when the API gave them. Callers read it only on the
 * statuses their route uses for a refusal, so a 500's text never shows.
 */
export async function detailOf(response) {
  return response
    .json()
    .then((payload) =>
      typeof payload?.detail === 'string' ? payload.detail : null,
    )
    .catch(() => null)
}
