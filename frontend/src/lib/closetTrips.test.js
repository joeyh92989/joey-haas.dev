import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildDays,
  create,
  get,
  groupByUpcoming,
  list,
  plan,
  pool,
  remove,
  setChecked,
  setSwap,
  tripStatus,
  update,
} from './closetTrips.js'

const reply = (status, body) => ({
  ok: status < 400,
  status,
  json: async () => body,
})

function stub(response) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), init })
      if (response instanceof Error || response instanceof DOMException)
        throw response
      return response
    }),
  )
  return calls
}

afterEach(() => vi.unstubAllGlobals())

const ID = '11111111-2222-3333-4444-555555555555'
const bodyOf = (call) => JSON.parse(call.init.body)

describe('reads', () => {
  it('list and get read the routes and return the body', async () => {
    const calls = stub(reply(200, [{ id: ID }]))
    expect(await list()).toEqual([{ id: ID }])
    expect(await get(ID)).toEqual([{ id: ID }])
    expect(calls[0].url).toBe('/api/closet/trips')
    expect(calls[1].url).toBe(`/api/closet/trips/${ID}`)
    expect(calls[0].init.credentials).toBe('include')
  })

  it('throws HTTP n on a failed read', async () => {
    stub(reply(404, { detail: 'No such trip' }))
    await expect(get(ID)).rejects.toThrow('HTTP 404')
    await expect(list()).rejects.toThrow('HTTP 404')
  })

  it('passes the signal through', async () => {
    const calls = stub(reply(200, []))
    const controller = new AbortController()
    await list({ signal: controller.signal })
    expect(calls[0].init.signal).toBe(controller.signal)
  })

  it('pool sends the day and slot, encoded', async () => {
    const calls = stub(reply(200, [{ id: 'g' }]))
    expect(await pool(ID, '2026-12-20', 'top')).toEqual([{ id: 'g' }])
    expect(calls[0].url).toBe(
      `/api/closet/trips/${ID}/pool?day=2026-12-20&slot=top`,
    )
    stub(reply(422, { detail: 'x' }))
    await expect(pool(ID, '2026-12-20', 'top')).rejects.toThrow('HTTP 422')
  })
})

describe('trip ids', () => {
  const ODD = 'a/b?c#d'
  const ENC = 'a%2Fb%3Fc%23d'

  it('are URI-encoded in every path', async () => {
    const calls = stub(reply(200, {}))
    await get(ODD)
    await pool(ODD, '2026-12-20', 'top')
    await update(ODD, {})
    await remove(ODD)
    await plan(ODD)
    await setSwap(ODD, '2026-12-20', 'top', null)
    await setChecked(ODD, 'g', true)
    expect(calls.map((c) => c.url)).toEqual([
      `/api/closet/trips/${ENC}`,
      `/api/closet/trips/${ENC}/pool?day=2026-12-20&slot=top`,
      `/api/closet/trips/${ENC}`,
      `/api/closet/trips/${ENC}`,
      `/api/closet/trips/${ENC}/plan`,
      `/api/closet/trips/${ENC}/swaps`,
      `/api/closet/trips/${ENC}/checked`,
    ])
  })
})

describe('writes', () => {
  it('create POSTs the fields and returns the trip', async () => {
    const calls = stub(reply(201, { id: ID, name: 'Trip' }))
    const fields = { name: 'Trip', starts_on: '2026-12-20' }
    const result = await create(fields)
    expect(result).toEqual({
      ok: true,
      status: 201,
      trip: { id: ID, name: 'Trip' },
    })
    expect(calls[0].url).toBe('/api/closet/trips')
    expect(calls[0].init.method).toBe('POST')
    expect(bodyOf(calls[0])).toEqual(fields)
  })

  it('update PATCHes only the given fields', async () => {
    const calls = stub(reply(200, { id: ID }))
    await update(ID, { name: 'New' })
    expect(calls[0].url).toBe(`/api/closet/trips/${ID}`)
    expect(calls[0].init.method).toBe('PATCH')
    expect(bodyOf(calls[0])).toEqual({ name: 'New' })
  })

  it('returns the detail of a refusal', async () => {
    stub(reply(422, { detail: 'A trip is at most 31 days' }))
    expect(await create({})).toEqual({
      ok: false,
      status: 422,
      detail: 'A trip is at most 31 days',
    })
  })

  it('turns a validation list into a readable detail', async () => {
    stub(
      reply(422, {
        detail: [
          {
            loc: ['body', 'name'],
            msg: 'String should have at least 1 character',
          },
          { loc: ['body', 'days'], msg: 'Field required' },
        ],
      }),
    )
    expect(await create({})).toEqual({
      ok: false,
      status: 422,
      detail: 'name: String should have at least 1 character',
    })
  })

  it('uses the message alone when the item has no field', async () => {
    stub(reply(422, { detail: [{ msg: 'Bad body' }] }))
    expect((await create({})).detail).toBe('Bad body')
  })

  it('leaves out a detail it cannot read', async () => {
    stub(reply(422, { detail: [{ loc: ['body'] }] }))
    expect(await create({})).toEqual({ ok: false, status: 422 })
    stub(reply(422, { detail: { nope: 1 } }))
    expect(await create({})).toEqual({ ok: false, status: 422 })
  })

  it('remove DELETEs and reads no body from a 204', async () => {
    const calls = stub({
      ok: true,
      status: 204,
      json: async () => {
        throw new Error('no body')
      },
    })
    expect(await remove(ID)).toEqual({ ok: true, status: 204 })
    expect(calls[0].init.method).toBe('DELETE')
  })

  it('plan POSTs with no body', async () => {
    const calls = stub(reply(200, { id: ID }))
    const result = await plan(ID)
    expect(result.trip).toEqual({ id: ID })
    expect(calls[0].url).toBe(`/api/closet/trips/${ID}/plan`)
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.body).toBeUndefined()
  })

  it('setSwap PUTs the day, slot and garment (null clears)', async () => {
    const calls = stub(reply(200, { id: ID }))
    await setSwap(ID, '2026-12-20', 'top', 'g1')
    await setSwap(ID, '2026-12-20', 'top', null)
    expect(calls[0].url).toBe(`/api/closet/trips/${ID}/swaps`)
    expect(calls[0].init.method).toBe('PUT')
    expect(bodyOf(calls[0])).toEqual({
      day: '2026-12-20',
      slot: 'top',
      garment_id: 'g1',
    })
    expect(bodyOf(calls[1]).garment_id).toBeNull()
  })

  it('setChecked PUTs the garment and the tick', async () => {
    const calls = stub(reply(200, { id: ID }))
    await setChecked(ID, 'g1', true)
    expect(calls[0].url).toBe(`/api/closet/trips/${ID}/checked`)
    expect(calls[0].init.method).toBe('PUT')
    expect(bodyOf(calls[0])).toEqual({ garment_id: 'g1', checked: true })
  })

  it('a network failure is status 0, an abort rethrows', async () => {
    stub(new TypeError('offline'))
    expect(await plan(ID)).toEqual({ ok: false, status: 0 })
    const abort = new DOMException('Aborted', 'AbortError')
    stub(abort)
    await expect(plan(ID)).rejects.toBe(abort)
  })
})

describe('buildDays', () => {
  const ONE = {
    occasion: 'casual',
    low: 60,
    high: 75,
    wet: false,
    snow: false,
  }

  it('prefills every date from day one', () => {
    expect(buildDays('2026-12-20', '2026-12-22', [], ONE)).toEqual([
      { day: '2026-12-20', ...ONE },
      { day: '2026-12-21', ...ONE },
      { day: '2026-12-22', ...ONE },
    ])
  })

  it('keeps edited days when the dates change and copies day one into new dates', () => {
    const prev = [
      { day: '2026-12-20', ...ONE },
      { ...ONE, day: '2026-12-21', occasion: 'work', low: 30, high: 40 },
    ]
    const days = buildDays('2026-12-21', '2026-12-23', prev, ONE)
    expect(days.map((d) => d.day)).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
    ])
    expect(days[0]).toEqual(prev[1])
    expect(days[1]).toEqual({ day: '2026-12-22', ...ONE })
  })

  it('crosses a month and year by UTC math', () => {
    const days = buildDays('2026-12-30', '2027-01-02', [], ONE)
    expect(days.map((d) => d.day)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ])
  })

  it('carries rain and snow, false where an entry lacks them', () => {
    const prev = [{ day: '2026-12-21', occasion: 'work', low: 30, high: 40 }]
    const dayOne = { ...ONE, wet: true, snow: true }
    const [first, second] = buildDays('2026-12-20', '2026-12-21', prev, dayOne)
    expect(first).toMatchObject({ wet: true, snow: true })
    expect(second).toMatchObject({ wet: false, snow: false })
  })

  it('caps at 31 days', () => {
    expect(buildDays('2026-12-01', '2027-03-01', [], ONE)).toHaveLength(31)
    expect(buildDays('2026-12-01', '2026-12-31', [], ONE)).toHaveLength(31)
  })

  it('is empty for a missing or reversed range', () => {
    expect(buildDays('2026-12-22', '2026-12-20', [], ONE)).toEqual([])
    expect(buildDays('', '2026-12-20', [], ONE)).toEqual([])
    expect(buildDays('2026-12-20', 'nope', [], ONE)).toEqual([])
  })

  it('does not share the day-one object between days', () => {
    const days = buildDays('2026-12-20', '2026-12-21', [], ONE)
    days[0].low = 1
    expect(days[1].low).toBe(60)
  })
})

describe('tripStatus', () => {
  it('names the three states', () => {
    expect(tripStatus({ planned: false, stale: false })).toBe('notPlanned')
    expect(tripStatus({ planned: false, stale: true })).toBe('notPlanned')
    expect(tripStatus({ planned: true, stale: false })).toBe('planned')
    expect(tripStatus({ planned: true, stale: true })).toBe('stale')
  })
})

describe('groupByUpcoming', () => {
  const trip = (id, starts_on, ends_on) => ({ id, starts_on, ends_on })

  it('puts upcoming soonest first and past latest first', () => {
    const trips = [
      trip('old', '2026-01-01', '2026-01-05'),
      trip('later', '2027-02-01', '2027-02-03'),
      trip('soon', '2026-12-20', '2026-12-22'),
      trip('older', '2025-06-01', '2025-06-02'),
    ]
    const { upcoming, past } = groupByUpcoming(trips, '2026-12-15')
    expect(upcoming.map((t) => t.id)).toEqual(['soon', 'later'])
    expect(past.map((t) => t.id)).toEqual(['old', 'older'])
  })

  it('counts a trip in progress, and one ending today, as upcoming', () => {
    const trips = [
      trip('now', '2026-12-10', '2026-12-18'),
      trip('today', '2026-12-13', '2026-12-15'),
      trip('over', '2026-12-10', '2026-12-14'),
    ]
    const { upcoming, past } = groupByUpcoming(trips, '2026-12-15')
    expect(upcoming.map((t) => t.id)).toEqual(['now', 'today'])
    expect(past.map((t) => t.id)).toEqual(['over'])
  })

  it('does not mutate its input', () => {
    const trips = [
      trip('b', '2026-12-20', '2026-12-21'),
      trip('a', '2026-12-16', '2026-12-17'),
    ]
    groupByUpcoming(trips, '2026-12-15')
    expect(trips[0].id).toBe('b')
  })
})
