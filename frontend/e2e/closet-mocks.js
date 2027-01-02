// Filled Closet API answers for the browser tests (#535). The admin suite's
// database has no garments, so the filled states are routed here, in the
// page, over the signed-in session. The shapes are the ones the unit tests
// use. Nothing is written: most PATCH, POST and DELETE calls answer with the
// body. Today's feedback and re-plan (#552), Wore this and its undo (#562,
// #1332) and the profile (#1333) are stateful per `mockCloset` call, and their
// shapes and success/404 status codes follow the API. Their input validation
// (422/409) is not mocked, nor is a past day's Week marking or `moved`. The
// Week edits follow the server's rules (see `weekServer`).

import { NO_PHOTO, READ } from '../src/testing/fitCheckFixture.js'
import { LITERAL_FUNNEL } from '../src/testing/funnelFixture.js'
import { WEEK_EDIT } from '../src/testing/weekEditFixture.js'
import { WEEK_READ } from '../src/testing/weekFixture.js'
import { WHATIF } from '../src/testing/whatIfFixture.js'

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg=='

/** One synthetic body of GET /api/closet/insights (backend InsightsOut). */
const INSIGHTS_ROW = (id, name, category, price, wears) => ({
  id,
  name,
  category,
  primary_color: 'navy',
  price,
  wears,
  per_wear: (Number(price) / wears).toFixed(2),
})
const INSIGHTS = {
  window: 30,
  as_of: '2026-12-11',
  cost_per_wear: {
    best: [
      INSIGHTS_ROW('a', 'Navy oxford shirt', 'top', '48.00', 96),
      INSIGHTS_ROW('b', 'Grey chinos', 'bottom', '60.00', 81),
    ],
    worst: [
      INSIGHTS_ROW('c', 'Wool overcoat', 'outer', '180.00', 2),
      INSIGHTS_ROW('d', 'Beige scarf', 'accessory', '40.00', 2),
    ],
    priced: 4,
    unpriced: 3,
  },
  rotation: { worn: 31, active: 64, ratio: 0.484 },
  distribution: {
    by_category: [
      { key: 'top', count: 22 },
      { key: 'unknown', count: 1 },
    ],
    by_color: [
      { key: 'navy', count: 13 },
      { key: 'unknown', count: 2 },
    ],
  },
  worn: {
    most: [
      { id: 'b', name: 'Grey chinos', category: 'bottom', wears_365: 58 },
      { id: 'a', name: 'Navy oxford shirt', category: 'top', wears_365: 41 },
    ],
    least: [
      { id: 'c', name: 'Wool overcoat', category: 'outer', wears_365: 0 },
      { id: 'd', name: 'Beige scarf', category: 'accessory', wears_365: 1 },
    ],
  },
  unworn: { value: '412.50', priced: 5, unpriced: 9 },
  // Money back from sold pieces (#1344).
  recovered: {
    sales: 9,
    unpriced: 2,
    recovered: '412.00',
    paired: 4,
    sold_for: '268.00',
    paid_for: '540.00',
  },
  gaps: {
    plans_read: 26,
    plans_skipped: 4,
    rows: [
      {
        slot: 'mid',
        occasion: 'office',
        band: '35-49',
        count: 7,
        top_stage: { rule: 'formality', removed: 5 },
        relaxed: 6,
      },
      {
        slot: 'accessory',
        occasion: 'date',
        band: 'under 35',
        count: 1,
        top_stage: null,
        relaxed: 0,
      },
    ],
  },
}

function garment(id, name, fields = {}) {
  return {
    id,
    name,
    category: 'top',
    subtype: null,
    brand: 'Everlane',
    primary_color: 'navy',
    primary_hex: '#223344',
    secondary_color: null,
    secondary_hex: null,
    pattern: null,
    material: 'cotton',
    warmth: 2,
    formality: 2,
    seasons: [4, 5, 6],
    notes: null,
    acquired_on: '2025-06-01',
    status: 'active',
    back_on: null,
    tag_source: 'model',
    tag_attempts: 0,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    image: `/api/closet/garments/${id}/image?v=1`,
    wears_12mo: 0,
    last_worn: null,
    ...fields,
  }
}

export const GARMENTS = [
  garment('a', 'Navy oxford', { wears_12mo: 14, last_worn: '2026-11-06' }),
  garment('b', 'Grey chinos', { category: 'bottom', wears_12mo: 7 }),
  garment('c', 'Wool overcoat with a very long descriptive name', {
    category: 'outer',
    warmth: 5,
    formality: 4,
    status: 'packed',
    back_on: '2027-05-01',
  }),
  // An unbroken name: it must wrap or break, never widen the page.
  garment(
    'e',
    'Averyveryveryverylongunbrokengarmentnamewithoutanyspaces12345678',
    {
      category: 'bottom',
    },
  ),
  garment('d', null, {
    category: null,
    status: 'untagged',
    tag_source: null,
    warmth: null,
    formality: null,
  }),
]

const counts = { total: GARMENTS.length, in_hamper: 0 }
for (const s of ['untagged', 'active', 'packed', 'listed', 'gone'])
  counts[s] = GARMENTS.filter((g) => g.status === s).length

const tile = (slot, id, name) => ({
  slot,
  id,
  name,
  primary_hex: '#334455',
  secondary_hex: null,
  image: null,
  qualifier: 'worn 2× this month',
  transient: false,
})
const outfit = (names, reason) => ({
  garments: [
    tile('top', `${names[0]}-t`, names[0]),
    tile('bottom', `${names[1]}-b`, names[1]),
    tile('shoes', `${names[2]}-s`, names[2]),
  ],
  reason,
  ranked_by: 'model',
})

// The backend funnel (LITERAL_FUNNEL, the shared JSON) is the one with a piece
// turned down. The plan before any answer has that piece back in the top slot:
// one more at every stage and in the pool, the same total (it was always in
// the closet).
function withoutTurnedDown(funnel) {
  const copy = structuredClone(funnel)
  for (const stage of copy.top.stages) stage.count += 1
  copy.top.pool += 1
  return copy
}

const FUNNEL = withoutTurnedDown(LITERAL_FUNNEL)
// The footnote's fit is the sum of the slots' final pools.
const fitOf = (funnel) =>
  Object.values(funnel).reduce((sum, slot) => sum + slot.pool, 0)

const TODAY = {
  plan: {
    day: '2026-11-09',
    occasion: 'office',
    bike: false,
    planned_at: '2026-11-09T06:30:00Z',
    ranked_by: 'model',
    model_note: null,
    weather: {
      low: 34,
      high: 58,
      swing: 24,
      wet: false,
      snow: false,
      forecast: true,
      sentence:
        'Cold morning, mild afternoon, a light wind picking up by five.',
      hours: ['7a', '9a', '11a', '12p', '2p', '4p', '6p', '8p'].map(
        (label, i) => ({ label, temp: 34 + i * 3 }),
      ),
    },
    lead: outfit(
      ['navy oxford', 'grey chinos', 'white sneakers'],
      'Navy and grey keep it calm.',
    ),
    alternatives: [
      outfit(['grey tee', 'jeans', 'white sneakers'], 'Easy for a mild day.'),
      outfit(['white tee', 'jeans', 'loafers'], 'Template pick.'),
    ],
    footnote: { active: 40, fit: fitOf(FUNNEL), skipped_recent: 3 },
    lock: null,
    funnel: FUNNEL,
  },
  planned_just_now: false,
  worn: null,
  defaults: { occasion: 'office', bike: false },
  occasions: ['office', 'wfh', 'date', 'weekend', 'travel', 'event'],
}

const rev = (id, name, flags) => ({
  garment: garment(id, name),
  flags: flags.map(([kind, sentence]) => ({ kind, sentence })),
  opinion: null,
  suggested: 'donate',
  back_on: '2027-05-01',
  size: 'M',
})

const REVIEW = {
  day: '2026-11-10',
  turn: { name: 'autumn', on: '2026-10-25', open: true },
  next_turn: 'late April',
  opinion_batch_on: '2026-11-08',
  banner: {
    turn: 'autumn',
    turn_on: '2026-10-25',
    season: 'summer',
    count: 2,
    until: 'May',
  },
  tiles: { active: 6, worn_30: 3, flagged: 3, gone_this_year: 1 },
  deck: [
    rev('g1', 'never worn', [
      ['unworn', 'Not worn in the last twelve months.'],
    ]),
    rev('g2', 'linen shirt', [['out_of_season', 'Out of season until May.']]),
  ],
  due_back: [garment('due1', 'Linen shirt', { status: 'packed' })],
  listed: [
    garment(
      'l1',
      'Averyveryveryverylongunbrokengarmentnamewithoutanyspaces12345678',
      { status: 'listed', notes: 'A small mark on one cuff.', paid: '40.00' },
    ),
  ],
}

const PROFILE = {
  sizes: { top: 'M' },
  coloring: {},
  build_fit: null,
  style_words: ['minimal'],
  dislikes: [],
  weekly_occasions: [
    'office',
    'office',
    'wfh',
    'office',
    'wfh',
    'weekend',
    'weekend',
  ],
  weekly_bike: [false, false, false, false, false, false, false],
  spring_turn: '04-25',
  autumn_turn: '10-01',
  repeat_top_days: 7,
  repeat_outfit_weeks: 3,
  tag_budget: 12,
  plan_budget: 6,
  plan_day: 6,
  wears_before_wash: {},
  rank_images: false,
  occasions: ['office', 'wfh', 'date', 'weekend', 'travel', 'event'],
}

// The plan after a turned-down top: another top leads, the funnel shows it.
const REPLANNED = {
  ...TODAY,
  planned_just_now: true,
  plan: {
    ...TODAY.plan,
    lead: outfit(
      ['grey tee', 'grey chinos', 'white sneakers'],
      'Easy for a mild day.',
    ),
    funnel: LITERAL_FUNNEL,
  },
}

const DAY_MS = 24 * 3600 * 1000
const shiftDay = (iso, n) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10)

/**
 * The week read (#562) for the week holding `day`: the fixture's week (a
 * Sunday on, today a Tuesday) moved by whole weeks, with every day string
 * moved with it. `today` is the server's, so it never moves. Today's row
 * is not stale, so it can be marked worn; once it is, its row is worn.
 */
function weekBody(day, { today, worn }) {
  const weeks = Math.floor(
    (Date.parse(`${day}T00:00:00Z`) -
      Date.parse(`${WEEK_READ.start}T00:00:00Z`)) /
      (7 * DAY_MS),
  )
  const body = JSON.parse(
    JSON.stringify(WEEK_READ).replace(/"(\d{4}-\d{2}-\d{2})"/g, (_, iso) =>
      JSON.stringify(shiftDay(iso, weeks * 7)),
    ),
  )
  body.today = today
  for (const entry of body.days) {
    if (entry.day !== today) continue
    entry.stale = null
    if (worn && entry.plan) {
      entry.state = 'worn'
      entry.queue_state = 'none'
      entry.plan.worn_garments = entry.plan.lead.garments.map((g) => g.id)
      // A worn tile has no qualifier, as the server's `worn` tiles.
      entry.worn = entry.plan.lead.garments.map((g) => ({
        ...g,
        qualifier: null,
      }))
    }
  }
  return body
}

// ---- The week's editing routes (#563) -------------------------------------
// The server's rules, copied: a worn day is never changed, a pinned day is
// kept by fill and redo, an override that changes a pinned day unpins it, a
// swap pins, and a later day that now repeats the top is planned again and
// named in `moved`. The 2026-11-17 lesson: a mock that drops a rule hides the
// bug it guards, so each rule here has the server's name.

/** What the drain writes into a waiting row's note when the model is out. */
const OUTAGE_NOTE = 'Gemini’s daily quota is used up'

const clone = (value) => JSON.parse(JSON.stringify(value))

/** Every garment the fixtures show, by id, in the order first seen. */
function registry() {
  const tiles = new Map()
  const add = (garments) => {
    for (const g of garments) if (!tiles.has(g.id)) tiles.set(g.id, clone(g))
  }
  const plans = [
    ...WEEK_READ.days.map((d) => d.plan),
    ...WEEK_EDIT.fill.days.map((d) => d.plan),
    WEEK_EDIT.swap.plan,
  ]
  for (const plan of plans) {
    if (!plan) continue
    add(plan.lead.garments)
    for (const alt of plan.alternatives ?? []) add(alt.garments)
  }
  return tiles
}
const TILES = registry()
const byName = (name) => [...TILES.values()].find((g) => g.name === name)
// The top each occasion's rule picks first: office is "top 1" and a date is
// the "top 4" the fixture's Saturday already has, so a date on Wednesday
// repeats it and moves Saturday.
const PREFERRED_TOP = {
  office: 'top 1',
  wfh: 'top 2',
  weekend: 'top 3',
  date: 'top 4',
}
const BASE_PLAN = WEEK_EDIT.fill.days[1].plan

/** A rules plan for a day: the occasion's pieces minus the ones turned down. */
function rulesPlan(day, occasion, bike, out) {
  const plan = clone(BASE_PLAN)
  plan.day = day
  plan.occasion = occasion
  plan.bike = bike
  plan.ranked_by = 'template'
  plan.lock = null
  const garments = plan.lead.garments.map((tile) => {
    const want =
      tile.slot === 'top'
        ? byName(PREFERRED_TOP[occasion] ?? 'top 0')
        : TILES.get(tile.id)
    if (!out.has(want.id)) return clone(want)
    const other = [...TILES.values()].find(
      (g) => g.slot === tile.slot && !out.has(g.id) && g.name !== want.name,
    )
    return clone(other ?? want)
  })
  plan.lead = { ...plan.lead, garments, ranked_by: 'template' }
  delete plan.lead.swapped
  delete plan.lead.swaps
  return plan
}

/** A plain (`page`-local) server for the week's editing routes. */
function weekServer({ today, rowsOf, getWorn }) {
  const days = new Map()
  const server = {
    today,
    editUntil: WEEK_READ.edit_until,
    outage: false,
    delayMs: 0,
    empty: false,
    queueRuns: [],
    planCalls: [],
    entry(day) {
      if (!days.has(day)) {
        const body = weekBody(day, { today, worn: false })
        const found = body.days.find((e) => e.day === day)
        if (!found) return null
        if (server.empty) {
          Object.assign(found, {
            worn: null,
            plan: null,
            state: null,
            queue_state: null,
            stale: null,
          })
        }
        days.set(day, found)
      }
      return days.get(day)
    },
    /** The week read with the page's changes laid over the fixture. */
    read(day) {
      const body = weekBody(day, { today, worn: getWorn() })
      body.days = body.days.map((e) => {
        if (e.day === today && getWorn()) return e
        return server.entry(e.day) ?? e
      })
      return clone(body)
    },
    outOf(day) {
      return new Set(rowsOf(day))
    },
    replan(entry) {
      entry.plan = rulesPlan(
        entry.day,
        entry.occasion,
        entry.bike,
        server.outOf(entry.day),
      )
      entry.state = 'projected'
      entry.stale = null
      entry.queue_state = 'waiting'
      entry.queue_note = null
    },
    /** Later projected days that now repeat `day`'s top: planned again. */
    followOn(day) {
      const top = server
        .entry(day)
        ?.plan?.lead.garments.find((g) => g.slot === 'top')
      const moved = []
      for (const [other, e] of [...days].sort()) {
        if (other <= day || e.state !== 'projected' || !e.plan) continue
        const mine = e.plan.lead.garments.find((g) => g.slot === 'top')
        if (!top || mine?.id !== top.id) continue
        const out = server.outOf(other)
        out.add(top.id)
        e.plan = rulesPlan(other, e.occasion, e.bike, out)
        moved.push(other)
      }
      return moved
    },
    /** Make sure the days of the week holding `day` are all loaded. */
    load(day) {
      for (const e of weekBody(day, { today, worn: false }).days)
        server.entry(e.day)
    },
  }
  return server
}

const DAY = /(\d{4}-\d{2}-\d{2})/

/** The keys of `values` that hold something: the server drops the blank ones. */
const filled = (values) =>
  Object.fromEntries(
    Object.entries(values).filter(([, v]) => String(v ?? '').trim() !== ''),
  )

/** `PATCH /profile`: the fields sent, laid over `profile`, blanks dropped. */
function patchedProfile(profile, fields) {
  const next = { ...profile, ...fields }
  for (const key of ['sizes', 'coloring', 'wears_before_wash'])
    if (key in fields) next[key] = filled(fields[key] ?? {})
  return next
}

/** The routes under `/api/closet` the Week page writes; null when not one. */
async function weekRoute(server, route, pathname, search, json, fail) {
  const request = route.request()
  const method = request.method()
  if (!/\/(plans\/|days\/|week\/plan|candidates)/.test(pathname)) return null
  const dayOf = () => pathname.match(DAY)?.[1]
  server.load(dayOf() ?? server.today)
  if (/\/plans\/[\d-]+\/pin$/.test(pathname) && method === 'POST') {
    const e = server.entry(dayOf())
    if (e.state === 'worn') return fail(409, 'A worn day cannot be pinned.')
    if (!e.plan) return fail(404, 'No plan for that day.')
    e.state = request.postDataJSON().pinned ? 'pinned' : 'projected'
    return json({ day: e.day, state: e.state })
  }
  if (/\/days\/[\d-]+$/.test(pathname) && /^(PUT|DELETE)$/.test(method)) {
    const e = server.entry(dayOf())
    const body = method === 'PUT' ? request.postDataJSON() : null
    e.override = body ? { occasion: body.occasion, bike: body.bike } : null
    const before = [e.occasion, e.bike]
    e.occasion = e.override?.occasion ?? e.usual.occasion
    e.bike = e.override?.bike ?? e.usual.bike
    const unpinned =
      e.state === 'pinned' && (before[0] !== e.occasion || before[1] !== e.bike)
    if (unpinned) e.state = 'projected'
    if (!body) return route.fulfill({ status: 204 })
    return json({ day: e.day, ...e.override, unpinned })
  }
  if (/\/plans\/[\d-]+\/swap$/.test(pathname) && method === 'POST') {
    const e = server.entry(dayOf())
    if (e.state === 'worn') return fail(409, 'A worn day cannot be swapped.')
    const { slot, garment_id: id } = request.postDataJSON()
    const was = e.plan.lead.garments.find((g) => g.slot === slot)
    e.plan.lead.garments = e.plan.lead.garments.map((g) =>
      g.slot === slot ? clone(TILES.get(id)) : g,
    )
    e.plan.lead.swapped = true
    e.plan.lead.swaps = { ...e.plan.lead.swaps, [slot]: was.id }
    e.state = 'pinned'
    return json({
      ...clone(WEEK_EDIT.swap),
      day: e.day,
      moved: server.followOn(e.day),
    })
  }
  if (/\/plans\/[\d-]+\/look$/.test(pathname) && method === 'POST') {
    const e = server.entry(dayOf())
    if (e.state === 'worn') return fail(409, 'That outfit was worn')
    if (!e.plan) return fail(404, 'No plan for that day')
    const { look_id: id } = request.postDataJSON()
    const look = LOOKS.find((l) => l.id === id)
    if (!look || !look.available)
      return fail(422, 'A piece of that look is not available')
    e.plan.lead.garments = look.garments.map((g) => clone(TILES.get(g.id) ?? g))
    e.state = 'pinned'
    return json({
      day: e.day,
      occasion: e.occasion,
      bike: e.bike,
      state: 'pinned',
      plan: clone(e.plan),
      moved: server.followOn(e.day),
    })
  }
  if (pathname === '/api/closet/candidates' && search.has('day')) {
    const slot = search.get('slot')
    return json({
      candidates: [...TILES.values()]
        .filter((g) => g.slot === slot)
        .slice(0, 6),
    })
  }
  if (pathname === '/api/closet/week/plan' && method === 'POST') {
    const { start, days: count, mode } = request.postDataJSON()
    server.planCalls.push({ start, days: count, mode })
    const queued = []
    const moved = []
    for (let i = 0; i < count; i += 1) {
      const day = shiftDay(start, i)
      const e = server.entry(day)
      if (!e || day < server.today || day > server.editUntil) continue
      if (e.state === 'worn' || e.state === 'pinned') continue
      const current =
        e.plan &&
        e.plan.occasion === e.occasion &&
        e.plan.bike === e.bike &&
        !e.stale
      if (mode === 'redo') {
        if (e.state !== 'projected') continue
        e.queue_state = 'waiting'
        e.queue_note = null
      } else if (mode === 'fill' && current) continue
      else server.replan(e)
      queued.push(day)
      for (const m of server.followOn(day))
        if (!moved.includes(m)) moved.push(m)
    }
    return json({ days: [], moved, queued })
  }
  if (pathname === '/api/closet/plans/queue/run' && method === 'POST') {
    const { day } = request.postDataJSON()
    server.queueRuns.push(day)
    if (server.delayMs) await new Promise((r) => setTimeout(r, server.delayMs))
    const e = server.entry(day)
    if (server.outage) {
      e.queue_note = OUTAGE_NOTE
      return json({ ranked: 0, struck: 0, moved: [] })
    }
    // The model keeps the rules' pieces but for the top: a changed piece.
    const out = server.outOf(day)
    const top = e.plan.lead.garments.find((g) => g.slot === 'top')
    out.add(top.id)
    e.plan = rulesPlan(day, e.occasion, e.bike, out)
    e.plan.ranked_by = 'model'
    e.plan.lead.ranked_by = 'model'
    e.queue_state = 'none'
    e.queue_note = null
    return json({ ranked: 1, struck: 0, moved: server.followOn(day) })
  }
  return null
}

// Trips (#847): a summary list and one planned trip. Dates are fixed, far
// ahead of the run, so the trip always lands under Upcoming. Names are
// synthetic. The id holds no `plans/`, `days/` or `candidates`, which the
// Week's editing routes would claim.
export const TRIP_ID = '11111111-1111-4111-8111-111111111111'
const TRIP_PIECE = (n, extra = {}) => ({
  id: `tp${n}`,
  name: `Trip piece ${n}`,
  image: null,
  primary_hex: '#336699',
  status: 'active',
  available: true,
  days: ['2027-03-01', '2027-03-02'],
  checked: false,
  needs_washing: false,
  ...extra,
})
const TRIP_SUMMARY = {
  id: TRIP_ID,
  name: 'Test trip',
  starts_on: '2027-03-01',
  ends_on: '2027-03-02',
  laundry_every: null,
  pack_light: false,
  created_at: '2027-02-01T00:00:00Z',
  day_count: 2,
  planned: true,
  stale: false,
  packed_count: 3,
  checked_count: 0,
  gap_count: 1,
}
const TRIP = {
  ...TRIP_SUMMARY,
  missed: [
    { slot: 'top', limit: 2 },
    { slot: 'bottom', limit: 2 },
  ],
  days: [
    {
      day: '2027-03-01',
      occasion: 'travel',
      low: 50,
      high: 60,
      wet: true,
      snow: true,
    },
    {
      day: '2027-03-02',
      occasion: 'event',
      low: 40,
      high: 55,
      wet: false,
      snow: false,
    },
  ],
  packing: [
    {
      slot: 'top',
      items: [TRIP_PIECE(1), TRIP_PIECE(2, { needs_washing: true })],
    },
    { slot: 'shoes', items: [TRIP_PIECE(3)] },
  ],
  day_plans: [
    {
      day: '2027-03-01',
      occasion: 'travel',
      low: 50,
      high: 60,
      wet: true,
      snow: true,
      cold: ['shoes'],
      outfit: [
        {
          slot: 'top',
          id: 'tp1',
          name: 'Trip piece 1',
          image: null,
          primary_hex: '#336699',
          available: true,
          swapped: false,
        },
        {
          slot: 'shoes',
          id: 'tp3',
          name: 'Trip piece 3',
          image: null,
          primary_hex: null,
          available: true,
          swapped: false,
        },
      ],
      relaxed: {},
      gaps: ['bottom'],
    },
    {
      day: '2027-03-02',
      occasion: 'event',
      low: 40,
      high: 55,
      wet: false,
      snow: false,
      cold: [],
      outfit: [
        {
          slot: 'top',
          id: 'tp2',
          name: 'Trip piece 2',
          image: null,
          primary_hex: null,
          available: true,
          swapped: false,
        },
      ],
      relaxed: {},
      gaps: [],
    },
  ],
}
const TRIP_POOL = [
  {
    id: 'tpp1',
    name: 'Pool piece 1',
    image: null,
    primary_hex: null,
    available: true,
  },
  {
    id: 'tpp2',
    name: 'Pool piece 2',
    image: null,
    primary_hex: null,
    available: true,
  },
]

// Saved looks (#836): one that can be applied and one with a packed piece and
// a gone piece. Names are synthetic. Pieces are slot, id, name and the
// availability the route reports.
const lookPiece = (slot, name, extra = {}) => ({
  slot,
  id: `look-${slot}`,
  name,
  status: 'active',
  image: null,
  primary_hex: '#334455',
  available: true,
  in_wash: false,
  ...extra,
})
const LOOKS = [
  {
    id: 'look-1',
    name: 'Office, navy and grey',
    occasion: 'office',
    bike: false,
    note: null,
    created_at: '2026-11-24T10:00:00Z',
    last_applied_on: '2026-12-08',
    available: true,
    garments: [
      lookPiece('top', 'Navy oxford'),
      lookPiece('bottom', 'Grey chinos'),
      lookPiece('shoes', 'Brown boots'),
    ],
  },
  {
    id: 'look-2',
    name: 'Dinner out',
    occasion: null,
    bike: false,
    note: null,
    created_at: '2026-11-20T10:00:00Z',
    last_applied_on: null,
    available: false,
    garments: [
      lookPiece('outer', 'Wool overcoat', {
        id: 'look-outer',
        status: 'packed',
        available: false,
      }),
      lookPiece('top', 'Navy oxford', { id: 'look-top-2' }),
      lookPiece('bottom', 'Grey chinos', { id: 'look-bottom-2' }),
      lookPiece('shoes', 'Olive boots', {
        id: 'look-shoes-2',
        status: 'gone',
        available: false,
      }),
    ],
  },
]

/** The routes under `/api/closet/looks`; null when the path is not one. */
function looksRoute(route, pathname, json) {
  if (!pathname.startsWith('/api/closet/looks')) return null
  const method = route.request().method()
  const rest = pathname.slice('/api/closet/looks'.length)
  if (method === 'DELETE') return route.fulfill({ status: 204 })
  if (method === 'POST')
    return route.fulfill({
      status: 201,
      json: { ...clone(LOOKS[0]), ...route.request().postDataJSON() },
    })
  if (method === 'PATCH')
    return json({ ...clone(LOOKS[0]), ...route.request().postDataJSON() })
  return rest === '' ? json(clone(LOOKS)) : json(clone(LOOKS[0]))
}

/** The routes under `/api/closet/trips`; null when the path is not one. */
function tripsRoute(route, pathname, json) {
  if (!pathname.startsWith('/api/closet/trips')) return null
  const method = route.request().method()
  const rest = pathname.slice('/api/closet/trips'.length)
  if (method === 'DELETE') return route.fulfill({ status: 204 })
  if (method !== 'GET') {
    // Writes answer with the full trip, as the server does.
    return route.fulfill({
      status: rest === '' && method === 'POST' ? 201 : 200,
      json: clone(TRIP),
    })
  }
  if (rest === '') return json([clone(TRIP_SUMMARY)])
  if (rest.endsWith('/pool')) return json(clone(TRIP_POOL))
  return json(clone(TRIP))
}

/**
 * Routes `/api/closet/**` to the fixtures above on `page`. `today` is the
 * server's day for the Week page (default: the fixture's Tuesday); a
 * Saturday there makes Tomorrow a day of the next week. `forSale` adds
 * Review's listed piece to the closet list, so its own page can be opened
 * (`/admin/closet/l1`). `sales` starts pieces already sold, as
 * `{id: price or null}` (#1345); `recovered` replaces Insights' block.
 */
export async function mockCloset(
  page,
  {
    today = WEEK_READ.today,
    forSale = false,
    sales = {},
    recovered = INSIGHTS.recovered,
  } = {},
) {
  // Mark sold and its undo (#1343): the ids sold, newest last, and each
  // one's current sale (#1345), as `GET /garments/{id}/sale` answers it.
  const sold = Object.keys(sales)
  const saleRow = (price) => ({ decided_on: '2026-12-28', sold_price: price })
  const saleOf = new Map(
    Object.entries(sales).map(([id, price]) => [id, saleRow(price)]),
  )
  const listedNow = () =>
    REVIEW.listed.map((g) =>
      sold.includes(g.id) ? { ...g, status: 'gone' } : g,
    )
  // Today's Wore this (`WornOut`), null until posted. The history fixture
  // also lists today, so that day can be edited and undone there; Today and
  // the Week start unworn so that it can be marked.
  let worn = null
  // Worn days as `GET /history` lists them, by day.
  const history = new Map([
    [
      today,
      {
        day: today,
        occasion: 'office',
        bike: false,
        source: 'own',
        editable: true,
        garments: GARMENTS.slice(0, 2).map((g) => ({
          slot: g.category,
          id: g.id,
        })),
      },
    ],
  ])
  let nextOutfit = 1
  let profile = clone(PROFILE)
  // The feedback rows this page has saved; Today's plan follows them.
  let rows = []
  let nextId = 1
  // The Week page's editing state, for a test to read and switch:
  // `outage`, `empty`, `queueRuns` (every model call), `planCalls`.
  const server = weekServer({
    today,
    rowsOf: (day) => rows.filter((r) => r.day === day).map((r) => r.garment_id),
    getWorn: () => worn !== null,
  })
  page.closetWeek = server
  // What-if (#564): the query of every GET, for a test to count.
  page.whatIfCalls = []
  await page.route('**/api/closet/**', async (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const json = (body) => route.fulfill({ json: body })
    const fail = (status, detail) => route.fulfill({ status, json: { detail } })
    const trips = tripsRoute(route, pathname, json)
    if (trips !== null) return trips
    const looks = looksRoute(route, pathname, json)
    if (looks !== null) return looks
    const edited = await weekRoute(
      server,
      route,
      pathname,
      searchParams,
      json,
      fail,
    )
    if (edited !== null) return edited
    if (/\/image$/.test(pathname))
      return route.fulfill({
        body: Buffer.from(PIXEL, 'base64'),
        contentType: 'image/png',
      })
    if (pathname === '/api/closet/fit-check' && request.method() === 'POST') {
      // Fit check (#844): the second colour has no readable photo.
      const { colour } = request.postDataJSON() ?? {}
      return json(
        colour === READ.colours[1].external_id ? { ...NO_PHOTO, colour } : READ,
      )
    }
    if (pathname === '/api/closet/feedback' && request.method() === 'POST') {
      const body = request.postDataJSON()
      const tileOf = TODAY.plan.lead.garments.find(
        (g) => g.id === body.garment_id,
      )
      if (!tileOf) {
        // A piece on a Week day: one row per piece, kind and day.
        const held = rows.find(
          (r) =>
            r.garment_id === body.garment_id &&
            r.kind === body.kind &&
            r.day === (body.day ?? null),
        )
        if (held) return route.fulfill({ status: 200, json: held })
        const piece = TILES.get(body.garment_id)
        const row = {
          id: `f${nextId++}`,
          garment_id: body.garment_id,
          kind: body.kind,
          occasion: body.occasion ?? null,
          day: body.kind === 'never_for_occasion' ? null : (body.day ?? null),
          name: piece.name,
          slot: piece.slot,
          primary_color: 'navy',
          primary_hex: piece.primary_hex ?? '#334455',
          created_at: '2026-11-09T07:00:00Z',
        }
        rows.push(row)
        return route.fulfill({ status: 201, json: row })
      }
      const row = {
        id: `f${nextId++}`,
        garment_id: body.garment_id,
        kind: body.kind,
        occasion: body.occasion ?? null,
        day: body.kind === 'never_for_occasion' ? null : TODAY.plan.day,
        name: tileOf?.name ?? 'piece',
        slot: tileOf?.slot ?? 'top',
        primary_color: 'navy',
        primary_hex: tileOf?.primary_hex ?? '#334455',
        created_at: '2026-11-09T07:00:00Z',
      }
      rows.push(row)
      return route.fulfill({ status: 201, json: row })
    }
    if (/\/feedback\/f\d+$/.test(pathname) && request.method() === 'DELETE') {
      const id = pathname.split('/').pop()
      rows = rows.filter((r) => r.id !== id)
      return route.fulfill({ status: 204 })
    }
    if (pathname === '/api/closet/wore' && request.method() === 'POST') {
      // A second Wore this for a day replaces the first.
      const { day: posted, ...body } = request.postDataJSON()
      const day = posted ?? today
      history.set(day, { day, ...body, editable: true })
      const outfit = { id: `o${nextOutfit++}`, ...body }
      if (day === today) worn = outfit
      return route.fulfill({
        status: 201,
        json: { worn: outfit, moved: [] },
      })
    }
    if (/\/wore\/[\d-]+$/.test(pathname) && request.method() === 'DELETE') {
      const day = pathname.match(DAY)[1]
      if (!history.delete(day)) return fail(404, 'Nothing was worn that day')
      if (day === today) worn = null
      return route.fulfill({ status: 204 })
    }
    if (pathname === '/api/closet/plan' && request.method() === 'POST')
      return json({ ...(rows.length ? REPLANNED : TODAY), worn })
    if (pathname === '/api/closet/profile' && request.method() === 'PATCH') {
      profile = patchedProfile(profile, request.postDataJSON())
      return json(profile)
    }
    if (pathname === '/api/closet/whatif' && request.method() === 'GET') {
      page.whatIfCalls.push(searchParams.toString())
      const low = searchParams.get('low')
      const high = searchParams.get('high')
      if (low !== null && high !== null && Number(low) > Number(high))
        return fail(422, 'The low must not be above the high')
      const occasion = searchParams.get('occasion')
      const bike = searchParams.get('bike')
      const typed = low !== null && Number(high) <= 40
      const base =
        occasion === 'event'
          ? WHATIF.nothing_fits
          : typed
            ? WHATIF.typed_cold
            : WHATIF.forecast
      return json({
        ...base,
        day: searchParams.get('day') ?? base.day,
        occasion: occasion ?? base.occasion,
        bike: bike === null ? base.bike : bike === 'true',
      })
    }
    const sale = pathname.match(/\/garments\/([^/]+)\/sold$/)
    if (sale && request.method() === 'POST') {
      sold.push(sale[1])
      saleOf.set(sale[1], saleRow(request.postDataJSON()?.sold_price ?? null))
      return json({
        undo: 'u-sold',
        id: sale[1],
        status: 'gone',
        sold_price: request.postDataJSON()?.sold_price ?? null,
      })
    }
    if (pathname === '/api/closet/undo' && request.method() === 'POST') {
      const ids = sold.splice(-1)
      ids.forEach((id) => saleOf.delete(id))
      return json({ ids, skipped: 0 })
    }
    const priced = pathname.match(/\/garments\/([^/]+)\/sale$/)
    if (priced) {
      const row = saleOf.get(priced[1])
      if (!row) return fail(404, 'No current sale')
      if (request.method() === 'PATCH')
        row.sold_price = request.postDataJSON().sold_price
      return json(row)
    }
    if (request.method() !== 'GET') return json(request.postDataJSON?.() ?? {})
    if (pathname === '/api/closet/feedback') return json({ feedback: rows })
    if (pathname === '/api/closet/garments')
      return json({
        garments: forSale ? [...GARMENTS, ...listedNow()] : GARMENTS,
        counts,
      })
    if (pathname.startsWith('/api/closet/garments/')) return json(GARMENTS[0])
    if (pathname === '/api/closet/today') return json({ ...TODAY, worn })
    if (pathname === '/api/closet/week') {
      const day = new URL(request.url()).searchParams.get('day') ?? today
      return json(server.read(day))
    }
    if (pathname === '/api/closet/history') {
      const days = [...history.values()].sort((a, b) =>
        b.day.localeCompare(a.day),
      )
      return json({ days, total: days.length, limit: 30, offset: 0 })
    }
    if (pathname === '/api/closet/review')
      return json({
        ...REVIEW,
        listed: listedNow().filter((g) => g.status === 'listed'),
        sizes: profile.sizes,
      })
    if (pathname === '/api/closet/insights')
      return json({ ...INSIGHTS, recovered })
    if (pathname === '/api/closet/candidates')
      return json({
        candidates: [
          tile('top', 'c1', 'grey tee'),
          tile('top', 'c2', 'white tee'),
        ],
      })
    if (pathname === '/api/closet/profile') return json(profile)
    return json({})
  })
}
