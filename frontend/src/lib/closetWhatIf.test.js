import { afterEach, describe, expect, it, vi } from 'vitest'
import answers from '../../../backend/tests/fixtures/whatif.json'
import {
  checkTemps,
  dayInRange,
  dayRangeLine,
  tempError,
  whatIfStartDay,
  headline,
  loadWhatIf,
  notStoredLine,
  sourceLine,
  statusLine,
  usualHint,
  dayWeatherLabel,
  whatIfParams,
  whatIfQuery,
  whatIfSearch,
} from './closetWhatIf.js'

// The backend test pins this file against the real route, so these bodies
// have the route's shape: forecast (Tue Nov 10, office), typed_cold (20° to
// 35°) and nothing_fits (event, no lead).
const { forecast, typed_cold: typedCold, nothing_fits: nothing } = answers

/** A what-if answer with some fields changed. */
const answer = (base, over = {}, weather = {}) => ({
  ...base,
  ...over,
  plan: {
    ...base.plan,
    ...over.plan,
    weather: { ...base.plan.weather, ...weather },
  },
})

const params = (text) => new URLSearchParams(text)
const NONE = {
  on: null,
  occasion: null,
  bike: null,
  low: null,
  high: null,
  typed: false,
}

afterEach(() => vi.unstubAllGlobals())

function stubFetch(response) {
  const fetchMock = vi.fn(() => Promise.resolve(response))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const reply = (status, body, { badJson = false } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () =>
    badJson ? Promise.reject(new Error('bad')) : Promise.resolve(body),
})

describe('loadWhatIf', () => {
  it('asks the route with the query and the session cookie', async () => {
    const fetchMock = stubFetch(reply(200, forecast))
    const signal = new AbortController().signal
    const got = await loadWhatIf('day=2026-11-10&low=20&high=35', { signal })
    expect(got).toEqual({ ok: true, status: 200, body: forecast })
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/closet/whatif?day=2026-11-10&low=20&high=35')
    expect(options).toMatchObject({ credentials: 'include', signal })
  })

  it('leaves the question mark off an empty query', async () => {
    const fetchMock = stubFetch(reply(200, forecast))
    await loadWhatIf('')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/closet/whatif')
  })

  it('returns a 422 with its detail, the server’s own words', async () => {
    stubFetch(reply(422, { detail: 'The low must not be above the high' }))
    expect(await loadWhatIf('low=40&high=30')).toEqual({
      ok: false,
      status: 422,
      body: { detail: 'The low must not be above the high' },
    })
  })

  it('reads FastAPI’s list of validation errors as one sentence', async () => {
    stubFetch(
      reply(422, { detail: [{ msg: 'Input should be >= -20', loc: [] }] }),
    )
    const got = await loadWhatIf('low=-21&high=3')
    expect(got.body).toEqual({ detail: 'Input should be >= -20' })
  })

  it('has no body for a failure without a detail, or an unreadable one', async () => {
    stubFetch(reply(500, null, { badJson: true }))
    expect(await loadWhatIf('')).toEqual({ ok: false, status: 500, body: null })
    stubFetch(reply(401, { detail: 7 }))
    expect((await loadWhatIf('')).body).toBeNull()
  })

  it('is not ok when a 200 has no readable body', async () => {
    stubFetch(reply(200, null, { badJson: true }))
    expect(await loadWhatIf('')).toEqual({ ok: false, status: 200, body: null })
  })

  it('answers a network error as status 0 and rethrows an abort', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')))
    expect(await loadWhatIf('')).toEqual({ ok: false, status: 0, body: null })
    vi.stubGlobal('fetch', () =>
      Promise.reject(new DOMException('stop', 'AbortError')),
    )
    await expect(loadWhatIf('')).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('whatIfParams', () => {
  it('reads every valid param', () => {
    expect(
      whatIfParams(
        params(
          'view=whatif&on=2026-12-03&occasion=event&bike=1&low=-5&high=110',
        ),
      ),
    ).toEqual({
      on: '2026-12-03',
      occasion: 'event',
      bike: true,
      low: -5,
      high: 110,
      typed: true,
    })
  })

  it('gives nulls for nothing, and bike 0 as false', () => {
    expect(whatIfParams(params('view=whatif'))).toEqual(NONE)
    expect(whatIfParams(params('bike=0')).bike).toBe(false)
    expect(whatIfParams(params('bike=yes')).bike).toBeNull()
  })

  it.each([
    ['on=tomorrow'],
    ['on=2026-13-01'],
    ['on=2026-02-30'],
    ['on=2026-1-5'],
    ['on='],
  ])('drops a date that is not one: %s', (query) => {
    expect(whatIfParams(params(query)).on).toBeNull()
  })

  it.each([
    ['low=abc'],
    ['low=3.5'],
    ['low=-21'],
    ['low=111'],
    ['low='],
    ['low=1e1'],
    ['low=%20'],
  ])('drops a temperature that is not a whole number in range: %s', (query) => {
    expect(whatIfParams(params(query)).low).toBeNull()
  })

  it('keeps the edges of the range', () => {
    expect(whatIfParams(params('low=-20&high=110'))).toMatchObject({
      low: -20,
      high: 110,
      typed: true,
    })
  })

  it('is typed only when both temperatures are valid', () => {
    expect(whatIfParams(params('low=20'))).toMatchObject({
      low: 20,
      high: null,
      typed: false,
    })
    expect(whatIfParams(params('high=35')).typed).toBe(false)
    expect(whatIfParams(params('low=20&high=oops')).typed).toBe(false)
  })

  it('drops an occasion the closet does not know', () => {
    expect(whatIfParams(params('occasion=gala')).occasion).toBeNull()
    expect(whatIfParams(params('occasion=toString')).occasion).toBeNull()
  })
})

describe('whatIfSearch and whatIfQuery', () => {
  const typed = {
    on: '2026-12-03',
    occasion: 'office',
    bike: true,
    low: 20,
    high: 35,
  }

  it('writes the typed state to the URL and keeps day', () => {
    const search = whatIfSearch(typed, '2026-11-29')
    expect(search.toString()).toBe(
      'view=whatif&on=2026-12-03&occasion=office&bike=1&low=20&high=35&day=2026-11-29',
    )
  })

  it('leaves out low and high when untyped, even with one set', () => {
    const untyped = { ...typed, low: null, high: null }
    expect(whatIfSearch(untyped, null).toString()).toBe(
      'view=whatif&on=2026-12-03&occasion=office&bike=1',
    )
    expect(whatIfSearch({ ...untyped, low: 20 }, null).has('low')).toBe(false)
    expect(whatIfSearch({ ...untyped, high: 35 }, null).has('high')).toBe(false)
  })

  it('leaves out bike when it is the date’s own, and writes 0 for no bike', () => {
    expect(whatIfSearch({ ...typed, bike: null }, null).has('bike')).toBe(false)
    expect(whatIfSearch({ ...typed, bike: false }, null).get('bike')).toBe('0')
  })

  it('is only view=whatif for an empty state, with no day', () => {
    expect(whatIfSearch(NONE).toString()).toBe('view=whatif')
  })

  it('round-trips through whatIfParams', () => {
    for (const state of [typed, { ...typed, bike: false }, NONE]) {
      const again = whatIfParams(whatIfSearch(state, 'x'))
      expect(whatIfSearch(again, 'x').toString()).toBe(
        whatIfSearch(state, 'x').toString(),
      )
    }
  })

  it('builds the API query: day, occasion, bike as a word, low and high', () => {
    expect(whatIfQuery(typed)).toBe(
      'day=2026-12-03&occasion=office&bike=true&low=20&high=35',
    )
    expect(whatIfQuery({ ...typed, bike: false })).toContain('bike=false')
  })

  it('sends nothing for an empty state, and no half a pair', () => {
    expect(whatIfQuery(NONE)).toBe('')
    expect(whatIfQuery({ ...NONE, low: 20 })).toBe('')
    expect(whatIfQuery({ ...NONE, high: 35, on: '2026-12-03' })).toBe(
      'day=2026-12-03',
    )
  })

  it('keeps a typed 0 (a real temperature, not an empty field)', () => {
    expect(whatIfQuery({ ...NONE, low: 0, high: 0 })).toBe('low=0&high=0')
    expect(whatIfSearch({ ...NONE, low: 0, high: 0 }).get('low')).toBe('0')
  })
})

describe('checkTemps', () => {
  it('is null when both are empty or in order', () => {
    expect(checkTemps('', '')).toBeNull()
    expect(checkTemps(null, undefined)).toBeNull()
    expect(checkTemps(' ', '')).toBeNull()
    expect(checkTemps('20', '35')).toBeNull()
    expect(checkTemps(20, 20)).toBeNull()
    expect(checkTemps(0, 5)).toBeNull()
    expect(checkTemps('-5', '0')).toBeNull()
  })

  it('says both when only one is given', () => {
    expect(checkTemps('20', '')).toBe('both')
    expect(checkTemps('', '35')).toBe('both')
    expect(checkTemps(0, null)).toBe('both')
    // Text that is not a number counts as empty (`blank`), so one given
    // field and one unreadable one are 'both', and two unreadable are null.
    expect(checkTemps('abc', '35')).toBe('both')
    expect(checkTemps('abc', '')).toBeNull()
  })

  it('says order when the low is above the high', () => {
    expect(checkTemps('50', '40')).toBe('order')
    expect(checkTemps(36, 35)).toBe('order')
    expect(checkTemps('-5', '-10')).toBe('order')
  })
})

describe('headline', () => {
  it('names the weekday, day, occasion and the temperatures the picks used', () => {
    expect(headline(forecast)).toBe('Tuesday, Nov 10: Office, 30° to 48°')
    expect(headline(typedCold)).toBe('Tuesday, Nov 10: Office, 20° to 35°')
  })

  it('adds the bike and the occasion’s own word', () => {
    expect(headline(answer(forecast, { occasion: 'wfh', bike: true }))).toBe(
      'Tuesday, Nov 10: WFH by bike, 30° to 48°',
    )
  })

  it('reads the day in UTC, so the zone never moves it', () => {
    const body = answer(forecast, { day: '2026-12-03' })
    for (const zone of ['America/Los_Angeles', 'Pacific/Auckland', 'UTC']) {
      vi.stubEnv('TZ', zone)
      expect(headline(body)).toMatch(/^Thursday, Dec 3: /)
    }
    vi.unstubAllEnvs()
  })
})

describe('sourceLine', () => {
  it('says forecast', () => {
    expect(sourceLine(answer(forecast))).toBe(
      'Temperatures from the forecast for that day.',
    )
  })

  it('names the month for the normals', () => {
    const normals = answer(forecast, { temps: 'normals', day: '2026-12-03' })
    expect(sourceLine(normals)).toBe(
      'Temperatures from December normals; no forecast yet.',
    )
  })

  it('says typed, and that a typed day is dry', () => {
    expect(sourceLine(typedCold)).toBe(
      'Temperatures you typed. A typed day is dry.',
    )
  })

  it('adds the forecast’s rain or snow to a typed day, snow first', () => {
    const wet = (over) => ({
      ...typedCold,
      day_weather: { ...typedCold.day_weather, ...over },
    })
    expect(sourceLine(wet({ wet: true }))).toBe(
      'Temperatures you typed. A typed day is dry. The forecast says rain.',
    )
    expect(sourceLine(wet({ wet: true, snow: true }))).toBe(
      'Temperatures you typed. A typed day is dry. The forecast says snow.',
    )
  })

  it('does not mention rain on a forecast day', () => {
    const wet = {
      ...forecast,
      day_weather: { ...forecast.day_weather, wet: true },
    }
    expect(sourceLine(wet)).not.toMatch(/rain/)
  })
})

describe('dayWeatherLabel', () => {
  it('says the forecast when the date has one', () => {
    expect(forecast.day_weather.forecast).toBe(true)
    expect(dayWeatherLabel(typedCold)).toBe('Use the forecast')
  })

  it('names the month of the date when only the normals stand in', () => {
    const body = {
      ...typedCold,
      day: '2026-12-03',
      day_weather: { ...typedCold.day_weather, forecast: false },
    }
    expect(dayWeatherLabel(body)).toBe('Use December normals')
    expect(dayWeatherLabel({ ...body, day: '2027-03-01' })).toBe(
      'Use March normals',
    )
  })

  it('reads the first and last of a month in UTC', () => {
    const body = (day) => ({
      ...typedCold,
      day,
      day_weather: { ...typedCold.day_weather, forecast: false },
    })
    vi.stubEnv('TZ', 'Pacific/Honolulu')
    expect(dayWeatherLabel(body('2026-12-01'))).toBe('Use December normals')
    expect(dayWeatherLabel(body('2026-11-30'))).toBe('Use November normals')
    vi.unstubAllEnvs()
  })
})

describe('usualHint', () => {
  it('is null when the chips are the date’s own', () => {
    expect(forecast.defaults).toEqual({ occasion: 'office', bike: false })
    expect(usualHint(forecast)).toBeNull()
  })

  it('names the usual occasion and the weekday when the occasion differs', () => {
    expect(usualHint(answer(forecast, { occasion: 'event' }))).toBe(
      'Usually Office on Tuesdays.',
    )
  })

  it('says by bike when the usual has one, and notices a bike alone', () => {
    const body = answer(forecast, {
      bike: false,
      defaults: { occasion: 'office', bike: true },
    })
    expect(usualHint(body)).toBe('Usually Office by bike on Tuesdays.')
    expect(usualHint(answer(forecast, { bike: true }))).toBe(
      'Usually Office on Tuesdays.',
    )
  })

  it('follows an override: the defaults are the date’s effective pair', () => {
    // An override made Tuesday a weekend day by bike; the chips follow it, so
    // there is no hint until the owner picks something else.
    const override = { defaults: { occasion: 'weekend', bike: true } }
    expect(
      usualHint(
        answer(forecast, { ...override, occasion: 'weekend', bike: true }),
      ),
    ).toBeNull()
    expect(
      usualHint(
        answer(forecast, { ...override, occasion: 'office', bike: false }),
      ),
    ).toBe('Usually Weekend by bike on Tuesdays.')
  })
})

describe('notStoredLine', () => {
  it('names the weekday, says the plan is unchanged and the week is not counted', () => {
    expect(notStoredLine(forecast)).toBe(
      'Not stored. These are the rule picks for Tuesday; its plan is unchanged. This week’s planned days are not counted.',
    )
  })

  it('reads the weekday in UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles')
    expect(notStoredLine(answer(forecast, { day: '2026-12-03' }))).toContain(
      'for Thursday;',
    )
    vi.unstubAllEnvs()
  })
})

describe('statusLine', () => {
  it('counts the pieces that fit', () => {
    expect(forecast.plan.footnote.fit).toBeGreaterThan(1)
    expect(statusLine(forecast)).toBe(
      `Picks for Tuesday, Office, 30° to 48°: ${forecast.plan.footnote.fit} pieces.`,
    )
  })

  it('says one piece, and by bike', () => {
    const body = answer(forecast, {
      bike: true,
      plan: { footnote: { fit: 1 } },
    })
    expect(statusLine(body)).toBe(
      'Picks for Tuesday, Office by bike, 30° to 48°: 1 piece.',
    )
  })

  it('says nothing fits when there is no lead', () => {
    expect(nothing.plan.lead).toBeNull()
    expect(statusLine(nothing)).toBe(
      'Picks for Tuesday, Event, 30° to 48°: nothing fits.',
    )
  })
})

describe('tempError', () => {
  it('is null for both empty, or both whole, in range and in order', () => {
    expect(tempError('', '')).toBeNull()
    expect(tempError(null, null)).toBeNull()
    expect(tempError('-20', '110')).toBeNull()
    expect(tempError(0, 0)).toBeNull()
  })

  it('says each problem in the page’s words', () => {
    expect(tempError('20', '')).toBe('Give both a low and a high.')
    expect(tempError('50', '40')).toBe('The low must not be above the high.')
    expect(tempError('-21', '40')).toBe('Use whole degrees from -20 to 110.')
    expect(tempError('20', '111')).toBe('Use whole degrees from -20 to 110.')
    expect(tempError('20.5', '40')).toBe('Use whole degrees from -20 to 110.')
  })
})

describe('whatIfStartDay', () => {
  it('keeps an open day the route answers, back to seven days', () => {
    expect(whatIfStartDay('2026-11-10', '2026-11-10')).toBe('2026-11-10')
    expect(whatIfStartDay('2026-11-03', '2026-11-10')).toBe('2026-11-03')
    expect(whatIfStartDay('2026-11-14', '2026-11-10')).toBe('2026-11-14')
  })

  it('sends today for a day further back', () => {
    expect(whatIfStartDay('2026-11-02', '2026-11-10')).toBe('2026-11-10')
    expect(whatIfStartDay('2026-10-28', '2026-11-10')).toBe('2026-11-10')
  })
})

describe('dayInRange and dayRangeLine', () => {
  it('holds a real day to the answer’s first and last', () => {
    expect(dayInRange('2026-11-03', forecast)).toBe(true)
    expect(dayInRange('2027-11-10', forecast)).toBe(true)
    expect(dayInRange('2026-11-02', forecast)).toBe(false)
    expect(dayInRange('0002-11-10', forecast)).toBe(false)
    expect(dayInRange('2027-11-11', forecast)).toBe(false)
    expect(dayInRange('2026-02-30', forecast)).toBe(false)
  })

  it('words the range like the server’s sentences, with dates', () => {
    expect(dayRangeLine(forecast)).toBe(
      'Pick a day from Nov 3, 2026 to Nov 10, 2027.',
    )
  })
})

describe('notStoredLine with no lead', () => {
  it('says nothing was picked', () => {
    expect(notStoredLine(nothing)).toBe(
      'Not stored. Nothing was picked for Tuesday; its plan is unchanged. This week’s planned days are not counted.',
    )
  })
})
