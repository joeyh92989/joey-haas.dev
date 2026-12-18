/**
 * The garment page's cutout switch (#852): the route's call and the line
 * under the switch. No React.
 */
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch } from './api.js'

const copy = adminCopy.closetCutout

/** `PUT /api/closet/garments/{id}/cutout`: the server answers `{cutout_state}`. */
export function setCutout(id, enabled, { signal } = {}) {
  return apiFetch(`/api/closet/garments/${id}/cutout`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
    signal,
  })
}

/** The cutout state a garment carries; a payload without one is `none`. */
export function cutoutState(garment) {
  return garment?.cutout_state ?? 'none'
}

/** The line under the switch, in the state's words. A rejected cutout whose
 * preview loaded says the preview shows it; one whose preview failed has no
 * kept bytes, so it offers no way to use it. */
export function cutoutLine(
  garment,
  { previewShown = false, previewFailed = false } = {},
) {
  const state = cutoutState(garment)
  if (state === 'rejected' && previewFailed) return copy.rejectedNoPreview
  if (state === 'rejected' && previewShown) return copy.rejectedPreview
  return copy[state] ?? copy.none
}

/** Off cutouts keep their stored bytes and rejected ones may keep them; the
 * preview shows what was kept. */
export function hasCutoutPreview(garment) {
  const state = cutoutState(garment)
  return state === 'off' || state === 'rejected'
}

/** Only a stored cutout (ready, off, rejected) can be switched. */
export function canSwitchCutout(garment) {
  return cutoutState(garment) !== 'none'
}
