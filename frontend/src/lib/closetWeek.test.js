import { afterEach, describe, expect, it, vi } from 'vitest'
import { WEEK_READ } from '../testing/weekFixture.js'
import {
  addDays,
  dayKind,
  honestyLines,
  lockedInWashLine,
  loadWeek,
  missingWorn,
  queueLine,
  shownTiles,
  staleLine,
  stateWord,
  weatherFor,
  weekPieces,
  weekTitle,
  woreTarget,
} from './closetWeek.js'

const TODAY = WEEK_READ.today // Tuesday, 2026-11-10
const [SUN, MON, TUE, WED, THU, FRI] = WEEK_READ.days
// Winter: the nightly run (00:17 UTC) is 5:17 PM in Denver.
const WINTER = Date.parse('2026-11-10T20:00:00Z')
const SUMMER = Date.parse('2026-07-10T20:00:00Z')

const tile = (id, over = {}) => ({
  id,
  name: `piece ${id}`,
  slot: 'top',
  image: `/img/${id}`,
  transient: false,
  ...over,
})
const entry = (day, over = {}) => ({
  day,
  occasion: 'office',
  bike: false,
  override: null,
  state: 'projected',
  plan: null,
  notes: [],
  queue_state: 'none',
  queue_note: null,
  stale: null,
  weather: { forecast: true, low: 30, high: 50 },
  ...over,
})
const planned = (ids, over = {}) => ({
  ranked_by: 'model',
  photos: { sent: ids.length, without: 0 },
  lead: { garments: ids.map((id) => tile(id)) },
  ...over,
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('loadWeek', () => {
  it('asks for the week, with ?day= when given', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => WEEK_READ,
    }))
    vi.stubGlobal('fetch', fetchMock)
    const signal = new AbortController().signal
    const result = await loadWeek('2026-11-12', { signal })
    expect(fetchMock.mock.calls[0][0]).toMatch(
      /\/api\/closet\/week\?day=2026-11-12$/,
    )
    expect(fetchMock.mock.calls[0][1].signal).toBe(signal)
    expect(result).toEqual({ ok: true, status: 200, body: WEEK_READ })
    await loadWeek(null)
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/api\/closet\/week$/)
  })

  it('reports a failure without a body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 422, json: async () => ({}) })),
    )
    expect(await loadWeek('2030-01-01')).toEqual({
      ok: false,
      status: 422,
      body: null,
    })
  })
})

describe('addDays', () => {
  it.each(['Pacific/Auckland', 'America/Denver'])(
    'moves a day by whole days in %s',
    (zone) => {
      vi.stubEnv('TZ', zone)
      expect(addDays('2026-11-28', 1)).toBe('2026-11-29')
      expect(addDays('2026-11-29', -1)).toBe('2026-11-28')
      expect(addDays('2026-11-29', 7)).toBe('2026-12-06')
      // Across the spring-forward and fall-back nights too.
      expect(addDays('2026-03-07', 1)).toBe('2026-03-08')
      expect(addDays('2026-11-01', 1)).toBe('2026-11-02')
    },
  )
})

describe('dayKind', () => {
  it('reads the day against the server today', () => {
    expect(dayKind(MON, TODAY)).toBe('past')
    expect(dayKind(TUE, TODAY)).toBe('today')
    expect(dayKind(WED, TODAY)).toBe('tomorrow')
    expect(dayKind(THU, TODAY)).toBe('future')
  })
})

describe('stateWord', () => {
  it('has all six words', () => {
    expect(stateWord(entry(WED.day), TODAY)).toBe('Projected')
    expect(stateWord(entry(WED.day, { state: 'pinned' }), TODAY)).toBe('Pinned')
    expect(stateWord(entry(WED.day, { state: 'worn' }), TODAY)).toBe('Worn')
    expect(stateWord(entry(MON.day), TODAY)).toBe('Not marked worn')
    expect(stateWord(entry(MON.day, { state: null }), TODAY)).toBe(
      'Nothing recorded',
    )
    expect(stateWord(entry(WED.day, { state: null }), TODAY)).toBe(
      'Not planned yet',
    )
  })

  it('reads the fixture week', () => {
    expect(WEEK_READ.days.map((d) => stateWord(d, TODAY))).toEqual([
      'Nothing recorded',
      'Worn',
      'Pinned',
      'Projected',
      'Projected',
      'Not planned yet',
      'Projected',
    ])
  })

  it('calls a past pinned day not marked worn', () => {
    expect(stateWord(entry(MON.day, { state: 'pinned' }), TODAY)).toBe(
      'Not marked worn',
    )
  })
})

describe('weatherFor', () => {
  it('prefers what the outfit was picked for', () => {
    expect(weatherFor(entry(WED.day))).toEqual({
      forecast: true,
      low: 30,
      high: 50,
    })
    expect(
      weatherFor(entry(WED.day, { plan: { weather: { low: 1 } } })),
    ).toEqual({ low: 1 })
  })
})

describe('queueLine', () => {
  const waiting = (day) => entry(day, { queue_state: 'waiting' })

  it('says a model-ranked waiting plan stays, with the cause once', () => {
    const ranked = {
      ...waiting(THU.day),
      plan: { ...THU.plan, ranked_by: 'model' },
      queue_note: "Gemini's daily quota is used up",
    }
    const line = queueLine(ranked, TODAY, WINTER)
    expect(line).toBe(
      "Waiting to be planned again: Gemini's daily quota is used up. This plan stays until the model answers. It tries again tonight at about 5:17 PM.",
    )
    expect(line.match(/Waiting to be planned again/g)).toHaveLength(1)
  })

  it('names tonight in Denver time for a future waiting day', () => {
    expect(queueLine(waiting(THU.day), TODAY, WINTER)).toBe(
      'Waiting for the model. It tries again tonight at about 5:17 PM.',
    )
    expect(queueLine(waiting(THU.day), TODAY, SUMMER)).toContain('6:17 PM')
  })

  it('points a waiting today to Today', () => {
    expect(queueLine(waiting(TUE.day), TODAY, WINTER)).toBe(
      'Waiting for the model. Try now is on Today.',
    )
  })

  it('says the prefix once for a failed day', () => {
    const failed = entry(THU.day, {
      queue_state: 'failed',
      queue_note: 'the model refused',
    })
    const line = queueLine(failed, TODAY, WINTER)
    expect(line).toBe(
      'The model could not rank this after three tries: the model refused',
    )
    expect(line.match(/three tries/g)).toHaveLength(1)
    expect(queueLine({ ...failed, queue_note: null }, TODAY, WINTER)).toBe(
      'The model could not rank this after three tries.',
    )
  })

  it('says a running day is being planned', () => {
    expect(
      queueLine(entry(THU.day, { queue_state: 'running' }), TODAY, WINTER),
    ).toBe('Being planned now…')
  })

  it('says nothing for a pinned, worn, past or unqueued day', () => {
    expect(
      queueLine(
        entry(THU.day, { state: 'pinned', queue_state: 'waiting' }),
        TODAY,
      ),
    ).toBeNull()
    expect(queueLine(entry(THU.day, { state: 'worn' }), TODAY)).toBeNull()
    expect(queueLine(waiting(MON.day), TODAY)).toBeNull()
    expect(queueLine(entry(THU.day), TODAY)).toBeNull()
    expect(queueLine(entry(THU.day, { state: null }), TODAY)).toBeNull()
  })
})

describe('staleLine', () => {
  it('words both reasons and nothing else', () => {
    expect(staleLine(entry(WED.day, { stale: 'inactive' }))).toBe(
      'Out of date: a piece in it is no longer in the closet.',
    )
    expect(staleLine(entry(WED.day, { stale: 'turned_down' }))).toBe(
      'Out of date: a piece in it was turned down for this day or this occasion.',
    )
    expect(staleLine(entry(WED.day, { stale: 'laundry' }))).toBe(
      'Out of date: a piece in it is in the wash. Wash it in time or swap it.',
    )
    expect(staleLine(entry(WED.day))).toBeNull()
    expect(staleLine(WEEK_READ.days[2])).toContain('no longer in the closet')
  })
})

describe('weekPieces', () => {
  it('leaves out past days, worn days and transient pieces', () => {
    const days = [
      entry('2026-11-09', { plan: planned(['past']) }),
      entry('2026-11-10', { state: 'worn', plan: planned(['worn']) }),
      entry('2026-11-11', {
        plan: {
          ...planned([]),
          lead: { garments: [tile('kept'), tile('temp', { transient: true })] },
        },
      }),
    ]
    expect(weekPieces(days, '2026-11-10').map((p) => p.id)).toEqual(['kept'])
  })

  it('lists a piece once, under its first day, with every day', () => {
    const days = [
      entry('2026-11-10', { plan: planned(['a', 'b']) }),
      entry('2026-11-11', { plan: planned(['b', 'c']) }),
      entry('2026-11-12', { plan: planned(['b']) }),
    ]
    const pieces = weekPieces(days, '2026-11-10')
    expect(pieces.map((p) => [p.id, p.firstDay, p.days])).toEqual([
      ['a', '2026-11-10', ['2026-11-10']],
      ['b', '2026-11-10', ['2026-11-10', '2026-11-11', '2026-11-12']],
      ['c', '2026-11-11', ['2026-11-11']],
    ])
    expect(pieces[0].tile.name).toBe('piece a')
  })

  it('keeps a stale day and reads the fixture', () => {
    const pieces = weekPieces(WEEK_READ.days, TODAY)
    expect(pieces.length).toBeGreaterThan(0)
    expect(pieces.every((p) => p.firstDay >= TODAY)).toBe(true)
    // The worn Monday's pieces are not needed again unless a later day uses them.
    expect(pieces.some((p) => p.firstDay === TUE.day)).toBe(true)
  })

  it('has nothing for an empty week', () => {
    expect(weekPieces([entry(WED.day, { state: null })], TODAY)).toEqual([])
  })
})

describe('weekTitle', () => {
  const at = (start, today) => ({
    start,
    today,
    days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ day: addDays(start, i) })),
  })

  it('is This week for the week holding today', () => {
    expect(weekTitle(at('2026-11-08', '2026-11-10'))).toBe('This week')
  })

  it('names next week, last week, and any other by its first day', () => {
    expect(weekTitle(at('2026-11-15', '2026-11-10'))).toBe('Next week')
    expect(weekTitle(at('2026-11-01', '2026-11-10'))).toBe('Last week')
    expect(weekTitle(at('2026-11-22', '2026-11-10'))).toBe('Week of Nov 22')
  })
})

describe('honestyLines', () => {
  it('counts rule picks, pins and worn days, and names normals and waiting days', () => {
    expect(honestyLines(WEEK_READ.days, TODAY, WINTER)).toEqual([
      'Rule picks, not ranked by the model · 1 day pinned · 1 day worn',
      'Tuesday, Wednesday, Thursday and Saturday planned from November normals, not a forecast.',
      'Wednesday, Thursday and Saturday waiting for the model. The queue next runs tonight at about 5:17 PM.',
      'Days follow America/Denver.',
    ])
  })

  it('counts normals only on planned days, and says nothing with none planned', () => {
    const empty = entry('2026-11-12', { state: null, plan: null })
    expect(honestyLines([empty], TODAY, WINTER).join(' ')).not.toMatch(
      /normals|forecast/,
    )
  })

  it('counts text-ranked pieces by the rule in Decisions', () => {
    const days = [
      // Ranked as a whole from text: both pieces count.
      entry('2026-11-10', { plan: planned(['a', 'b'], { photos: null }) }),
      // With photos: only the tile with no image counts.
      entry('2026-11-11', {
        plan: {
          ...planned([]),
          lead: { garments: [tile('b'), tile('c', { image: null })] },
        },
      }),
      // A rule pick counts none.
      entry('2026-11-12', {
        plan: planned(['d'], { ranked_by: 'template', photos: null }),
      }),
      // A past model day counts none.
      entry('2026-11-09', { plan: planned(['e'], { photos: null }) }),
    ]
    const lines = honestyLines(days, '2026-11-10', WINTER)
    expect(lines[0]).toBe('2 days ranked by the model, 1 rule pick')
    expect(lines[1]).toBe('3 pieces ranked from text for lack of a photo.')
  })

  it('says every model-ranked piece had its photo', () => {
    const days = [entry('2026-11-10', { plan: planned(['a']) })]
    const lines = honestyLines(days, '2026-11-10', WINTER)
    expect(lines[0]).toBe('Ranked by the model')
    expect(lines[1]).toBe('Every model-ranked piece was ranked from its photo.')
    expect(lines[2]).toBe('Every day is planned from a forecast.')
  })

  it('leaves the waiting line out for today and when nothing waits', () => {
    const days = [
      entry('2026-11-10', { queue_state: 'waiting', plan: planned(['a']) }),
    ]
    const lines = honestyLines(days, '2026-11-10', WINTER)
    expect(lines.some((line) => line.includes('waiting for the model'))).toBe(
      false,
    )
    expect(lines.at(-1)).toBe('Days follow America/Denver.')
  })
})

describe('woreTarget', () => {
  const today = entry(TODAY, { plan: planned(['a', 'b']) })

  it('offers the lead on today', () => {
    const target = woreTarget(today, TODAY)
    expect(target.outfit).toBe(today.plan.lead)
    expect(target.garments).toEqual([
      { slot: 'top', id: 'a' },
      { slot: 'top', id: 'b' },
    ])
  })

  it('is null off today, with no lead, worn, stale or transient', () => {
    expect(
      woreTarget(entry(WED.day, { plan: planned(['a']) }), TODAY),
    ).toBeNull()
    expect(
      woreTarget(entry(MON.day, { plan: planned(['a']) }), TODAY),
    ).toBeNull()
    expect(woreTarget(entry(TODAY, { state: null }), TODAY)).toBeNull()
    expect(woreTarget(entry(TODAY, { plan: { lead: null } }), TODAY)).toBeNull()
    expect(woreTarget({ ...today, state: 'worn' }, TODAY)).toBeNull()
    expect(woreTarget({ ...today, stale: 'inactive' }, TODAY)).toBeNull()
    const transient = entry(TODAY, {
      plan: {
        lead: { garments: [tile('a'), tile('t', { transient: true })] },
      },
    })
    expect(woreTarget(transient, TODAY)).toBeNull()
  })

  it('keeps Wore this on a day stale only for the wash (D4), and hides it for the rest', () => {
    expect(woreTarget({ ...today, stale: 'laundry' }, TODAY)).not.toBeNull()
    expect(woreTarget({ ...today, stale: 'turned_down' }, TODAY)).toBeNull()
    expect(
      woreTarget({ ...today, stale: 'laundry', state: 'worn' }, TODAY),
    ).toBeNull()
  })

  it('reads the fixture: its stale pinned today offers nothing', () => {
    expect(woreTarget(TUE, TODAY)).toBeNull()
    expect(SUN.plan).toBeNull()
    expect(FRI.state).toBeNull()
  })
})

describe('shownTiles', () => {
  const alt = {
    garments: [tile('a1'), tile('a2', { slot: 'bottom' })],
  }
  const lead = { garments: [tile('l1'), tile('l2', { slot: 'bottom' })] }

  it('is the lead for a day that is not worn', () => {
    const day = entry('2026-11-11', { plan: { lead, alternatives: [alt] } })
    expect(shownTiles(day)).toBe(lead.garments)
  })

  it('is what was worn on a worn day, never the lead', () => {
    const worn = [tile('a1'), tile('l2', { slot: 'bottom' })]
    const day = entry('2026-11-09', {
      state: 'worn',
      worn,
      plan: { lead, alternatives: [alt], worn_garments: ['a1', 'l2'] },
    })
    expect(shownTiles(day)).toBe(worn)
  })

  it('is empty for a worn day whose pieces are all gone', () => {
    const day = entry('2026-11-09', {
      state: 'worn',
      worn: [],
      plan: { lead, alternatives: [], worn_garments: ['gone'] },
    })
    expect(shownTiles(day)).toEqual([])
    expect(missingWorn(day)).toBe(1)
  })

  it('is empty without a plan', () => {
    expect(shownTiles(entry('2026-11-11', { plan: null }))).toEqual([])
  })
})

describe('lockedInWashLine (#831)', () => {
  const wash = new Set(['a'])
  const locked = (over = {}) =>
    entry(WED.day, { plan: { ...planned(['a']), lock: 'a' }, ...over })

  it('hints when the day was built around a piece in the hamper', () => {
    expect(lockedInWashLine(locked(), wash, TODAY)).toBe(
      'The piece you built this around is in the wash.',
    )
  })

  it('says nothing without a lock in the hamper, or when the day is already marked', () => {
    expect(lockedInWashLine(locked(), new Set(['z']), TODAY)).toBeNull()
    expect(lockedInWashLine(entry(WED.day), wash, TODAY)).toBeNull()
    expect(
      lockedInWashLine(locked({ stale: 'laundry' }), wash, TODAY),
    ).toBeNull()
    expect(lockedInWashLine(locked({ state: 'worn' }), wash, TODAY)).toBeNull()
    expect(
      lockedInWashLine({ ...locked(), day: MON.day }, wash, TODAY),
    ).toBeNull()
  })
})
