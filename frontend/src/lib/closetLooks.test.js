import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyDays,
  applyLook,
  createLook,
  defaultName,
  deleteLook,
  lookGarments,
  lookMeta,
  loadApplyDays,
  loadLooks,
  knownTiles,
  missingCore,
  occasionWords,
  saveBlock,
  statusWord,
  unavailable,
  unavailableReason,
  updateLook,
} from './closetLooks.js'

const reply = (status, body) => ({
  ok: status < 400,
  status,
  json: async () => body,
})

function stub(...responses) {
  const calls = []
  const queue = [...responses]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), init })
      const next = queue.length > 1 ? queue.shift() : queue[0]
      if (next instanceof Error) throw next
      return next
    }),
  )
  return calls
}

afterEach(() => vi.unstubAllGlobals())

const ID = '11111111-2222-3333-4444-555555555555'
const bodyOf = (call) => JSON.parse(call.init.body)

const piece = (slot, over = {}) => ({
  slot,
  id: `${slot}-id`,
  name: `A ${slot}`,
  status: 'active',
  image: null,
  primary_hex: '#223344',
  available: true,
  in_wash: false,
  ...over,
})

describe('loadLooks', () => {
  it('reads the list', async () => {
    const calls = stub(reply(200, [{ id: ID }]))
    expect(await loadLooks()).toEqual([{ id: ID }])
    expect(calls[0].url).toBe('/api/closet/looks')
    expect(calls[0].init.credentials).toBe('include')
  })

  it('throws HTTP n on a failed read', async () => {
    stub(reply(500, {}))
    await expect(loadLooks()).rejects.toThrow('HTTP 500')
  })
})

describe('writes', () => {
  it('createLook posts the name, tags and pieces and returns the look', async () => {
    const calls = stub(reply(201, { id: ID, name: 'Dinner' }))
    const result = await createLook({
      name: 'Dinner',
      occasion: null,
      bike: false,
      garments: [{ slot: 'top', id: 'a' }],
    })
    expect(calls[0].url).toBe('/api/closet/looks')
    expect(calls[0].init.method).toBe('POST')
    expect(bodyOf(calls[0])).toEqual({
      name: 'Dinner',
      occasion: null,
      bike: false,
      garments: [{ slot: 'top', id: 'a' }],
    })
    expect(result).toEqual({
      ok: true,
      status: 201,
      look: { id: ID, name: 'Dinner' },
    })
  })

  it('a refusal carries the server’s detail', async () => {
    stub(reply(422, { detail: 'A look needs a top' }))
    expect(await createLook({ name: 'x', garments: [] })).toEqual({
      ok: false,
      status: 422,
      detail: 'A look needs a top',
    })
  })

  it('a network failure is status 0', async () => {
    stub(new TypeError('offline'))
    expect(await createLook({ name: 'x', garments: [] })).toEqual({
      ok: false,
      status: 0,
    })
  })

  it('updateLook patches only what it is given, null clearing the occasion', async () => {
    const calls = stub(reply(200, { id: ID, name: 'New' }))
    const result = await updateLook(ID, {
      name: 'New',
      occasion: null,
      bike: true,
    })
    expect(calls[0].url).toBe(`/api/closet/looks/${ID}`)
    expect(calls[0].init.method).toBe('PATCH')
    expect(bodyOf(calls[0])).toEqual({
      name: 'New',
      occasion: null,
      bike: true,
    })
    expect(result.look).toEqual({ id: ID, name: 'New' })
  })

  it('deleteLook reads 204 as done and 404 as already gone', async () => {
    const calls = stub(reply(204, null))
    expect(await deleteLook(ID)).toEqual({
      ok: true,
      status: 204,
      missing: false,
    })
    expect(calls[0].init.method).toBe('DELETE')
    stub(reply(404, { detail: 'No such look' }))
    const gone = await deleteLook(ID)
    expect(gone.ok).toBe(false)
    expect(gone.missing).toBe(true)
  })

  it('applyLook posts the look id to the day and reports busy, missing and moved', async () => {
    const calls = stub(reply(200, { day: '2026-12-16', moved: ['2026-12-17'] }))
    const done = await applyLook('2026-12-16', ID)
    expect(calls[0].url).toBe('/api/closet/plans/2026-12-16/look')
    expect(bodyOf(calls[0])).toEqual({ look_id: ID })
    expect(done).toMatchObject({ ok: true, moved: ['2026-12-17'] })

    stub(reply(409, { detail: 'That outfit was worn' }))
    expect(await applyLook('2026-12-16', ID)).toMatchObject({
      ok: false,
      status: 409,
      detail: 'That outfit was worn',
    })

    stub(reply(409, { detail: 'Planning is already running' }))
    expect(await applyLook('2026-12-16', ID)).toMatchObject({ busy: true })

    stub(reply(404, { detail: 'No plan for that day' }))
    expect(await applyLook('2026-12-16', ID)).toMatchObject({
      missing: true,
      lookGone: false,
    })

    stub(reply(404, { detail: 'No such look' }))
    expect(await applyLook('2026-12-16', ID)).toMatchObject({
      missing: false,
      lookGone: true,
    })
  })
})

describe('pieces', () => {
  it('lookGarments sends slot and id only', () => {
    expect(
      lookGarments([{ slot: 'top', id: 'a', name: 'x', transient: false }]),
    ).toEqual([{ slot: 'top', id: 'a' }])
  })

  it('missingCore names the core slots an outfit lacks', () => {
    expect(missingCore([{ slot: 'top' }])).toEqual(['bottom', 'shoes'])
    expect(
      missingCore([{ slot: 'top' }, { slot: 'bottom' }, { slot: 'shoes' }]),
    ).toEqual([])
  })

  it('statusWord says why a piece is out, in words', () => {
    expect(statusWord(piece('top'))).toBeNull()
    expect(
      statusWord(piece('top', { status: 'packed', available: false })),
    ).toBe('Packed')
    expect(
      statusWord(piece('top', { status: 'listed', available: false })),
    ).toBe('Listed')
    expect(statusWord(piece('top', { status: 'gone', available: false }))).toBe(
      'Gone',
    )
    // Active but no longer in the slot's category.
    expect(
      statusWord(piece('top', { status: 'active', available: false })),
    ).toBe('In another slot now')
  })

  it('unavailable lists the pieces that are out and the reason names each', () => {
    const look = {
      available: false,
      garments: [
        piece('outer', {
          name: 'Charcoal overcoat',
          status: 'packed',
          available: false,
        }),
        piece('top'),
        piece('bottom'),
        piece('shoes'),
        piece('accessory', {
          name: 'Olive cap',
          status: 'gone',
          available: false,
        }),
      ],
    }
    expect(unavailable(look).map((g) => g.slot)).toEqual(['outer', 'accessory'])
    expect(unavailableReason(look)).toBe(
      'Can’t be applied: Charcoal overcoat (packed), Olive cap (gone).',
    )
    expect(
      unavailableReason({
        available: true,
        garments: [piece('top'), piece('bottom'), piece('shoes')],
      }),
    ).toBe('')
  })

  it('a look missing a core slot is unavailable with that reason', () => {
    const look = { available: false, garments: [piece('top')] }
    expect(unavailableReason(look)).toBe(
      'Can’t be applied: it has no bottom and no shoes.',
    )
  })
})

describe('saveBlock', () => {
  const full = [{ slot: 'top' }, { slot: 'bottom' }, { slot: 'shoes' }]

  it('is null when top, bottom and shoes are all there', () => {
    expect(saveBlock(full)).toBeNull()
  })

  it('names what a look still needs', () => {
    expect(saveBlock([{ slot: 'top' }, { slot: 'shoes' }])).toBe(
      'A look needs a bottom.',
    )
    expect(saveBlock([{ slot: 'top' }])).toBe(
      'A look needs a bottom and shoes.',
    )
    expect(saveBlock([])).toBe('A look needs a top, a bottom and shoes.')
  })

  it('refuses a photographed piece that is not in the closet yet', () => {
    expect(saveBlock([...full, { slot: 'outer', transient: true }])).toBe(
      'Save the photographed piece to your closet first.',
    )
  })
})

describe('knownTiles', () => {
  const lead = [
    { slot: 'top', id: 't1', name: 'Test oxford' },
    { slot: 'bottom', id: 'b1', name: 'Test chinos' },
  ]
  const alt = [{ slot: 'shoes', id: 's2', name: 'Test loafers' }]

  it('gives each recorded piece the tile the page already holds for it', () => {
    expect(
      knownTiles(
        [
          { slot: 'top', id: 't1' },
          { slot: 'shoes', id: 's2' },
        ],
        [lead, alt],
      ),
    ).toEqual([lead[0], alt[0]])
  })

  it('names a piece it cannot find, so the sheet still has words', () => {
    expect(knownTiles([{ slot: 'top', id: 'zzz' }], [lead])).toEqual([
      expect.objectContaining({ slot: 'top', id: 'zzz', name: 'A top' }),
    ])
  })
})

describe('words', () => {
  it('occasionWords is the occasion and ", by bike"', () => {
    expect(occasionWords({ occasion: 'office', bike: true })).toBe(
      'Office, by bike',
    )
    expect(occasionWords({ occasion: null, bike: false })).toBe('Any occasion')
  })

  it('lookMeta counts pieces and says when it was last applied', () => {
    expect(lookMeta({ garments: [piece('top')], last_applied_on: null })).toBe(
      '1 piece · not applied yet',
    )
    expect(
      lookMeta({
        garments: [piece('top'), piece('bottom')],
        last_applied_on: '2026-12-08',
      }),
    ).toBe('2 pieces · applied Dec 8')
  })

  it('defaultName reads the day’s occasion and bike', () => {
    expect(defaultName({ occasion: 'office', bike: true })).toBe(
      'Office, by bike',
    )
    expect(defaultName({ occasion: 'weekend', bike: false })).toBe('Weekend')
  })
})

const weekOf = (start, states) => ({
  today: '2026-12-15',
  edit_until: '2026-12-29',
  start,
  days: states.map((state, i) => {
    const d = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000)
    return {
      day: d.toISOString().slice(0, 10),
      occasion: 'office',
      bike: false,
      state,
      plan: state ? { lead: { garments: [] } } : null,
    }
  }),
})

describe('applyDays', () => {
  const today = '2026-12-15'
  const until = '2026-12-29'
  const week = weekOf('2026-12-13', [
    'worn',
    'worn',
    'projected',
    'pinned',
    null,
    'projected',
    'projected',
  ])

  it('lists today to edit_until, drops the past, and disables worn and unplanned days with a reason', () => {
    const days = applyDays([week], today, until)
    expect(days.map((d) => d.day)).toEqual([
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
    ])
    expect(days[0]).toMatchObject({ day: '2026-12-15', today: true })
    expect(days[0].disabled).toBeNull()
    expect(days[1]).toMatchObject({ state: 'pinned', disabled: null })
    expect(days[2]).toMatchObject({
      state: 'none',
      disabled: 'Not planned. Plan it on Week first.',
    })
  })

  it('disables a worn day with its reason', () => {
    const w = weekOf('2026-12-15', ['worn', 'projected'])
    const days = applyDays([w], today, until)
    expect(days[0].disabled).toBe('Already worn. A worn day can’t take a look.')
    expect(days[1].disabled).toBeNull()
  })

  it('stops at edit_until', () => {
    const w = weekOf('2026-12-27', [
      'projected',
      'projected',
      'projected',
      'projected',
      'projected',
      'projected',
      'projected',
    ])
    const days = applyDays([w], today, until)
    expect(days.at(-1).day).toBe('2026-12-29')
  })
})

describe('loadApplyDays', () => {
  it('reads weeks until edit_until is covered', async () => {
    const first = weekOf('2026-12-13', Array(7).fill('projected'))
    const second = weekOf('2026-12-20', Array(7).fill('projected'))
    const third = weekOf('2026-12-27', Array(7).fill('projected'))
    const calls = stub(reply(200, first), reply(200, second), reply(200, third))
    const days = await loadApplyDays()
    expect(calls.map((c) => c.url)).toEqual([
      '/api/closet/week',
      '/api/closet/week?day=2026-12-20',
      '/api/closet/week?day=2026-12-27',
    ])
    expect(days[0].day).toBe('2026-12-15')
    expect(days.at(-1).day).toBe('2026-12-29')
    expect(days).toHaveLength(15)
  })

  it('throws when a week cannot be read', async () => {
    stub(reply(500, {}))
    await expect(loadApplyDays()).rejects.toThrow('HTTP 500')
  })
})
