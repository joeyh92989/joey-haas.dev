import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { WEEK_READ } from '../testing/weekFixture.js'
import {
  answerKindsFor,
  editable,
  isOutageNote,
  planBanner,
  putOverride,
  redoRuns,
  redoTargets,
  runQueue,
  setOverride,
  statusText,
  weekChanges,
} from './closetWeekEdit.js'

const edit = adminCopy.closetWeek.edit
const TODAY = WEEK_READ.today
const day = (iso) => WEEK_READ.days.find((entry) => entry.day === iso)
const QUOTA = "Gemini's daily quota is used up"
const NOW = Date.parse('2026-11-10T20:00:00Z')

const reply = (status, body) => ({
  ok: status < 400,
  status,
  json: async () => body,
})

function stub(handler) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), init })
      return handler(String(url), init, calls.length)
    }),
  )
  return calls
}

afterEach(() => vi.unstubAllGlobals())

describe('setOverride', () => {
  it('sends null for a field equal to the usual value', async () => {
    const calls = stub(() => reply(200, {}))
    // Friday has an override of weekend; usual is office.
    const friday = day('2026-11-13')
    await setOverride(friday.day, friday, 'occasion', 'office')
    expect(calls[0].init.method).toBe('DELETE')
    await setOverride(friday.day, friday, 'bike', true)
    expect(calls[1].init.method).toBe('PUT')
    expect(JSON.parse(calls[1].init.body)).toEqual({
      occasion: 'weekend',
      bike: true,
    })
  })

  it('PUTs the occasion and nulls an unchanged bike', async () => {
    const calls = stub(() => reply(200, {}))
    const thu = day('2026-11-12')
    await setOverride(thu.day, thu, 'occasion', 'date')
    expect(JSON.parse(calls[0].init.body)).toEqual({
      occasion: 'date',
      bike: null,
    })
    await putOverride(thu.day, { occasion: null, bike: null })
    expect(calls[1].init.method).toBe('DELETE')
  })
})

describe('editable and answerKindsFor', () => {
  const week = { ...WEEK_READ, edit_until: '2026-11-24' }
  it('allows today to edit_until, not worn, not past', () => {
    expect(editable(day('2026-11-08'), week)).toBeNull()
    expect(editable(day('2026-11-09'), week)).toBeNull()
    expect(editable(day('2026-11-11'), week)).toMatchObject({ pin: true })
    expect(editable(day('2026-11-13'), week)).toEqual({ plan: true })
    expect(
      editable(day('2026-11-12'), { ...week, edit_until: '2026-11-11' }),
    ).toBeNull()
  })
  it('labels Not this day on every day but today', () => {
    const labels = (entry) =>
      answerKindsFor(entry, TODAY).map((item) => item.label)
    expect(labels(day('2026-11-10'))[0]).toBe('Not today')
    expect(labels(day('2026-11-11'))[0]).toBe('Not this day')
  })
})

describe('weekChanges', () => {
  it('finds a changed slot by id and names the old piece', () => {
    const after = structuredClone(WEEK_READ)
    const lead = after.days[3].plan.lead.garments
    const top = lead.find((tile) => tile.slot === 'top')
    const old = top.name
    top.id = '00000000-0000-4000-8000-0000000000aa'
    top.name = 'blue shirt'
    const { changed, days } = weekChanges(WEEK_READ, after)
    expect(days).toEqual(['2026-11-11'])
    expect(changed['2026-11-11']).toEqual({ top: old })
  })
})

describe('Undo after a swap that cleared the lock', () => {
  it('says the Build-around lock was cleared', () => {
    expect(
      statusText(
        'undo',
        {
          day: '2026-11-11',
          kind: 'swap',
          wasPinned: false,
          lockCleared: true,
        },
        { today: TODAY },
      ),
    ).toBe('Undone. The Build-around lock was cleared.')
  })
})

describe('weekChanges by id', () => {
  it('sees a swap for a piece with the same name as the one it replaced', () => {
    const after = structuredClone(WEEK_READ)
    const top = after.days[3].plan.lead.garments.find((t) => t.slot === 'top')
    top.id = '00000000-0000-4000-8000-0000000000bb'
    const { changed } = weekChanges(WEEK_READ, after)
    expect(changed['2026-11-11']).toEqual({ top: top.name })
  })
})

describe('redoTargets and planBanner', () => {
  const week = { ...WEEK_READ, edit_until: '2026-11-24' }
  it('leaves out past, worn and pinned days', () => {
    const t = redoTargets(week)
    expect(t.start).toBe(TODAY)
    expect(t.days).toEqual(['2026-11-11', '2026-11-12', '2026-11-14'])
    expect(t.pinned).toEqual([TODAY])
    expect(t.ranked).toBe(0)
  })
  it('stops at edit_until', () => {
    expect(redoTargets({ ...week, edit_until: '2026-11-12' }).days).toEqual([
      '2026-11-11',
      '2026-11-12',
    ])
  })
  it('lists the days with no plan and the stale ones from today', () => {
    const b = planBanner(week)
    expect(b.missing).toEqual(['2026-11-13'])
    expect(b.stale).toEqual(['2026-11-11', '2026-11-14'])
  })
})

describe('redoRuns', () => {
  it('splits at a day that is not a target, so no empty day is sent', () => {
    expect(
      redoRuns(['2026-11-10', '2026-11-11', '2026-11-13', '2026-11-14']),
    ).toEqual([
      { start: '2026-11-10', days: 2 },
      { start: '2026-11-13', days: 2 },
    ])
    expect(redoRuns([])).toEqual([])
  })
})

describe('runQueue', () => {
  const entries = WEEK_READ.days
  const week = (patch = {}) => ({
    ...WEEK_READ,
    days: WEEK_READ.days.map((e) => ({ ...e, ...(patch[e.day] ?? {}) })),
  })
  const run = (
    body = { ranked: 1, struck: 0, failed: 0, waiting: 0, moved: [] },
  ) => reply(200, body)

  it('stops at the budget (never above two a press)', async () => {
    const calls = stub((url) =>
      url.includes('queue/run') ? run() : reply(200, week()),
    )
    const out = await runQueue(
      ['2026-11-11', '2026-11-12', '2026-11-14'],
      entries,
      4,
    )
    expect(calls.filter((c) => c.url.includes('queue/run'))).toHaveLength(2)
    expect(out).toMatchObject({
      stoppedBy: 'budget',
      ranked: 2,
      left: ['2026-11-14'],
    })
  })

  it('does not claim a result for a day that was not waiting', async () => {
    stub((url) =>
      url.includes('queue/run')
        ? run({ ranked: 0, struck: 0, failed: 0, waiting: 0, moved: [] })
        : reply(200, week({ '2026-11-11': { queue_state: 'none' } })),
    )
    const out = await runQueue(['2026-11-11'], entries, 4)
    expect(out.notWaiting).toEqual(['2026-11-11'])
    expect(
      statusText(
        'redo',
        { day: '2026-11-11', queue: out },
        { today: TODAY, now: Date.parse('2026-11-10T12:00:00Z') },
      ),
    ).toBe('Wednesday is not waiting for the model, so nothing was asked.')
  })

  it('makes no call with a budget of 0', async () => {
    const calls = stub(() => run())
    const out = await runQueue(['2026-11-11'], entries, 0)
    expect(calls).toHaveLength(0)
    expect(out).toMatchObject({ stoppedBy: 'budget', budget: 0 })
  })

  it('stops on a 409 with the server words', async () => {
    stub((url) =>
      url.includes('queue/run')
        ? reply(409, { detail: 'Planning is already running' })
        : reply(200, week()),
    )
    const out = await runQueue(['2026-11-11'], entries, 4)
    expect(out).toMatchObject({
      stoppedBy: 'busy',
      cause: 'Planning is already running',
      left: ['2026-11-11'],
    })
  })

  it('reads another 4xx as the server refusing, not as an outage', async () => {
    stub((url) =>
      url.includes('queue/run')
        ? reply(422, { detail: 'Day is out of range' })
        : reply(200, week()),
    )
    const out = await runQueue(['2026-11-11'], entries, 4)
    expect(out).toMatchObject({
      stoppedBy: 'refused',
      cause: 'Day is out of range',
      left: ['2026-11-11'],
    })
  })

  it('stops on an outage read from the re-read note, with no strike', async () => {
    stub((url) =>
      url.includes('queue/run')
        ? run({ ranked: 0, struck: 0, failed: 0, waiting: 2, moved: [] })
        : reply(
            200,
            week({
              '2026-11-11': { queue_state: 'waiting', queue_note: QUOTA },
            }),
          ),
    )
    const out = await runQueue(['2026-11-11', '2026-11-12'], entries, 4)
    expect(out).toMatchObject({
      stoppedBy: 'outage',
      cause: QUOTA,
      struck: 0,
      left: ['2026-11-11', '2026-11-12'],
    })
  })

  it('does not stop on a strike', async () => {
    let n = 0
    stub((url) => {
      if (!url.includes('queue/run')) return reply(200, week())
      n += 1
      return run(
        n === 1
          ? { ranked: 0, struck: 1, failed: 0, waiting: 1, moved: [] }
          : {
              ranked: 1,
              struck: 0,
              failed: 0,
              waiting: 0,
              moved: ['2026-11-14'],
            },
      )
    })
    const out = await runQueue(['2026-11-11', '2026-11-12'], entries, 4)
    expect(out).toMatchObject({
      stoppedBy: null,
      struck: 1,
      ranked: 1,
      moved: ['2026-11-14'],
    })
  })

  it('stops when aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    stub(() => run())
    const out = await runQueue(['2026-11-11'], entries, 4, {
      signal: controller.signal,
    })
    expect(out.stoppedBy).toBe('aborted')
  })

  it('reads the quota note the backend writes as an outage', () => {
    expect(isOutageNote(QUOTA)).toBe(true)
    expect(isOutageNote('The model did not answer')).toBe(false)
  })
})

describe('statusText', () => {
  const ctx = { today: TODAY, now: NOW }
  it('says the pin lines', () => {
    expect(statusText('pin', { day: '2026-11-11', pinned: true }, ctx)).toBe(
      'Pinned Wednesday. A redo keeps it.',
    )
    expect(
      statusText(
        'pin',
        { day: '2026-11-11', pinned: false, swapped: true },
        ctx,
      ),
    ).toContain('swap included')
  })
  it('says the override, answer and swap lines with moved days', () => {
    expect(
      statusText(
        'override',
        {
          day: '2026-11-11',
          occasion: 'date',
          bike: false,
          usual: { occasion: 'office', bike: false },
          pieces: 3,
          unpinned: true,
          moved: ['2026-11-14'],
        },
        ctx,
      ),
    ).toBe(
      'Wednesday is now Date. 3 pieces changed. Wednesday was unpinned. Saturday moved too, so it does not repeat Wednesday.',
    )
    expect(
      statusText(
        'answer',
        {
          day: '2026-11-11',
          kind: 'not_today',
          word: 'top',
          oldName: 'x',
        },
        ctx,
      ),
    ).toBe('Swapped the top on Wednesday: you said not this day.')
    expect(
      statusText(
        'swap',
        { day: '2026-11-11', word: 'top', newName: 'a', oldName: 'b' },
        ctx,
      ),
    ).toBe('Swapped and pinned the top on Wednesday: a in for the b.')
    expect(
      statusText(
        'answer',
        { day: '2026-11-11', replanFailed: true, error: 'Nope.' },
        ctx,
      ),
    ).toBe('Saved. Wednesday could not be planned again: Nope.')
  })
  it('names the cause once, then tonight’s run, in Denver time', () => {
    const queue = { stoppedBy: 'outage', cause: QUOTA, budget: 4, left: [] }
    const line = statusText('redo', { day: '2026-11-11', queue }, ctx)
    expect(line).toBe(
      `Not redone: ${QUOTA}. The plan stays on screen, marked waiting. The queue next runs tonight at about 5:17 PM.`,
    )
    const summer = statusText(
      'redo',
      { day: '2026-11-11', queue },
      {
        today: TODAY,
        now: Date.parse('2026-07-10T20:00:00Z'),
      },
    )
    expect(summer).toContain('6:17 PM')
    expect(line.match(/Not redone/g)).toHaveLength(1)
  })
  it('counts the tries on a struck day, from the week read', () => {
    const week = {
      queue_strikes: 3,
      days: [{ day: '2026-11-11', queue_attempts: 1 }],
    }
    const queue = { struck: 1, budget: 4, left: [], week }
    expect(statusText('redo', { day: '2026-11-11', queue }, ctx)).toBe(
      'Wednesday’s answer could not be used (1 of 3 tries). It stays waiting.',
    )
    week.days[0].queue_attempts = 3
    expect(statusText('redo', { day: '2026-11-11', queue }, ctx)).toBe(
      'Wednesday’s answer could not be used (3 of 3 tries). It is marked failed until you redo it.',
    )
    expect(
      statusText(
        'redo',
        { day: '2026-11-11', queue: { struck: 1, budget: 4 } },
        ctx,
      ),
    ).toBe('Wednesday’s answer could not be used. It stays waiting.')
  })
  it('points a waiting today to Try now', () => {
    const queue = { stoppedBy: 'outage', cause: QUOTA, budget: 4, left: [] }
    expect(statusText('redo', { day: TODAY, queue }, ctx)).toContain(
      edit.nextRunToday,
    )
  })
  it('gives an unread week its own line', () => {
    const queue = {
      stoppedBy: 'unread',
      ranked: 1,
      struck: 0,
      left: ['a', 'b'],
    }
    expect(statusText('week', { kind: 'redo', total: 3, queue }, ctx)).toBe(
      'The week could not be read again; 2 days are still waiting.',
    )
    expect(
      statusText(
        'week',
        { kind: 'plan', planned: 1, queue: { ...queue, left: ['a'] } },
        ctx,
      ),
    ).toBe('The week could not be read again; 1 day is still waiting.')
  })
  it('names today on its own when it is among the days left, and tells the later days apart', () => {
    const queue = {
      stoppedBy: 'budget',
      ranked: 0,
      struck: 0,
      left: [TODAY, '2026-11-13'],
      budget: 4,
    }
    const line = statusText(
      'week',
      { kind: 'redo', total: 2, changedDays: 0, pieces: 0, pinned: [], queue },
      ctx,
    )
    expect(line).toContain(
      'Tuesday waits too, but tonight’s run starts from tomorrow. Use Try now on Today.',
    )
    expect(line).toContain(
      'Friday waits for the queue, which next runs tonight at about 5:17 PM.',
    )
    expect(line).not.toContain('Tuesday and Friday')
    const refused = statusText(
      'week',
      {
        kind: 'redo',
        total: 2,
        queue: { ...queue, stoppedBy: 'outage', cause: 'Out of quota.' },
      },
      ctx,
    )
    expect(refused).toContain('Tuesday waits too, but tonight’s run starts')
    expect(refused).toContain('The queue next runs tonight')
  })
  it('says the week lines', () => {
    const queue = {
      stoppedBy: 'budget',
      ranked: 2,
      struck: 0,
      left: ['2026-11-13', '2026-11-14'],
      budget: 4,
    }
    expect(
      statusText(
        'week',
        {
          kind: 'redo',
          total: 4,
          changedDays: 3,
          pieces: 6,
          pinned: [TODAY],
          queue,
        },
        ctx,
      ),
    ).toBe(
      'Redone. 3 of 4 days changed, 6 pieces in all. Tuesday is pinned and was kept. Friday and Saturday wait for the queue, which next runs tonight at about 5:17 PM.',
    )
    expect(
      statusText(
        'week',
        { kind: 'redo', total: 4, queue: { budget: 0, left: [] } },
        ctx,
      ),
    ).toContain('budget is 0')
  })
})
