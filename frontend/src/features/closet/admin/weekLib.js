import { WEEKDAY_LONG } from '../../../lib/formatDate.js'

export const dayName = (iso) => WEEKDAY_LONG.format(new Date(iso))
/** The server's refusal in its own words, else ours. */
export const detailOf = (res, fallback = null) =>
  typeof res.body?.detail === 'string' ? res.body.detail : fallback

/** The week's locked ids, sorted and joined: the hamper read is keyed on it. */
export const lockKeyOf = (week) =>
  [
    ...new Set(
      (week?.days ?? [])
        .map((entry) => entry.plan?.lock)
        .filter(Boolean)
        .map(String),
    ),
  ]
    .sort()
    .join(',')
