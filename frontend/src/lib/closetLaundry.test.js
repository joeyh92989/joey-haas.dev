import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAdminQueryClient } from '../lib/adminQueries.js'
import {
  hamperLine,
  hasLaundry,
  laundryRefusal,
  loadHamperIds,
  undoneWords,
  washedWords,
} from './closetLaundry.js'

const reply = (status, body) => ({
  ok: status < 300,
  status,
  json: async () => {
    if (body === undefined) throw new Error('no body')
    return body
  },
})

afterEach(() => vi.unstubAllGlobals())

describe('laundryRefusal', () => {
  it("words a 409 in the route's own words, never the catalogue lock", async () => {
    expect(
      await laundryRefusal(reply(409, { detail: 'Nothing to undo' })),
    ).toBe('Nothing to undo')
  })

  it('has its own words for a 409 with no readable detail', async () => {
    expect(await laundryRefusal(reply(409))).toBe(
      'That changed elsewhere. Reload the page.',
    )
  })

  it('leaves every other status to errorMessage', async () => {
    expect(await laundryRefusal(reply(500))).toBe('The server answered 500')
  })
})

describe('the words', () => {
  it('counts what was washed, and says when nothing was', () => {
    expect(washedWords(['a'])).toBe('Washed 1 piece')
    expect(washedWords(['a', 'b'])).toBe('Washed 2 pieces')
    expect(washedWords([])).toBe('Nothing was in the hamper.')
  })

  it('says what Undo put back and what it left', () => {
    expect(undoneWords({ restored: ['a', 'b'], skipped: 0 })).toBe(
      'Put back 2 pieces',
    )
    expect(undoneWords({ restored: ['a'], skipped: 2 })).toBe(
      'Put back 1 piece. 2 pieces were changed since and left alone',
    )
  })

  it('says a piece derived from its wears is in the hamper (#832)', () => {
    expect(
      hamperLine({
        in_hamper_since: null,
        in_hamper: true,
        last_washed_on: '2026-12-04',
      }),
    ).toBe('In the hamper.')
  })

  it("reads a piece's laundry standing", () => {
    expect(hamperLine({ in_hamper_since: '2026-12-09T15:00:00Z' })).toBe(
      'In the hamper since Dec 9.',
    )
    expect(
      hamperLine({ in_hamper_since: null, last_washed_on: '2026-12-04' }),
    ).toBe('Last washed Dec 4.')
    expect(hamperLine({ in_hamper_since: null, last_washed_on: null })).toBe(
      'Not in the hamper.',
    )
  })

  it('offers laundry to active and packed pieces only', () => {
    expect(hasLaundry({ status: 'active' })).toBe(true)
    expect(hasLaundry({ status: 'packed' })).toBe(true)
    expect(hasLaundry({ status: 'listed' })).toBe(false)
    expect(hasLaundry({ status: 'untagged' })).toBe(false)
  })
})

describe('loadHamperIds', () => {
  const newClient = () => createAdminQueryClient({ retry: false })
  it('collects the ids in the hamper', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        reply(200, {
          garments: [
            {
              id: 'a',
              status: 'active',
              in_hamper_since: '2026-12-09T15:00:00Z',
              in_hamper: true,
            },
            {
              id: 'b',
              status: 'active',
              in_hamper_since: null,
              in_hamper: false,
            },
          ],
        }),
      ),
    )
    expect([...(await loadHamperIds(newClient()))]).toEqual(['a'])
  })

  it('reads through the cache: a second call makes no request', async () => {
    const fetchMock = vi.fn(async () =>
      reply(200, {
        garments: [
          {
            id: 'a',
            status: 'active',
            in_hamper_since: '2026-12-09T15:00:00Z',
            in_hamper: true,
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const client = createAdminQueryClient({ retry: false, staleTime: 60_000 })
    await loadHamperIds(client)
    expect([...(await loadHamperIds(client))]).toEqual(['a'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('is empty on any failure, quietly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(500)),
    )
    expect((await loadHamperIds(newClient())).size).toBe(0)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    expect((await loadHamperIds(newClient())).size).toBe(0)
  })
})
