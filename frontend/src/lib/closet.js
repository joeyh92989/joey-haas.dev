/**
 * The Closet's pure helpers: labels, the season window, the tile's stat line
 * and the page's filter. No React, and no fetches but `runPlanQueue`, so each
 * is tested alone.
 */
import { adminCopy } from '../content/adminCopy.js'
import { API_URL, apiFetch } from './api.js'
import { DAY, DENVER_TIME, WEEKDAY_LONG_DAY, denverDay } from './formatDate.js'

/** The grid/list choice, under the admin namespace like the shelf's own. */
export const VIEW_PREF = 'shelf.admin.closet.view'

/**
 * One photo's byte cap, checked before uploading: `MAX_PHOTO_BYTES` in
 * backend/closet/images.py is the authority (a 413 past it).
 */
export const MAX_PHOTO_BYTES = 14 * 1024 * 1024

/** What ＋ Camera offers: the formats the upload route accepts. */
export const PHOTO_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif'

/** The first file over the byte cap, as the owner's sentence, or null. */
export function oversizePhoto(files) {
  const big = files.find((file) => file.size > MAX_PHOTO_BYTES)
  if (!big) return null
  const cap = MAX_PHOTO_BYTES / (1024 * 1024)
  return `${big.name} is too large: at most ${cap} MB a photo.`
}

/** The garment slots, in the order the form and the chips show them. */
export const CATEGORIES = [
  { value: 'top', label: 'Top', plural: 'Tops' },
  { value: 'mid', label: 'Mid', plural: 'Mids' },
  { value: 'outer', label: 'Outer', plural: 'Outer' },
  { value: 'bottom', label: 'Bottom', plural: 'Bottoms' },
  { value: 'shoes', label: 'Shoes', plural: 'Shoes' },
  { value: 'accessory', label: 'Accessory', plural: 'Accessories' },
]

/** The statuses, in chip order. `untagged` is the upload's, never chosen. */
export const STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'packed', label: 'Packed' },
  { value: 'untagged', label: 'Untagged' },
  { value: 'listed', label: 'Listed' },
  { value: 'gone', label: 'Gone' },
]

/** What a hand save may set (`HAND_STATUSES` in closet/routes.py). */
export const HAND_STATUSES = STATUSES.filter((s) => s.value !== 'untagged')

/** Warm and Smart: the attribute chips, 4 or 5 on their 1–5 scale. */
const HIGH = 4

/** The tag queue gives a garment up after this many unusable answers. */
export const MAX_ATTEMPTS = 3

/**
 * How many photos one Tag now call tags: mirrors `BATCH_SIZE` in
 * `backend/closet/tag.py`. A longer queue takes more than one press.
 */
export const TAG_BATCH_SIZE = 10

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** A month number, 1 to 12, as its short name. */
export function monthName(month) {
  return MONTHS[month - 1]
}

/**
 * A garment's months as a window: "Oct–Mar" across the new year, runs
 * joined with commas, "all year" for every month, null for none.
 *
 * @param {number[]} seasons Months, 1 to 12.
 */
export function seasonLabel(seasons) {
  const months = new Set((seasons ?? []).filter((m) => m >= 1 && m <= 12))
  if (months.size === 0) return null
  if (months.size === 12) return 'all year'
  const next = (m) => (m % 12) + 1
  const prev = (m) => ((m + 10) % 12) + 1
  const runs = []
  for (let m = 1; m <= 12; m += 1) {
    if (!months.has(m) || months.has(prev(m))) continue
    let end = m
    while (months.has(next(end))) end = next(end)
    runs.push(end === m ? monthName(m) : `${monthName(m)}–${monthName(end)}`)
  }
  return runs.join(', ')
}

/** A 'YYYY-MM-DD' day as "Nov 6", read in UTC like formatDate. */
export function shortDate(day) {
  return DAY.format(new Date(day))
}

/** The month a packed garment comes back, from `back_on` ("2027-05-01"). */
export function backMonth(backOn) {
  if (!backOn) return null
  const month = Number(backOn.slice(5, 7))
  return month >= 1 && month <= 12 ? monthName(month) : null
}

/** The slot's label, or null for a garment not yet given one. */
export function categoryLabel(category) {
  return CATEGORIES.find((c) => c.value === category)?.label ?? null
}

/** The garment's name, or what stands in for one before it has details. */
export function garmentTitle(garment) {
  if (garment.name) return garment.name
  return garment.status === 'untagged' ? 'Untagged · add details' : 'Unnamed'
}

/**
 * The tile's one stat line: the queue position story for an untagged
 * garment, the return month for a packed one, else wears and the season.
 */
export function statLine(garment) {
  if (garment.status === 'untagged') {
    if (garment.tag_source === 'manual') return 'Add details by hand'
    if (garment.tag_attempts >= MAX_ATTEMPTS)
      return 'Tagging gave up · add by hand'
    return 'In the tag queue'
  }
  if (garment.status === 'packed') {
    const month = backMonth(garment.back_on)
    return month ? `Packed · back in ${month}` : 'Packed'
  }
  if (garment.status === 'listed') return 'Listed for sale'
  if (garment.status === 'gone') return 'Gone'
  const worn = `Worn ${garment.wears_12mo}×`
  const window = seasonLabel(garment.seasons)
  return window && window !== 'all year' ? `${worn} · ${window}` : worn
}

/**
 * The photo's URL on the API, or null for a garment without one. The API
 * stores 800px; `{ size: 'thumb' }` asks for the 400px grid rendition, which
 * tiles and table rows use. The garment's `image` already carries `?v=`.
 */
export function imageUrl(garment, { size } = {}) {
  if (!garment.image) return null
  const url = `${API_URL}${garment.image}`
  if (size !== 'thumb') return url
  return `${url}${url.includes('?') ? '&' : '?'}size=thumb`
}

/** A garment is dark when its main colour's luma (0.299R + 0.587G + 0.114B
 * over 255, gamma-encoded as Pillow's `L`) is under this: black 0.11, navy
 * 0.18, brown 0.40, grey 0.50. A dark cutout gets a light chip in the dark
 * theme (#852). */
export const DARK_LUMA = 0.25

/** True when the piece's image URL asks for the cutout rendition. The server
 * decides once (`variant=cutout` only when the cutout is ready), so no field
 * is needed on every payload. */
export function isCutout(piece) {
  const image = piece?.image
  if (!image) return false
  const query = image.split('?')[1]
  return (
    Boolean(query) && new URLSearchParams(query).get('variant') === 'cutout'
  )
}

/** Whether a `#rgb` or `#rrggbb` colour is dark (luma under `DARK_LUMA`). A
 * missing or unreadable colour is not dark. */
export function isDarkGarment(hex) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex ?? '')
  if (!m) return false
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < DARK_LUMA
}

/** The stored photo's URL path: `variant=cutout` taken off, whatever else the
 * query holds. */
export function originalImage(image) {
  if (!image) return image
  const [path, query] = image.split('?')
  if (!query) return image
  const params = new URLSearchParams(query)
  params.delete('variant')
  const rest = params.toString()
  return rest ? `${path}?${rest}` : path
}

/** `imageUrl` for the original photo, never the cutout: the garment page
 * shows the photo that the Cutout switch toggles for tiles and boards. */
export function originalImageUrl(garment, options) {
  return imageUrl({ ...garment, image: originalImage(garment?.image) }, options)
}

/**
 * The default filter: Active pressed, and untagged pieces kept too, so a
 * fresh upload shows before the tag queue reaches it. `untaggedToo` marks
 * that default; `settleFilter` drops it once the owner presses a status chip.
 */
export const DEFAULT_FILTER = {
  status: 'active',
  untaggedToo: true,
  category: null,
  warm: false,
  smart: false,
  needsDetails: false,
  checkWarmth: false,
  inHamper: false,
}

/** An active or packed piece in the hamper: what `counts.in_hamper` counts
 * (a listed or gone piece has no laundry). `in_hamper` is the server's word:
 * put there by hand, or derived from the wears (#832). */
export function inHamper(garment) {
  return (
    Boolean(garment.in_hamper) &&
    (garment.status === 'active' || garment.status === 'packed')
  )
}

/** The garments the filter keeps, in the order given. `flagged` is the set
 * of ids turned down as too cold or too warm (`warmthFlagged`), read only by
 * the Check warmth filter. */
export function filterGarments(garments, filter, flagged = new Set()) {
  return garments.filter(
    (g) =>
      (!filter.status ||
        g.status === filter.status ||
        (filter.untaggedToo && g.status === 'untagged')) &&
      (!filter.category || g.category === filter.category) &&
      (!filter.warm || (g.warmth ?? 0) >= HIGH) &&
      (!filter.smart || (g.formality ?? 0) >= HIGH) &&
      (!filter.needsDetails || lacksDetails(g)) &&
      (!filter.checkWarmth || flagged.has(g.id)) &&
      (!filter.inHamper || inHamper(g)),
  )
}

/** An active piece missing its warmth or formality: the planner's filter
 * leaves it out while a tagged piece fits. Graphic is not a details field
 * (`closet.domain.is_tagged` agrees). */
export function lacksDetails(garment) {
  return (
    garment.status === 'active' &&
    (garment.warmth == null || garment.formality == null)
  )
}

/** The filter that shows exactly the pieces that need details. */
export const NEEDS_DETAILS_FILTER = {
  ...DEFAULT_FILTER,
  status: 'active',
  untaggedToo: false,
  needsDetails: true,
}

/** The button's words: "1 piece needs details", "3 pieces need details". */
export function needsDetailsLabel(count) {
  return count === 1
    ? adminCopy.closet.needsDetailsOne
    : adminCopy.closet.needsDetailsMany.replace('{n}', String(count))
}

/** The filter that shows exactly the pieces in the hamper, active and packed
 * alike, so no status chip is pressed. */
export const HAMPER_FILTER = {
  ...DEFAULT_FILTER,
  status: null,
  untaggedToo: false,
  inHamper: true,
}

/** The button's words: "In the hamper: 3". */
export function hamperLabel(count) {
  return adminCopy.closetLaundry.hamperChip(count)
}

/** The ids of pieces turned down as too cold or too warm in the last 60
 * days (`temperature_flags` from the list), a suggestion to check their
 * warmth tag. Nothing here edits a tag. */
export function warmthFlagged(closet) {
  return new Set((closet?.temperature_flags ?? []).map((f) => f.garment_id))
}

/** The active pieces among `flagged`: what the Check warmth button counts. */
export function warmthToCheck(garments, flagged) {
  return garments.filter((g) => g.status === 'active' && flagged.has(g.id))
}

/** The filter that shows exactly the pieces whose warmth is worth checking. */
export const CHECK_WARMTH_FILTER = {
  ...DEFAULT_FILTER,
  status: 'active',
  untaggedToo: false,
  checkWarmth: true,
}

/** The button's words: "Check warmth: 3". */
export function checkWarmthLabel(count) {
  return adminCopy.closet.checkWarmth.replace('{n}', String(count))
}

/**
 * The filter after the chips report a change. Pressing (or clearing) a
 * status chip ends the default's extra untagged pieces: a chip filters
 * strictly.
 */
export function settleFilter(previous, next) {
  return next.status === previous.status
    ? next
    : {
        ...next,
        untaggedToo: false,
        needsDetails: false,
        checkWarmth: false,
        inHamper: false,
      }
}

/** The chips' counts, each from the whole closet as the shelf's are. */
export function chipCounts(garments) {
  const count = (test) => garments.filter(test).length
  return {
    status: Object.fromEntries(
      STATUSES.map((s) => [s.value, count((g) => g.status === s.value)]),
    ),
    category: Object.fromEntries(
      CATEGORIES.map((c) => [c.value, count((g) => g.category === c.value)]),
    ),
    warm: count((g) => (g.warmth ?? 0) >= HIGH),
    smart: count((g) => (g.formality ?? 0) >= HIGH),
  }
}

/** The header's subline: "143 pieces · 86 active · 41 packed · 16 untagged". */
export function countsLine(counts) {
  if (!counts) return null
  const parts = [`${counts.total} ${counts.total === 1 ? 'piece' : 'pieces'}`]
  for (const key of ['active', 'packed', 'untagged']) {
    if (counts[key]) parts.push(`${counts[key]} ${key}`)
  }
  return parts.join(' · ')
}

/**
 * `POST /api/closet/tag`'s answer in words: how many were tagged, what is
 * still queued, and the route's note when the model could not answer.
 *
 * @param {{tagged: number, calls: number, note: string|null, remaining: number}} body
 */
export function tagResult(body) {
  if (body.note) return body.note
  if (body.calls === 0) return 'nothing was waiting to be tagged'
  const queued =
    body.remaining > 0 ? `, ${body.remaining} still queued` : ', queue empty'
  return `${body.tagged} tagged${queued}`
}

/** A comma-separated line as its words, blanks dropped. */
export function splitWords(text) {
  return text
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean)
}

/** The profile form's state from `GET /api/closet/profile`. */
export function profileForm(body) {
  const keyed = (values, keys) =>
    Object.fromEntries(keys.map((key) => [key, values?.[key] ?? '']))
  return {
    sizes: keyed(
      body.sizes,
      CATEGORIES.map((c) => c.value),
    ),
    coloring: keyed(body.coloring, ['hair', 'skin', 'undertone']),
    build_fit: body.build_fit ?? '',
    style_words: (body.style_words ?? []).join(', '),
    dislikes: (body.dislikes ?? []).join(', '),
    weekly_occasions: [...body.weekly_occasions],
    weekly_bike: [...body.weekly_bike],
    spring_turn: body.spring_turn,
    autumn_turn: body.autumn_turn,
    repeat_top_days: String(body.repeat_top_days),
    repeat_outfit_weeks: String(body.repeat_outfit_weeks),
    tag_budget: String(body.tag_budget),
    plan_budget: String(body.plan_budget),
    plan_day: String(body.plan_day ?? 6),
    // Wears before a wash by category; blank means never by itself (#832).
    wears_before_wash: Object.fromEntries(
      CATEGORIES.map((c) => [
        c.value,
        body.wears_before_wash?.[c.value] == null
          ? ''
          : String(body.wears_before_wash[c.value]),
      ]),
    ),
    rank_images: body.rank_images === true,
  }
}

/** A number field's value: blank is null (the route refuses it), never 0. */
function numberOrNull(value) {
  return String(value ?? '').trim() === '' ? null : Number(value)
}

/**
 * The whole profile as one PATCH body; the route drops blank sizes.
 * `rank_images` is a production setting kept beside the profile, so it is sent
 * only when `loaded` (the form as loaded or last saved) differs, never as a
 * side effect of saving another field.
 */
export function profileBody(form, loaded) {
  const { rank_images: ranking, ...rest } = form
  return {
    ...(loaded && loaded.rank_images === ranking
      ? {}
      : { rank_images: ranking }),
    ...rest,
    build_fit: form.build_fit.trim() || null,
    style_words: splitWords(form.style_words),
    dislikes: splitWords(form.dislikes),
    repeat_top_days: numberOrNull(form.repeat_top_days),
    repeat_outfit_weeks: numberOrNull(form.repeat_outfit_weeks),
    tag_budget: numberOrNull(form.tag_budget),
    plan_budget: numberOrNull(form.plan_budget),
    plan_day: Number(form.plan_day),
    wears_before_wash: Object.fromEntries(
      Object.entries(form.wears_before_wash)
        .filter(([, value]) => String(value).trim() !== '')
        .map(([category, value]) => [category, Number(value)]),
    ),
  }
}

/**
 * The wears a category takes before a piece goes in the wash (#832), from the
 * profile's `wears_before_wash`; null when it has no threshold.
 */
export function washThreshold(thresholds, category) {
  const n = thresholds?.[category]
  return Number.isInteger(n) && n > 0 ? n : null
}

/** The weekdays as the profile's `plan_day` counts them: Monday is 0. */
export const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]

/** Today's occasion chips, in the order `OCCASIONS` in closet/domain.py lists them. */
export const OCCASION_LABELS = {
  office: 'Office',
  wfh: 'WFH',
  date: 'Date',
  weekend: 'Weekend',
  travel: 'Travel',
  event: 'Event',
}

/** Not this…'s reason chips: `NOT_THIS` in closet/rank.py holds the keys. */
export const NOT_THIS_REASONS = [
  { value: 'too_warm', label: 'Too warm' },
  { value: 'too_cold', label: 'Too cold' },
  { value: 'too_formal', label: 'Too formal' },
  { value: 'too_casual', label: 'Too casual' },
  { value: 'not_together', label: 'Not those together' },
  { value: 'tired', label: 'Tired of it' },
  { value: 'other', label: 'Other' },
]

/**
 * The Denver calendar day, 'YYYY-MM-DD', of an ISO instant such as
 * created_at; null when the instant does not parse.
 */
export function ownerDay(instant) {
  return denverDay(instant)
}

/** A plan's day, 'YYYY-MM-DD', as "Monday, Nov 9". */
export function longDate(day) {
  return WEEKDAY_LONG_DAY.format(new Date(day))
}

/**
 * When the plan was made, in words: "planned just now" after a re-plan,
 * "planned last night" for the nightly job's (made before the plan's day
 * began in Denver), else the time of day.
 */
export function plannedWords(plan, justNow) {
  if (justNow) return 'planned just now'
  if (!plan?.planned_at) return null
  const at = new Date(plan.planned_at)
  if (Number.isNaN(at.getTime())) return null
  const madeOn = denverDay(at)
  if (madeOn < plan.day) return 'planned last night'
  const time = DENVER_TIME.format(at)
  return `planned at ${time}`
}

/**
 * One line per slot the planner relaxed a rule to fill, in slot order, naming
 * the steps in the order it tried them. Plans stored before `relaxed` existed
 * have none.
 */
export function relaxedLines(plan) {
  const relaxed = plan.relaxed ?? {}
  const copy = adminCopy.closetToday
  return CATEGORIES.flatMap((c) => {
    const steps = (relaxed[c.value] ?? [])
      .map((step) => copy.relaxedSteps[step])
      .filter(Boolean)
    if (!steps.length) return []
    const named =
      steps.length === 1
        ? steps[0]
        : `${steps.slice(0, -1).join(', ')} and ${steps.at(-1)}`
    return [
      copy.relaxedLine
        .replace('{slot}', copy.slotNames[c.value] ?? c.plural.toLowerCase())
        .replace('{steps}', named),
    ]
  })
}

/**
 * The footnote line saying the plan was ranked from photos, or null: for a
 * plan ranked from text, and for plans stored before `photos` existed.
 */
export function photosLine(plan) {
  const photos = plan.photos
  if (!photos) return null
  const copy = adminCopy.closetToday
  const pieces = photos.sent === 1 ? copy.photosPiece : copy.photosPieces
  const without = photos.without
    ? copy.photosWithout.replace('{n}', photos.without)
    : ''
  return copy.photosLine
    .replace('{n}', photos.sent)
    .replace('{pieces}', pieces)
    .replace('{without}', without)
}

/**
 * The line saying the outfits share a top, or null. `plan.short.top` is the
 * number of tops that fit (the one source for N); without it (a repeat the
 * pool did not force) the line carries no count. Plans stored before these
 * keys existed have neither.
 */
export function sharedTopLine(plan, when = 'today') {
  if (!plan.shared_top) return null
  const copy = adminCopy.closetToday
  const n = plan.short?.top
  if (n === undefined) return at(copy.sharedTopNoCount, when)
  return at(
    n === 1 ? copy.sharedTopOne : copy.sharedTop.replace('{n}', String(n)),
    when,
  )
}

/** A line's "today", worded for another day ("on Saturday"). */
const at = (line, when) =>
  when === 'today' ? line : line.replace('today', when)

/**
 * "Only N … fit today." for a core slot still under the minimum pool. Outer,
 * mid and accessory are short by nature and get no line on Today; tops are
 * left to the shared-top line when the outfits share one. What-if passes
 * `when` ("on Saturday") and `layers`, so every slot its funnel marks short
 * has a line, outer and mid included.
 *
 * @param {object} plan
 * @param {{when?: string, layers?: boolean}} [options]
 */
export function shortLines(plan, { when = 'today', layers = false } = {}) {
  const short = plan.short ?? {}
  const copy = adminCopy.closetToday
  const names = layers
    ? { ...copy.shortLayerNames, ...copy.shortNames }
    : copy.shortNames
  return Object.keys(names).flatMap((slot) => {
    const n = short[slot]
    if (n === undefined || (slot === 'top' && plan.shared_top)) return []
    const [one, many] = names[slot]
    if (n === 0) return [at(`No ${many} fit today.`, when)]
    return [
      at(
        n === 1 ? `Only 1 ${one} fits today.` : `Only ${n} ${many} fit today.`,
        when,
      ),
    ]
  })
}

/** The footnote: what the plan chose from, and when it was made. */
export function footnoteLine(plan, justNow) {
  const note = plan.footnote ?? {}
  const parts = [`${note.active ?? 0} active`, `${note.fit ?? 0} in play`]
  if (note.skipped_recent) {
    parts.push(`${note.skipped_recent} skipped as worn this week`)
  }
  const words = plannedWords(plan, justNow)
  if (words) parts.push(words)
  return parts.join(' · ')
}

/**
 * An outfit with one slot's tile replaced by the owner's choice. Nothing is
 * re-ranked; the reason says so once per slot.
 */
export function swapTile(outfit, tile) {
  const note = `(you swapped the ${tile.slot})`
  const reason = outfit.reason ?? ''
  return {
    ...outfit,
    garments: outfit.garments.map((g) => (g.slot === tile.slot ? tile : g)),
    reason: reason.includes(note) ? reason : `${reason} ${note}`.trim(),
  }
}

/** The outfit as `POST /api/closet/wore` takes it. */
export function woreGarments(outfit) {
  return outfit.garments.map((g) => ({ slot: g.slot, id: g.id }))
}

/**
 * Whether today's recorded outfit (`worn.garments`) is `outfit`: the same
 * pieces in the same slots, in any order. A worn record without garments
 * matches nothing, so the page never claims an outfit it cannot see.
 */
export function sameOutfit(worn, outfit) {
  if (!worn?.garments || !outfit?.garments) return false
  const keys = (garments) => garments.map((g) => `${g.slot}:${g.id}`).sort()
  const a = keys(worn.garments)
  const b = keys(outfit.garments)
  return a.length === b.length && a.every((key, i) => key === b[i])
}

const TEMPLATE_NOTE = 'picked without the model'

/**
 * The line under an outfit. A template outfit keeps its reason -- it
 * carries "You locked the …" and the swap note -- and says it was picked
 * without the model.
 */
export function outfitReason(outfit) {
  const reason = (outfit.reason ?? '').trim()
  if (outfit.ranked_by !== 'template') return reason
  if (!reason) return TEMPLATE_NOTE
  if (/[.!?]$/.test(reason)) return `${reason} Picked without the model.`
  return `${reason} · ${TEMPLATE_NOTE}`
}

/**
 * Try now: `POST /api/closet/plans/queue/run` gives the next waiting plan one
 * model call; `target` (`{day, occasion, bike}`, the plan on screen) is
 * drained first when it is waiting. `busy` is the 409 (the nightly step or a week plan holds the
 * lock); a failed request resolves `{ ok: false }`.
 *
 * @param {{day: string, occasion: string, bike: boolean}|null} [target]
 * @returns {Promise<{ok: boolean, busy: boolean, status: number,
 *   moved: string[]}>} `moved` is the later days of the target's week the
 *   follow-on check planned again (#563); empty without a target.
 */
export async function runPlanQueue(target = null) {
  const response = await apiFetch('/api/closet/plans/queue/run', {
    method: 'POST',
    ...(target && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(target),
    }),
  })
  let moved = []
  if (response.ok) {
    try {
      const body = await response.json()
      if (Array.isArray(body?.moved)) moved = body.moved
    } catch {
      // An answer with no body: nothing moved.
    }
  }
  return {
    ok: response.ok,
    busy: response.status === 409,
    status: response.status,
    moved,
  }
}

/** One page of worn days is this many; the API takes 1 to 100. */
export const HISTORY_PAGE = 30

/**
 * `GET /api/closet/history`: worn days, newest first.
 *
 * @param {{limit?: number, offset?: number}} [page]
 * @returns {Promise<{days: object[], total: number, limit: number, offset: number}>}
 * @throws When the read fails.
 */
export async function loadHistory({ limit = HISTORY_PAGE, offset = 0 } = {}) {
  const response = await apiFetch(
    `/api/closet/history?limit=${limit}&offset=${offset}`,
  )
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/**
 * `POST /api/closet/wore` for any day in the window: `body` is the route's
 * (`day`, `occasion`, `bike`, `source`, `garments`). `busy` is the 409 (the
 * planner holds the lock); `moved` is the later days it planned again.
 *
 * @param {object} body
 * @returns {Promise<{ok: boolean, busy: boolean, status: number,
 *   moved: string[]}>}
 */
export async function recordWore(body) {
  const response = await apiFetch('/api/closet/wore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let moved = []
  if (response.ok) {
    try {
      const answer = await response.json()
      if (Array.isArray(answer?.moved)) moved = answer.moved
    } catch {
      // An answer with no body: nothing moved.
    }
  }
  return {
    ok: response.ok,
    busy: response.status === 409,
    status: response.status,
    moved,
  }
}

/**
 * `DELETE /api/closet/wore/{day}`: undo a day's wear. 404 means there was
 * none, which `missing` tells apart from a failure.
 *
 * @param {string} day A 'YYYY-MM-DD' day.
 * @returns {Promise<{ok: boolean, missing: boolean, status: number}>}
 */
export async function deleteWore(day) {
  const response = await apiFetch(`/api/closet/wore/${day}`, {
    method: 'DELETE',
  })
  return {
    ok: response.ok,
    missing: response.status === 404,
    status: response.status,
  }
}

/** The outfit board's order (the backend's `SLOT_ORDER`): the funnel's columns. */
const BOARD_ORDER = ['outer', 'mid', 'top', 'bottom', 'shoes', 'accessory']
const labelOf = (key) => categoryLabel(key) ?? key

/** The funnel's rules in the order closet/domain.py's `RULES` runs them. */
const FUNNEL_RULES = [
  'turned_down',
  'laundry',
  'held',
  'season',
  'formality',
  'tagged',
  'bike',
  'repeat',
]

/** The steps a short slot relaxes, in the order `RELAX_STEPS` tries them. */
const FUNNEL_RELAX_STEPS = ['formality', 'season', 'untagged']

/**
 * The funnel table for a plan (#552, #553), or null when the plan has no
 * `funnel` (a body stored before it existed). Slots run in `CATEGORIES`
 * order. Rows are "in the closet", the union of stage keys in rule order, the
 * union of relaxed steps in step order, then the pool. A stage cell is
 * `{ count, cut }` (`cut` = pieces the rule removed, 0 when none), `null` for
 * a slot the rule does not apply to; a fixed slot is `null` everywhere but
 * the pool row, where it is `{ fixed }`. A relaxed cell is `{ count }` or
 * `null` (the slot did not relax that step).
 *
 * @param {{funnel?: object|null, occasion?: string}|null} plan
 * @returns {{slots: object[], rows: object[], summary: object}|null}
 */
export function funnelTable(plan) {
  const funnel = plan?.funnel
  if (!funnel) return null
  const slots = BOARD_ORDER.filter((key) => funnel[key]).map((key) => ({
    key,
    label: labelOf(key),
    fixed: funnel[key].fixed ?? null,
    short: Boolean(funnel[key].short),
  }))
  if (!slots.length) return null
  const of = (slot) => funnel[slot.key]
  const rows = [
    {
      kind: 'total',
      key: 'total',
      cells: slots.map((s) => (s.fixed ? null : { count: of(s).total })),
    },
  ]
  for (const key of FUNNEL_RULES) {
    const stages = slots.map((s) => of(s).stages?.find((st) => st.rule === key))
    const first = stages.find(Boolean)
    if (!first) continue
    const numbers = { ...first }
    delete numbers.count
    delete numbers.rule
    rows.push({
      kind: 'stage',
      key,
      numbers,
      cells: slots.map((s, i) => {
        const stage = stages[i]
        if (!stage) return null
        const list = of(s).stages
        const before = list[list.indexOf(stage) - 1]?.count ?? of(s).total
        return { count: stage.count, cut: before - stage.count }
      }),
    })
  }
  for (const key of FUNNEL_RELAX_STEPS) {
    const steps = slots.map((s) => of(s).relaxed?.find((r) => r.step === key))
    const first = steps.find(Boolean)
    if (!first) continue
    rows.push({
      kind: 'relaxed',
      key,
      numbers: { low: first.low, high: first.high },
      cells: steps.map((step) => (step ? { count: step.count } : null)),
    })
  }
  rows.push({
    kind: 'pool',
    key: 'pool',
    cells: slots.map((s) =>
      s.fixed
        ? { fixed: s.fixed }
        : { count: of(s).pool, short: Boolean(of(s).short) },
    ),
  })
  const relaxedSlots = slots
    .filter((s) => of(s).relaxed?.length)
    .map((s) => s.label)
  return {
    slots,
    rows,
    summary: { slots: slots.length, relaxed: relaxedSlots },
  }
}
