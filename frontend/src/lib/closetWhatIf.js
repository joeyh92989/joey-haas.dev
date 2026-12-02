/**
 * The What-if view's helpers (#564): the read, the URL's parameters, the
 * check on the typed temperatures and the words about a result. What-if is a
 * second view of the Week page; its state lives in the URL, and the server
 * fills every default (`GET /api/closet/whatif`), so nothing here guesses
 * what a day usually is. Days are ISO strings read in UTC, so no browser
 * zone moves a day (`lib/closetWeek.js`).
 *
 * The state is `{on, occasion, bike, low, high}`: `on` the date asked,
 * `occasion` and `bike` null when the server's defaults apply, `low` and
 * `high` integers or null. It is "typed" only when both temperatures are set.
 */
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch } from './api.js'
import { OCCASION_LABELS } from './closet.js'
import { addDays } from './closetWeek.js'
import {
  DAY_YEAR,
  MONTH_LONG,
  WEEKDAY_LONG,
  WEEKDAY_LONG_DAY,
} from './formatDate.js'

const copy = adminCopy.closetWeek.whatIf

/** The temperatures the route takes, °F (`WHATIF_TEMP_MIN`/`MAX`). */
export const TEMP_MIN = -20
export const TEMP_MAX = 110

/** The route's earliest day: this many days before today (`WEEK_READ_BACK`). */
export const WHATIF_BACK = 7

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const WHOLE = /^-?\d+$/

/** A 422's `detail` as one sentence: a string, or FastAPI's list of `msg`s. */
function detailOf(body) {
  const detail = body?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') {
    return detail[0].msg
  }
  return null
}

/**
 * `GET /api/closet/whatif?<query>` (`whatIfQuery`): the rule picks, stored
 * nowhere. Like `loadWeek` it returns `{ok, status, body}`; a refusal's
 * `body` is `{detail}` (the server's own words) and a failure with no answer
 * (a network error) is `{ok: false, status: 0, body: null}`. An abort throws.
 *
 * @param {string} query The API query string, without the `?`.
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<{ok: boolean, status: number, body: object|null}>}
 */
export async function loadWhatIf(query, { signal } = {}) {
  let response
  try {
    response = await apiFetch(`/api/closet/whatif${query ? `?${query}` : ''}`, {
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    return { ok: false, status: 0, body: null }
  }
  let body
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (response.ok) {
    return { ok: body !== null, status: response.status, body }
  }
  const detail = detailOf(body)
  return {
    ok: false,
    status: response.status,
    body: detail === null ? null : { detail },
  }
}

/** True for an ISO day that is a real calendar date. */
function isDay(value) {
  if (!ISO_DAY.test(value)) return false
  const at = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value
}

/** A temperature param: a whole number from -20 to 110, else null. */
function temp(value) {
  if (typeof value !== 'string' || !WHOLE.test(value.trim())) return null
  const n = Number(value)
  return n >= TEMP_MIN && n <= TEMP_MAX ? n : null
}

/**
 * The What-if state in a URL's search params. A value that is not valid (a
 * date that is not one, a temperature outside -20 to 110 or not whole, an
 * occasion the closet does not know) is dropped, so the server's defaults
 * apply. `bike` is `1` (true) or `0` (false); absent is null, the date's own.
 *
 * @param {URLSearchParams} searchParams
 * @returns {{on: string|null, occasion: string|null, bike: boolean|null,
 *   low: number|null, high: number|null, typed: boolean}}
 */
export function whatIfParams(searchParams) {
  const on = searchParams.get('on')
  const occasion = searchParams.get('occasion')
  const bike = searchParams.get('bike')
  const low = temp(searchParams.get('low'))
  const high = temp(searchParams.get('high'))
  return {
    on: on !== null && isDay(on) ? on : null,
    occasion:
      occasion !== null && Object.hasOwn(OCCASION_LABELS, occasion)
        ? occasion
        : null,
    bike: bike === '1' ? true : bike === '0' ? false : null,
    low,
    high,
    typed: low !== null && high !== null,
  }
}

const isTyped = (state) =>
  Number.isInteger(state.low) && Number.isInteger(state.high)

/**
 * The page's URL parameters for a state: `view=whatif`, `on`, `occasion`,
 * `bike` (`1`, `0`, or absent for the date's own) and, only when both
 * temperatures are set, `low` and `high`. `day` is the week to go back to.
 *
 * @param {object} state `whatIfParams`'s shape.
 * @param {string|null} [day] The week's `day` param, kept as it was.
 * @returns {URLSearchParams}
 */
export function whatIfSearch(state, day) {
  const params = new URLSearchParams({ view: 'whatif' })
  if (state.on) params.set('on', state.on)
  if (state.occasion) params.set('occasion', state.occasion)
  if (state.bike === true) params.set('bike', '1')
  if (state.bike === false) params.set('bike', '0')
  if (isTyped(state)) {
    params.set('low', String(state.low))
    params.set('high', String(state.high))
  }
  if (day) params.set('day', day)
  return params
}

/**
 * The API's query string for a state: what is null is left out, for the
 * server to fill; `low` and `high` go together or not at all.
 *
 * @param {object} state `whatIfParams`'s shape.
 * @returns {string}
 */
export function whatIfQuery(state) {
  const params = new URLSearchParams()
  if (state.on) params.set('day', state.on)
  if (state.occasion) params.set('occasion', state.occasion)
  if (typeof state.bike === 'boolean') params.set('bike', String(state.bike))
  if (isTyped(state)) {
    params.set('low', String(state.low))
    params.set('high', String(state.high))
  }
  return params.toString()
}

const blank = (value) =>
  value === null ||
  value === undefined ||
  (typeof value === 'string' && value.trim() === '') ||
  Number.isNaN(Number(value))

/**
 * What is wrong with the two temperature fields before anything is sent:
 * `null` (both empty, or both given in order), `'both'` (only one given) or
 * `'order'` (the low is above the high). Fields may be text or numbers.
 *
 * @returns {null|'both'|'order'}
 */
export function checkTemps(low, high) {
  const noLow = blank(low)
  const noHigh = blank(high)
  if (noLow && noHigh) return null
  if (noLow || noHigh) return 'both'
  return Number(low) > Number(high) ? 'order' : null
}

/** "Office", "Office by bike": the occasion's chip word and the bike. */
function what(occasion, bike) {
  return `${OCCASION_LABELS[occasion] ?? occasion}${bike ? copy.bikeSuffix : ''}`
}

const monthOf = (body) => MONTH_LONG.format(new Date(body.day))

/** "Wednesday, Dec 3: Office by bike, 28° to 45°", the result's heading. */
export function headline(body) {
  const { low, high } = body.plan.weather
  return copy.headline(
    WEEKDAY_LONG_DAY.format(new Date(body.day)),
    what(body.occasion, body.bike),
    low,
    high,
  )
}

/**
 * Where the temperatures came from, with a rain or snow note when the
 * owner typed a day the forecast says is wet.
 */
export function sourceLine(body) {
  if (body.temps === 'forecast') return copy.sourceForecast
  if (body.temps === 'normals') return copy.sourceNormals(monthOf(body))
  const { wet, snow } = body.day_weather
  const note = snow ? copy.typedSnow : wet ? copy.typedRain : ''
  return `${copy.sourceTyped}${note ? ` ${note}` : ''}`
}

/**
 * What the typed temperatures are checked for before anything is sent (and
 * for the URL on load): the words of the problem, or null. A missing half, a
 * low above the high, and anything that is not a whole number from -20 to
 * 110 are problems; both empty is none (the day's own read answers).
 *
 * @param {string|number|null} low
 * @param {string|number|null} high
 * @returns {string|null}
 */
export function tempError(low, high) {
  const bad = checkTemps(low, high)
  if (bad === 'both') return copy.needBoth
  if (bad === 'order') return copy.needOrder
  // An unknown result of the check is a problem too, never a silent pass.
  if (bad !== null) return copy.needBoth
  const given = [low, high].filter((v) => String(v ?? '').trim() !== '')
  const whole = given.every((v) => WHOLE.test(String(v).trim()))
  const inRange = given.every((v) => {
    const n = Number(v)
    return n >= TEMP_MIN && n <= TEMP_MAX
  })
  return whole && inRange ? null : copy.needRange
}

/**
 * The day the ledger's What-if button asks for: the open day, or today when
 * the open day is before the route's earliest (the ledger shows up to 13
 * days back, the route answers 7).
 */
export function whatIfStartDay(open, today) {
  return open < addDays(today, -WHATIF_BACK) ? today : open
}

/** True when a typed date is a real day inside the answer's `first`..`last`. */
export function dayInRange(value, body) {
  return isDay(value) && value >= body.first && value <= body.last
}

/** The client's own words for a date outside the range. */
export function dayRangeLine(body) {
  return copy.dayRange(
    DAY_YEAR.format(new Date(body.first)),
    DAY_YEAR.format(new Date(body.last)),
  )
}

/** The button that drops typed temperatures: it names what comes back. */
export function dayWeatherLabel(body) {
  return body.day_weather.forecast
    ? copy.useForecast
    : copy.useNormals(monthOf(body))
}

/**
 * "Usually Office on Wednesdays.", or null when the chips are the date's
 * own. `defaults` is the date's effective pair, an override included.
 */
export function usualHint(body) {
  const { occasion, bike } = body.defaults
  if (body.occasion === occasion && body.bike === bike) return null
  return copy.usual(
    what(occasion, bike),
    WEEKDAY_LONG.format(new Date(body.day)),
  )
}

/** The mono "Not stored" line that ends every result. */
export function notStoredLine(body) {
  if (!body.plan.lead) {
    return copy.notStoredNothing(WEEKDAY_LONG.format(new Date(body.day)))
  }
  return copy.notStored(WEEKDAY_LONG.format(new Date(body.day)))
}

/** The page's one polite announcement of a new result. */
export function statusLine(body) {
  const { low, high } = body.plan.weather
  const pieces = body.plan.lead
    ? copy.statusPieces(body.plan.footnote.fit)
    : copy.statusNothing
  return copy.status(
    WEEKDAY_LONG.format(new Date(body.day)),
    what(body.occasion, body.bike),
    low,
    high,
    pieces,
  )
}
