import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_FILTER,
  NEEDS_DETAILS_FILTER,
  HAMPER_FILTER,
  hamperLabel,
  inHamper,
  CHECK_WARMTH_FILTER,
  checkWarmthLabel,
  warmthFlagged,
  warmthToCheck,
  backMonth,
  footnoteLine,
  longDate,
  plannedWords,
  swapTile,
  woreGarments,
  sameOutfit,
  outfitReason,
  chipCounts,
  countsLine,
  filterGarments,
  settleFilter,
  garmentTitle,
  imageUrl,
  isCutout,
  originalImage,
  originalImageUrl,
  previewImageUrl,
  isDarkGarment,
  DARK_LUMA,
  ownerDay,
  MAX_PHOTO_BYTES,
  runPlanQueue,
  loadHistory,
  recordWore,
  deleteWore,
  oversizePhoto,
  photosLine,
  profileBody,
  profileForm,
  washThreshold,
  seasonLabel,
  splitWords,
  statLine,
  tagResult,
  sharedTopLine,
  shortLines,
} from './closet.js'

const garment = (fields) => ({
  id: 'g',
  name: 'Navy oxford',
  status: 'active',
  category: 'top',
  seasons: [],
  wears_12mo: 0,
  tag_source: 'model',
  tag_attempts: 0,
  back_on: null,
  warmth: null,
  formality: null,
  ...fields,
})

describe('seasonLabel', () => {
  it.each([
    [[], null],
    [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'all year'],
    [[5, 6, 7, 8, 9], 'May–Sep'],
    [[10, 11, 12, 1, 2, 3], 'Oct–Mar'],
    [[7], 'Jul'],
    [[1, 2, 6, 7], 'Jan–Feb, Jun–Jul'],
    [[12, 1, 5], 'May, Dec–Jan'],
  ])('labels %j as %s', (seasons, label) => {
    expect(seasonLabel(seasons)).toBe(label)
  })
})

describe('statLine', () => {
  it('reads wears and the season window for an active piece', () => {
    expect(
      statLine(garment({ wears_12mo: 14, seasons: [10, 11, 12, 1] })),
    ).toBe('Worn 14× · Oct–Jan')
    expect(statLine(garment({ wears_12mo: 3, seasons: [] }))).toBe('Worn 3×')
  })

  it('names the return month of a packed piece', () => {
    expect(statLine(garment({ status: 'packed', back_on: '2027-05-01' }))).toBe(
      'Packed · back in May',
    )
    expect(statLine(garment({ status: 'packed' }))).toBe('Packed')
  })

  it('tells the queue from a given-up or hand-made untagged piece', () => {
    expect(statLine(garment({ status: 'untagged', tag_source: null }))).toBe(
      'In the tag queue',
    )
    expect(
      statLine(
        garment({ status: 'untagged', tag_source: null, tag_attempts: 3 }),
      ),
    ).toBe('Tagging gave up · add by hand')
    expect(
      statLine(garment({ status: 'untagged', tag_source: 'manual' })),
    ).toBe('Add details by hand')
  })
})

it('titles an unnamed upload as untagged', () => {
  expect(garmentTitle(garment({ name: null, status: 'untagged' }))).toBe(
    'Untagged · add details',
  )
})

it('reads the month from back_on', () => {
  expect(backMonth('2027-11-01')).toBe('Nov')
  expect(backMonth(null)).toBeNull()
})

describe('filterGarments', () => {
  const closet = [
    garment({ id: 'a', category: 'top', warmth: 2, formality: 4 }),
    garment({ id: 'b', category: 'outer', warmth: 5, formality: 2 }),
    garment({ id: 'c', status: 'packed', category: 'bottom' }),
    garment({ id: 'd', status: 'untagged', category: null }),
  ]
  const ids = (filter) => filterGarments(closet, filter).map((g) => g.id)

  it('keeps active and untagged by default', () => {
    expect(ids(DEFAULT_FILTER)).toEqual(['a', 'b', 'd'])
  })

  it('filters strictly once the owner presses a status chip', () => {
    expect(
      ids(
        settleFilter(
          { ...DEFAULT_FILTER, status: null, untaggedToo: false },
          { ...DEFAULT_FILTER, status: 'active' },
        ),
      ),
    ).toEqual(['a', 'b'])
    expect(
      ids(
        settleFilter(DEFAULT_FILTER, { ...DEFAULT_FILTER, status: 'untagged' }),
      ),
    ).toEqual(['d'])
    expect(
      ids(
        settleFilter(DEFAULT_FILTER, { ...DEFAULT_FILTER, status: 'packed' }),
      ),
    ).toEqual(['c'])
  })

  it('needsDetails keeps active pieces missing warmth or formality', () => {
    const mixed = [
      garment({ id: 'a', warmth: 2, formality: 2 }),
      garment({ id: 'b', warmth: null, formality: 2 }),
      garment({ id: 'c', warmth: 2, formality: null }),
      garment({ id: 'd', status: 'packed', warmth: null }),
    ]
    expect(
      filterGarments(mixed, NEEDS_DETAILS_FILTER).map((g) => g.id),
    ).toEqual(['b', 'c'])
    expect(
      settleFilter(NEEDS_DETAILS_FILTER, {
        ...NEEDS_DETAILS_FILTER,
        status: null,
      }).needsDetails,
    ).toBe(false)
  })

  it('checkWarmth keeps only the flagged ids and settleFilter clears it', () => {
    const flagged = warmthFlagged({
      temperature_flags: [{ garment_id: 'b' }, { garment_id: 'c' }],
    })
    expect(
      filterGarments(closet, CHECK_WARMTH_FILTER, flagged).map((g) => g.id),
    ).toEqual(['b'])
    expect(warmthToCheck(closet, flagged).map((g) => g.id)).toEqual(['b'])
    expect(warmthFlagged({}).size).toBe(0)
    expect(checkWarmthLabel(3)).toBe('Check warmth: 3')
    expect(
      settleFilter(CHECK_WARMTH_FILTER, {
        ...CHECK_WARMTH_FILTER,
        status: null,
      }).checkWarmth,
    ).toBe(false)
  })

  it('ANDs the category and the attribute toggles', () => {
    expect(ids({ ...DEFAULT_FILTER, warm: true })).toEqual(['b'])
    expect(ids({ ...DEFAULT_FILTER, smart: true })).toEqual(['a'])
    expect(ids({ ...DEFAULT_FILTER, category: 'outer', smart: true })).toEqual(
      [],
    )
  })

  it('shows everything once the status chip is cleared', () => {
    expect(ids({ ...DEFAULT_FILTER, status: null })).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
  })

  it('counts each chip over the whole closet', () => {
    const counts = chipCounts(closet)
    expect(counts.status).toMatchObject({ active: 2, packed: 1, untagged: 1 })
    expect(counts.category.outer).toBe(1)
    expect(counts.warm).toBe(1)
    expect(counts.smart).toBe(1)
  })
})

it('words the header counts, leaving out the empty ones', () => {
  expect(countsLine({ total: 143, active: 86, packed: 41, untagged: 16 })).toBe(
    '143 pieces · 86 active · 41 packed · 16 untagged',
  )
  expect(countsLine({ total: 1, active: 1, packed: 0, untagged: 0 })).toBe(
    '1 piece · 1 active',
  )
})

describe('tagResult', () => {
  it('words a run, an empty queue and the route note', () => {
    expect(tagResult({ tagged: 2, calls: 1, note: null, remaining: 3 })).toBe(
      '2 tagged, 3 still queued',
    )
    expect(tagResult({ tagged: 4, calls: 1, note: null, remaining: 0 })).toBe(
      '4 tagged, queue empty',
    )
    expect(tagResult({ tagged: 0, calls: 0, note: null, remaining: 0 })).toBe(
      'nothing was waiting to be tagged',
    )
    expect(
      tagResult({
        tagged: 0,
        calls: 1,
        note: 'Gemini is used up',
        remaining: 5,
      }),
    ).toBe('Gemini is used up')
  })
})

describe('profile form', () => {
  const body = {
    sizes: { top: 'M', shoes: '10' },
    coloring: { hair: 'brown' },
    build_fit: null,
    style_words: ['minimal', 'navy'],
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
    weekly_bike: [true, false, false, true, false, false, false],
    spring_turn: '04-25',
    autumn_turn: '10-01',
    repeat_top_days: 7,
    repeat_outfit_weeks: 3,
    tag_budget: 12,
    plan_budget: 6,
    plan_day: 6,
    occasions: ['office', 'wfh', 'date', 'weekend', 'travel', 'event'],
  }

  it('round-trips through the form unchanged', () => {
    const form = profileForm(body)
    expect(form.sizes).toEqual({
      outer: '',
      mid: '',
      top: 'M',
      bottom: '',
      shoes: '10',
      accessory: '',
    })
    expect(form.style_words).toBe('minimal, navy')
    expect(form.tag_budget).toBe('12')
    expect(form.plan_budget).toBe('6')
    expect(form.plan_day).toBe('6')
    const back = profileBody(form)
    expect(back.style_words).toEqual(['minimal', 'navy'])
    expect(back.dislikes).toEqual([])
    expect(back.build_fit).toBeNull()
    expect(back.repeat_top_days).toBe(7)
    expect(back.tag_budget).toBe(12)
    expect(back.plan_budget).toBe(6)
    expect(back.plan_day).toBe(6)
    expect(back.weekly_bike).toEqual(body.weekly_bike)
  })

  it('reads wears before a wash by category, blank when none (#832)', () => {
    const form = profileForm({ ...body, wears_before_wash: { top: 3 } })
    expect(form.wears_before_wash).toEqual({
      outer: '',
      mid: '',
      top: '3',
      bottom: '',
      shoes: '',
      accessory: '',
    })
    expect(profileForm(body).wears_before_wash.top).toBe('')
    expect(profileBody(form).wears_before_wash).toEqual({ top: 3 })
    expect(
      profileBody({
        ...form,
        wears_before_wash: {
          ...form.wears_before_wash,
          bottom: ' 12 ',
          top: '',
        },
      }).wears_before_wash,
    ).toEqual({ bottom: 12 })
  })

  it('reads a threshold for a category, or null', () => {
    expect(washThreshold({ top: 3 }, 'top')).toBe(3)
    expect(washThreshold({ top: 3 }, 'shoes')).toBeNull()
    expect(washThreshold(null, 'top')).toBeNull()
  })

  it('carries the photo-ranking switch, off when the body has none', () => {
    expect(profileForm(body).rank_images).toBe(false)
    expect(profileForm({ ...body, rank_images: true }).rank_images).toBe(true)
    const on = profileForm({ ...body, rank_images: true })
    expect(profileBody(on, on)).not.toHaveProperty('rank_images')
    expect(profileBody({ ...on, rank_images: false }, on).rank_images).toBe(
      false,
    )
  })

  it('sends a blank number as null, never 0', () => {
    const form = profileForm(body)
    const back = profileBody({
      ...form,
      repeat_top_days: '',
      repeat_outfit_weeks: '  ',
      tag_budget: '0',
      plan_budget: '0',
    })
    expect(back.repeat_top_days).toBeNull()
    expect(back.repeat_outfit_weeks).toBeNull()
    expect(back.tag_budget).toBe(0)
    expect(back.plan_budget).toBe(0)
  })

  it('splits a word line and drops blanks', () => {
    expect(splitWords(' logos, , skinny fits ,')).toEqual([
      'logos',
      'skinny fits',
    ])
  })
})

describe('photosLine', () => {
  it('is null for a text plan and for a plan stored before the key', () => {
    expect(photosLine({ photos: null })).toBeNull()
    expect(photosLine({})).toBeNull()
  })

  it('counts the pieces and those without a photo', () => {
    expect(photosLine({ photos: { sent: 14, without: 2 } })).toBe(
      'Ranked from photos: 14 pieces, 2 without one.',
    )
  })

  it('leaves the tail off when none lacked one, and says piece for one', () => {
    expect(photosLine({ photos: { sent: 11, without: 0 } })).toBe(
      'Ranked from photos: 11 pieces.',
    )
    expect(photosLine({ photos: { sent: 1, without: 0 } })).toBe(
      'Ranked from photos: 1 piece.',
    )
  })
})

describe('oversizePhoto', () => {
  it('names the first photo over the cap, and nothing at the cap', () => {
    const at = { name: 'a.jpg', size: MAX_PHOTO_BYTES }
    const over = { name: 'b.heic', size: MAX_PHOTO_BYTES + 1 }
    expect(oversizePhoto([at])).toBeNull()
    expect(oversizePhoto([at, over])).toBe(
      'b.heic is too large: at most 14 MB a photo.',
    )
  })
})

describe('Today helpers', () => {
  const plan = (planned_at, footnote = {}) => ({
    day: '2026-11-09',
    planned_at,
    footnote,
  })

  it('reads the day in UTC', () => {
    expect(longDate('2026-11-09')).toBe('Monday, Nov 9')
  })

  it('words when the plan was made, in Denver', () => {
    // 23:30 on the 8th in Denver: the nightly job's.
    expect(plannedWords(plan('2026-11-09T06:30:00Z'))).toBe(
      'planned last night',
    )
    expect(plannedWords(plan('2026-11-09T14:05:00Z'))).toBe(
      'planned at 7:05 AM',
    )
    expect(plannedWords(plan('2026-11-09T14:05:00Z'), true)).toBe(
      'planned just now',
    )
    expect(plannedWords(plan(null))).toBeNull()
  })

  it('leaves the skipped count out when none was skipped', () => {
    expect(
      footnoteLine(plan('2026-11-09T06:30:00Z', { active: 40, fit: 22 })),
    ).toBe('40 active · 22 in play · planned last night')
    expect(
      footnoteLine(
        plan('2026-11-09T06:30:00Z', { active: 4, fit: 2, skipped_recent: 1 }),
        true,
      ),
    ).toBe(
      '4 active · 2 in play · 1 skipped as worn this week · planned just now',
    )
  })

  it('swaps one slot and says so once', () => {
    const outfit = {
      reason: 'Calm.',
      garments: [
        { slot: 'top', id: 't1' },
        { slot: 'shoes', id: 's1' },
      ],
    }
    const once = swapTile(outfit, { slot: 'shoes', id: 's2' })
    const twice = swapTile(once, { slot: 'shoes', id: 's3' })
    expect(twice.reason).toBe('Calm. (you swapped the shoes)')
    expect(woreGarments(twice)).toEqual([
      { slot: 'top', id: 't1' },
      { slot: 'shoes', id: 's3' },
    ])
    expect(outfit.garments[1].id).toBe('s1')
  })
})

describe('sameOutfit', () => {
  const outfit = {
    garments: [
      { slot: 'top', id: 't1' },
      { slot: 'bottom', id: 'b1' },
      { slot: 'shoes', id: 's1' },
    ],
  }
  it('matches the same pieces in any order', () => {
    const worn = {
      garments: [
        { slot: 'shoes', id: 's1' },
        { slot: 'top', id: 't1' },
        { slot: 'bottom', id: 'b1' },
      ],
    }
    expect(sameOutfit(worn, outfit)).toBe(true)
  })
  it('refuses a different piece, a missing one, or no garments', () => {
    expect(
      sameOutfit(
        {
          garments: [
            ...outfit.garments.slice(0, 2),
            { slot: 'shoes', id: 's2' },
          ],
        },
        outfit,
      ),
    ).toBe(false)
    expect(sameOutfit({ garments: outfit.garments.slice(0, 2) }, outfit)).toBe(
      false,
    )
    expect(sameOutfit({ id: 9 }, outfit)).toBe(false)
    expect(sameOutfit(null, outfit)).toBe(false)
  })
})

describe('outfitReason', () => {
  it('keeps a model reason as it is', () => {
    expect(outfitReason({ ranked_by: 'model', reason: 'Calm.' })).toBe('Calm.')
  })
  it('keeps a template reason and says how it was picked', () => {
    expect(
      outfitReason({
        ranked_by: 'template',
        reason: 'You locked the navy oxford.',
      }),
    ).toBe('You locked the navy oxford. Picked without the model.')
    expect(
      outfitReason({
        ranked_by: 'template',
        reason: 'You locked the navy oxford. (you swapped the shoes)',
      }),
    ).toBe(
      'You locked the navy oxford. (you swapped the shoes) · picked without the model',
    )
    expect(outfitReason({ ranked_by: 'template', reason: '' })).toBe(
      'picked without the model',
    )
  })
})

describe('ownerDay', () => {
  it('is the Denver day of an instant', () => {
    expect(ownerDay('2026-11-10T03:00:00Z')).toBe('2026-11-09')
  })

  it('is null for an instant that does not parse', () => {
    expect(ownerDay('not a date')).toBeNull()
    expect(ownerDay(undefined)).toBeNull()
  })
})

describe('imageUrl', () => {
  const image = '/api/closet/garments/g/image?v=12'
  it('is null without a photo', () => {
    expect(imageUrl({ image: null })).toBeNull()
    expect(imageUrl({ image: null }, { size: 'thumb' })).toBeNull()
  })
  it('is the full photo by default', () => {
    expect(imageUrl({ image })).toMatch(/\/image\?v=12$/)
  })
  it('asks for the grid rendition with size=thumb, keeping the version', () => {
    expect(imageUrl({ image }, { size: 'thumb' })).toMatch(
      /\/image\?v=12&size=thumb$/,
    )
  })
})

describe('runPlanQueue', () => {
  afterEach(() => vi.unstubAllGlobals())
  const stubFetch = (status) => {
    const fetchMock = vi.fn(async () => ({ ok: status < 300, status }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }
  it('posts to the queue route with the session cookie', async () => {
    const fetchMock = stubFetch(200)
    expect(await runPlanQueue()).toEqual({
      ok: true,
      busy: false,
      status: 200,
      moved: [],
    })
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/api\/closet\/plans\/queue\/run$/)
    expect(options).toMatchObject({ method: 'POST', credentials: 'include' })
  })
  it('sends the plan in view as the target', async () => {
    const fetchMock = stubFetch(200)
    const target = { day: '2026-11-10', occasion: 'office', bike: false }
    await runPlanQueue(target)
    const [, options] = fetchMock.mock.calls[0]
    expect(JSON.parse(options.body)).toEqual(target)
    expect(options.headers).toEqual({ 'Content-Type': 'application/json' })
  })
  it('hands back the days the follow-on check moved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ranked: 1, moved: ['2026-11-12'] }),
      })),
    )
    expect((await runPlanQueue()).moved).toEqual(['2026-11-12'])
  })
  it('reads a 409 as busy', async () => {
    stubFetch(409)
    expect(await runPlanQueue()).toEqual({
      ok: false,
      busy: true,
      status: 409,
      moved: [],
    })
  })
})

describe('shortLines and sharedTopLine for another day', () => {
  const plan = { short: { outer: 1, mid: 0, top: 2, bottom: 1, shoes: 0 } }

  it('says today by default and leaves outer and mid out', () => {
    expect(shortLines(plan)).toEqual([
      'Only 2 tops fit today.',
      'Only 1 bottom fits today.',
      'No pairs of shoes fit today.',
    ])
  })

  it('says the given day, and with layers covers every short slot', () => {
    expect(shortLines(plan, { when: 'on Saturday', layers: true })).toEqual([
      'Only 1 outer piece fits on Saturday.',
      'No mid layers fit on Saturday.',
      'Only 2 tops fit on Saturday.',
      'Only 1 bottom fits on Saturday.',
      'No pairs of shoes fit on Saturday.',
    ])
  })

  it('words the shared top for the day', () => {
    const shared = { shared_top: true, short: { top: 2 } }
    expect(sharedTopLine(shared)).toBe(
      'Only 2 tops fit today, so the outfits share one.',
    )
    expect(sharedTopLine(shared, 'on Saturday')).toBe(
      'Only 2 tops fit on Saturday, so the outfits share one.',
    )
    expect(sharedTopLine({ shared_top: true }, 'on Saturday')).toBe(
      'The outfits share a top on Saturday.',
    )
  })
})

describe('the hamper filter (#831)', () => {
  const wet = '2026-12-09T15:00:00Z'
  const pieces = [
    garment({
      id: 'a',
      status: 'active',
      in_hamper_since: wet,
      in_hamper: true,
    }),
    garment({
      id: 'b',
      status: 'packed',
      in_hamper_since: wet,
      in_hamper: true,
    }),
    garment({
      id: 'c',
      status: 'active',
      in_hamper_since: null,
      in_hamper: false,
    }),
    garment({
      id: 'd',
      status: 'listed',
      in_hamper_since: wet,
      in_hamper: true,
    }),
  ]

  it('counts a piece derived from its wears, with no time in the hamper (#832)', () => {
    const derived = garment({
      id: 'e',
      status: 'active',
      in_hamper_since: null,
      in_hamper: true,
    })
    expect(inHamper(derived)).toBe(true)
    expect(inHamper({ ...derived, status: 'listed' })).toBe(false)
    expect(filterGarments([derived], HAMPER_FILTER)).toHaveLength(1)
  })

  it('counts active and packed pieces only, as the route does', () => {
    expect(pieces.filter(inHamper).map((g) => g.id)).toEqual(['a', 'b'])
  })

  it('keeps exactly those, whatever their status', () => {
    expect(filterGarments(pieces, HAMPER_FILTER).map((g) => g.id)).toEqual([
      'a',
      'b',
    ])
    expect(filterGarments(pieces, DEFAULT_FILTER).map((g) => g.id)).toEqual([
      'a',
      'c',
    ])
  })

  it('is dropped once a status chip is pressed', () => {
    const next = settleFilter(HAMPER_FILTER, {
      ...HAMPER_FILTER,
      status: 'active',
    })
    expect(next.inHamper).toBe(false)
  })

  it('words the chip', () => {
    expect(hamperLabel(3)).toBe('In the hamper: 3')
  })
})

describe('closet history calls', () => {
  afterEach(() => vi.unstubAllGlobals())
  const reply = (status, body) => ({
    ok: status < 300,
    status,
    json: async () => body,
  })

  it('loadHistory asks for a page and returns the envelope', async () => {
    const fetch = vi.fn(async () => reply(200, { days: [], total: 0 }))
    vi.stubGlobal('fetch', fetch)
    const body = await loadHistory({ limit: 30, offset: 60 })
    expect(body.total).toBe(0)
    expect(String(fetch.mock.calls[0][0])).toContain(
      '/api/closet/history?limit=30&offset=60',
    )
  })

  it('loadHistory throws on a failed read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(500, {})),
    )
    await expect(loadHistory({ limit: 30, offset: 0 })).rejects.toThrow()
  })

  it('recordWore posts the day and the pieces, and reports busy', async () => {
    const fetch = vi.fn(async () => reply(409, {}))
    vi.stubGlobal('fetch', fetch)
    const result = await recordWore({
      day: '2026-12-10',
      occasion: 'office',
      bike: false,
      source: 'own',
      garments: [{ slot: 'top', id: 'a' }],
    })
    expect(result).toMatchObject({ ok: false, busy: true, moved: [] })
    const [url, options] = fetch.mock.calls[0]
    expect(String(url)).toContain('/api/closet/wore')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toMatchObject({
      day: '2026-12-10',
      garments: [{ slot: 'top', id: 'a' }],
    })
  })

  it('recordWore passes on what moved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(200, { worn: {}, moved: ['2026-12-11'] })),
    )
    expect(await recordWore({ day: '2026-12-10' })).toMatchObject({
      ok: true,
      moved: ['2026-12-11'],
    })
  })

  it('deleteWore sends DELETE for the day', async () => {
    const fetch = vi.fn(async () => reply(204, null))
    vi.stubGlobal('fetch', fetch)
    expect(await deleteWore('2026-12-10')).toMatchObject({ ok: true })
    const [url, options] = fetch.mock.calls[0]
    expect(String(url)).toContain('/api/closet/wore/2026-12-10')
    expect(options.method).toBe('DELETE')
  })
})

describe('isCutout (#852)', () => {
  it('reads variant=cutout off the image URL', () => {
    expect(
      isCutout({ image: '/api/closet/garments/g1/image?variant=cutout&v=3' }),
    ).toBe(true)
    expect(
      isCutout({ image: '/api/closet/garments/g1/image?v=3&variant=cutout' }),
    ).toBe(true)
  })
  it('is false for a photo, no image, or a lookalike', () => {
    expect(isCutout({ image: '/api/closet/garments/g1/image?v=3' })).toBe(false)
    expect(isCutout({ image: null })).toBe(false)
    expect(isCutout({})).toBe(false)
    expect(isCutout(null)).toBe(false)
    expect(isCutout({ image: '/api/x/image?variant=cutouts&v=1' })).toBe(false)
  })
})

describe('isDarkGarment (#852, #1253)', () => {
  const hex = (primary_hex) => ({ primary_hex })
  it('is dark under the luma threshold', () => {
    expect(DARK_LUMA).toBe(0.25)
    expect(isDarkGarment(hex('#000000'))).toBe(true)
    expect(isDarkGarment(hex('#1c1c1e'))).toBe(true)
    expect(isDarkGarment(hex('#1f2a44'))).toBe(true) // navy
  })
  it('is not dark at or above it', () => {
    expect(isDarkGarment(hex('#808080'))).toBe(false)
    expect(isDarkGarment(hex('#ffffff'))).toBe(false)
    expect(isDarkGarment(hex('#8b5a2b'))).toBe(false) // brown, luma 0.40
  })
  it('takes a short hex, and treats null or junk as not dark', () => {
    expect(isDarkGarment(hex('#000'))).toBe(true)
    expect(isDarkGarment(hex('#fff'))).toBe(false)
    expect(isDarkGarment(hex(null))).toBe(false)
    expect(isDarkGarment({})).toBe(false)
    expect(isDarkGarment(null)).toBe(false)
    expect(isDarkGarment(undefined)).toBe(false)
    expect(isDarkGarment(hex('navy'))).toBe(false)
    expect(isDarkGarment(hex('#12'))).toBe(false)
  })
  it('lets the measured cutout luma win over the colour, both ways', () => {
    expect(isDarkGarment({ primary_hex: '#ffffff', cutout_luma: 0.1 })).toBe(
      true,
    )
    expect(isDarkGarment({ primary_hex: '#000000', cutout_luma: 0.6 })).toBe(
      false,
    )
    expect(isDarkGarment({ primary_hex: '#ffffff', cutout_luma: 0.25 })).toBe(
      false,
    )
    expect(isDarkGarment({ cutout_luma: 0 })).toBe(true)
  })
  it('falls back to the colour when the luma is null, missing or not a number', () => {
    expect(isDarkGarment({ primary_hex: '#000', cutout_luma: null })).toBe(true)
    expect(isDarkGarment({ primary_hex: '#fff', cutout_luma: undefined })).toBe(
      false,
    )
    expect(isDarkGarment({ primary_hex: '#000', cutout_luma: NaN })).toBe(true)
    expect(isDarkGarment({ primary_hex: '#000', cutout_luma: '0.9' })).toBe(
      true,
    )
  })
})

describe('originalImageUrl (#852)', () => {
  it('drops variant=cutout and keeps the rest of the query', () => {
    expect(originalImage('/api/x/image?variant=cutout&v=3')).toBe(
      '/api/x/image?v=3',
    )
    expect(originalImage('/api/x/image?variant=cutout')).toBe('/api/x/image')
    expect(originalImage('/api/x/image?v=3')).toBe('/api/x/image?v=3')
    expect(originalImage(null)).toBe(null)
  })
  it('builds the full URL of the photo, never the cutout', () => {
    const url = originalImageUrl({ image: '/api/x/image?variant=cutout&v=3' })
    expect(url).toContain('/api/x/image?v=3')
    expect(url).not.toContain('variant')
    expect(originalImageUrl({ image: null })).toBe(null)
  })
})

describe('previewImageUrl (#1253)', () => {
  it('asks for variant=preview and keeps v', () => {
    const url = previewImageUrl({ image: '/api/x/image?v=3' })
    expect(url).toContain('/api/x/image?')
    const q = new URLSearchParams(url.split('?')[1])
    expect(q.get('variant')).toBe('preview')
    expect(q.get('v')).toBe('3')
  })
  it('swaps variant=cutout, and is null without a photo', () => {
    const url = previewImageUrl({ image: '/api/x/image?variant=cutout&v=3' })
    expect(url).not.toContain('variant=cutout')
    expect(url).toContain('variant=preview')
    expect(previewImageUrl({ image: null })).toBe(null)
  })
})
