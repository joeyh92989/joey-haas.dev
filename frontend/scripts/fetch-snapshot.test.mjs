// @vitest-environment node
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LIVE_PATHS,
  isComicIssuesBody,
  isComicsBody,
  isListsBody,
  isNextBody,
  isPickForMeBody,
  isSiteStatsBody,
  isStatsBody,
  isStatusBody,
  livePath,
} from '../src/lib/snapshotSchema.js'
import { SNAPSHOTS, fetchSnapshot } from './fetch-snapshot.mjs'

const API = 'https://api.example.test'
const ITEMS = [{ id: '1', title: 'Hades' }]
const STATS = {
  total: 1,
  by_status: { finished: 1 },
  rating_histogram: {},
  finishes_by_month: {},
}
const NEXT = {
  tonight: { up_next: null, picks: [] },
  wanted: [],
  buy_now: [],
  preorders: [],
  later: [],
  not_on_cartridge: [],
}

let outDir

beforeEach(async () => {
  outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'snapshot-'))
})

afterEach(async () => {
  await fs.rm(outDir, { recursive: true, force: true })
})

/** A 200 answer. `text` is what the server sent; it defaults to `body` as JSON. */
const ok = (body, text = JSON.stringify(body)) => ({
  ok: true,
  status: 200,
  json: async () => body,
  text: async () => text,
})

/** A fetch answering by path; anything unlisted is a 404. */
function api(routes) {
  return vi.fn(async (url) => {
    const route = routes[new URL(url).pathname]
    if (route instanceof Error) throw route
    return (
      route ?? {
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => '{}',
      }
    )
  })
}

function run(fetchImpl, overrides = {}) {
  let clock = 0
  return fetchSnapshot({
    apiUrl: API,
    outDir,
    fetchImpl,
    sleep: async (ms) => {
      clock += ms
    },
    now: () => clock,
    log: () => {},
    ...overrides,
  })
}

async function written() {
  return (await fs.readdir(outDir)).sort()
}

describe('fetchSnapshot', () => {
  it('does nothing without an API URL, so CI builds stay offline', async () => {
    const fetchImpl = api({})
    expect(await run(fetchImpl, { apiUrl: '' })).toBe('skipped')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await written()).toEqual([])
  })

  it('wakes the API, then writes each body verbatim', async () => {
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])
    expect(
      JSON.parse(await fs.readFile(path.join(outDir, 'items.json'), 'utf8')),
    ).toEqual(ITEMS)
    expect(
      JSON.parse(await fs.readFile(path.join(outDir, 'stats.json'), 'utf8')),
    ).toEqual(STATS)
  })

  it('asks for the snapshots together, not one after another (#973)', async () => {
    let inFlight = 0
    let mostInFlight = 0
    const routes = {
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    }
    const fetchImpl = vi.fn(async (url) => {
      const route = routes[new URL(url).pathname]
      if (!route) return { ok: false, status: 404, text: async () => '{}' }
      if (new URL(url).pathname === '/api/health') return route
      inFlight += 1
      mostInFlight = Math.max(mostInFlight, inFlight)
      // Hold the answer a tick, so a second request can start meanwhile.
      await new Promise((done) => setTimeout(done, 10))
      inFlight -= 1
      return route
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(mostInFlight).toBeGreaterThan(1)
  })

  it('asks for the Games figures: stats for games only', async () => {
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    })
    await run(fetchImpl)
    const asked = fetchImpl.mock.calls.map(([url]) => String(url))
    expect(asked).toContain(`${API}/api/public/stats?type=game`)
  })

  it('records when it fetched, for the admin Dashboard', async () => {
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    })
    const at = Date.parse('2026-10-19T00:20:00Z')
    expect(await run(fetchImpl, { now: () => at })).toBe('written')
    expect(
      JSON.parse(await fs.readFile(path.join(outDir, 'meta.json'), 'utf8')),
    ).toEqual({ fetched_at: '2026-10-19T00:20:00.000Z' })
  })

  it('writes the bytes the API sent, not a re-serialisation of them', async () => {
    const text = '[{"id":"1","community_score":86.0}]'
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(JSON.parse(text), text),
      '/api/public/stats': ok(STATS),
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(await fs.readFile(path.join(outDir, 'items.json'), 'utf8')).toBe(
      text,
    )
  })

  it('keeps polling health while the API sleeps', async () => {
    let calls = 0
    const fetchImpl = vi.fn(async (url) => {
      const { pathname } = new URL(url)
      if (pathname === '/api/health') {
        calls += 1
        return calls < 3 ? { ok: false, status: 503 } : ok({ status: 'ok' })
      }
      return pathname === '/api/public/items' ? ok(ITEMS) : ok(STATS)
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(calls).toBe(3)
  })

  it('gives up after the wake budget and writes nothing', async () => {
    const fetchImpl = api({ '/api/health': new TypeError('connect refused') })
    expect(await run(fetchImpl)).toBe('failed')
    expect(await written()).toEqual([])
  })

  it('removes files an earlier run left when this one fails', async () => {
    await fs.writeFile(path.join(outDir, 'items.json'), '[]')
    await fs.writeFile(path.join(outDir, 'stats.json.tmp'), '{}')
    const fetchImpl = api({ '/api/health': new TypeError('connect refused') })
    expect(await run(fetchImpl)).toBe('failed')
    expect(await written()).toEqual([])
  })

  it('leaves files alone when it is skipped, so an offline build keeps them', async () => {
    await fs.writeFile(path.join(outDir, 'items.json'), '[]')
    expect(await run(api({}), { apiUrl: '' })).toBe('skipped')
    expect(await written()).toEqual(['items.json'])
  })

  it('writes neither file when one body has the wrong shape', async () => {
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok([]),
    })
    expect(await run(fetchImpl)).toBe('failed')
    expect(await written()).toEqual([])
  })

  it('never rejects, whatever the API does', async () => {
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': new TypeError('socket hang up'),
    })
    await expect(run(fetchImpl)).resolves.toBe('failed')
  })

  it('retries a data request once after the API wakes but the database has not', async () => {
    let itemCalls = 0
    const fetchImpl = vi.fn(async (url) => {
      const { pathname } = new URL(url)
      if (pathname === '/api/health') return ok({ status: 'ok' })
      if (pathname === '/api/public/items') {
        itemCalls += 1
        if (itemCalls === 1) throw new TypeError('timed out')
        return ok(ITEMS)
      }
      return ok(STATS)
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(itemCalls).toBe(2)
  })

  it('writes nothing when the output path is a file', async () => {
    const blocker = path.join(outDir, 'blocker')
    await fs.writeFile(blocker, 'not a directory')
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    })
    expect(await run(fetchImpl, { outDir: blocker })).toBe('failed')
    expect(await written()).toEqual(['blocker'])
  })

  it('removes its temp files when a later write fails', async () => {
    // A directory squatting on stats' temp name fails the second write.
    await fs.mkdir(path.join(outDir, 'stats.json.tmp'))
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    })
    expect(await run(fetchImpl)).toBe('failed')
    expect(await written()).toEqual(['stats.json.tmp'])
  })

  it('writes the outputs too, and builds without one that fails', async () => {
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
      '/api/public/next': ok(NEXT),
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(await written()).toEqual([
      'items.json',
      'meta.json',
      'next.json',
      'stats.json',
    ])
  })

  it('clears an earlier output it can no longer fetch, and on failure', async () => {
    await fs.writeFile(path.join(outDir, 'next.json'), '{}')
    await fs.writeFile(path.join(outDir, 'next.json.tmp'), '{}')
    const partial = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    })
    expect(await run(partial)).toBe('written')
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])

    await fs.writeFile(path.join(outDir, 'next.json'), '{}')
    const asleep = api({ '/api/health': new TypeError('connect refused') })
    expect(await run(asleep)).toBe('failed')
    expect(await written()).toEqual([])
  })

  it('declares next as optional, accepting every list the page reads', () => {
    expect(SNAPSHOTS.next.path).toBe('/api/public/next')
    expect(SNAPSHOTS.next.required).toBe(false)
    expect(SNAPSHOTS.next.valid(NEXT)).toBe(true)
    expect(SNAPSHOTS.next.valid([])).toBe(false)
    expect(SNAPSHOTS.next.valid({ tonight: {}, buy_now: [] })).toBe(false)
    expect(SNAPSHOTS.next.valid({ ...NEXT, tonight: { picks: {} } })).toBe(
      false,
    )
    for (const key of [
      'wanted',
      'buy_now',
      'preorders',
      'later',
      'not_on_cartridge',
    ]) {
      expect(SNAPSHOTS.next.valid({ ...NEXT, [key]: null })).toBe(false)
    }
  })

  it('declares lists as optional, holding the body to the index’s shape', () => {
    const row = { slug: 'best', title: 'Best', count: 1, covers: [] }
    expect(SNAPSHOTS.lists.path).toBe('/api/public/lists')
    expect(SNAPSHOTS.lists.required).toBe(false)
    expect(SNAPSHOTS.lists.valid([row])).toBe(true)
    expect(SNAPSHOTS.lists.valid([{ ...row, covers: 'x' }])).toBe(false)
    expect(SNAPSHOTS.lists.valid({})).toBe(false)
  })

  it('declares comics as optional, holding the body to the page’s shape', () => {
    const comics = {
      series: [],
      stats: {},
      this_week: { weeks: [], later: [] },
    }
    expect(SNAPSHOTS.comics.path).toBe('/api/public/comics')
    expect(SNAPSHOTS.comics.required).toBe(false)
    expect(SNAPSHOTS.comics.valid(comics)).toBe(true)
    expect(SNAPSHOTS.comics.valid({ ...comics, this_week: {} })).toBe(false)
    expect(SNAPSHOTS.comics.valid([])).toBe(false)
  })

  it('writes a comics body with its reads verbatim', async () => {
    const text = JSON.stringify({
      series: [],
      stats: {},
      this_week: { weeks: [], later: [] },
      reads: [{ kind: 'issues', numbers: [1, 2], read_on: '2026-11-01' }],
      undated_issues_read: 1,
    })
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
      '/api/public/comics': ok(JSON.parse(text), text),
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(await fs.readFile(path.join(outDir, 'comics.json'), 'utf8')).toBe(
      text,
    )
  })

  it('writes next verbatim when the API serves it', async () => {
    const text = JSON.stringify(NEXT)
    const fetchImpl = api({
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
      '/api/public/next': ok(JSON.parse(text), text),
    })
    expect(await run(fetchImpl)).toBe('written')
    expect(await written()).toEqual([
      'items.json',
      'meta.json',
      'next.json',
      'stats.json',
    ])
    expect(await fs.readFile(path.join(outDir, 'next.json'), 'utf8')).toBe(text)
  })

  it('builds without next when it is missing or has the wrong shape', async () => {
    const base = {
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    }
    // 404: the API has not deployed the endpoint yet.
    expect(await run(api(base))).toBe('written')
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])

    expect(await run(api({ ...base, '/api/public/next': ok([]) }))).toBe(
      'written',
    )
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])
  })

  it('declares site-stats as optional, writes it verbatim, builds without it', async () => {
    const summary = {
      views: 12,
      visitors: 9,
      series: [],
      pages: [],
      referrers: [],
      devices: [],
    }
    const siteStats = { thirty: summary, all: summary }
    expect(SNAPSHOTS['site-stats'].path).toBe('/api/public/site-stats')
    expect(SNAPSHOTS['site-stats'].required).toBe(false)
    expect(SNAPSHOTS['site-stats'].valid(siteStats)).toBe(true)
    expect(SNAPSHOTS['site-stats'].valid({ thirty: summary })).toBe(false)
    expect(
      SNAPSHOTS['site-stats'].valid({
        ...siteStats,
        all: { ...summary, views: '12' },
      }),
    ).toBe(false)
    expect(SNAPSHOTS['site-stats'].valid([])).toBe(false)

    const base = {
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    }
    const text = JSON.stringify(siteStats)
    expect(
      await run(
        api({ ...base, '/api/public/site-stats': ok(JSON.parse(text), text) }),
      ),
    ).toBe('written')
    expect(await written()).toEqual([
      'items.json',
      'meta.json',
      'site-stats.json',
      'stats.json',
    ])
    expect(
      await fs.readFile(path.join(outDir, 'site-stats.json'), 'utf8'),
    ).toBe(text)

    // 404: the API has not deployed the endpoint yet.
    expect(await run(api(base))).toBe('written')
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])
  })

  it('declares pick-for-me as optional, writes it verbatim, builds without it', async () => {
    const table = {
      generated_on: '2026-11-08',
      weights: { affinity: 35 },
      games: {},
      combos: { 'any|': [], 'short|cozy': [] },
    }
    expect(SNAPSHOTS['pick-for-me'].path).toBe('/api/public/pick-for-me')
    expect(SNAPSHOTS['pick-for-me'].required).toBe(false)
    expect(SNAPSHOTS['pick-for-me'].valid(table)).toBe(true)
    expect(SNAPSHOTS['pick-for-me'].valid({ ...table, games: [] })).toBe(false)
    expect(
      SNAPSHOTS['pick-for-me'].valid({ ...table, combos: { 'any|': {} } }),
    ).toBe(false)
    expect(SNAPSHOTS['pick-for-me'].valid([])).toBe(false)

    const base = {
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    }
    const text = JSON.stringify(table)
    expect(
      await run(
        api({ ...base, '/api/public/pick-for-me': ok(JSON.parse(text), text) }),
      ),
    ).toBe('written')
    expect(await written()).toEqual([
      'items.json',
      'meta.json',
      'pick-for-me.json',
      'stats.json',
    ])
    expect(
      await fs.readFile(path.join(outDir, 'pick-for-me.json'), 'utf8'),
    ).toBe(text)

    expect(await run(api(base))).toBe('written')
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])
  })

  it('declares comic-issues as optional, builds without it', async () => {
    const body = [{ item_id: 'a', series_title: 'Saga', issues: [] }]
    expect(SNAPSHOTS['comic-issues'].path).toBe('/api/public/comic-issues')
    expect(SNAPSHOTS['comic-issues'].required).toBe(false)
    expect(SNAPSHOTS['comic-issues'].valid(body)).toBe(true)
    expect(SNAPSHOTS['comic-issues'].valid({})).toBe(false)
    expect(SNAPSHOTS['comic-issues'].valid([{ item_id: 'a' }])).toBe(false)
    // `volumes` may be missing (an older API) but never another type.
    const row = body[0]
    expect(SNAPSHOTS['comic-issues'].valid([{ ...row, volumes: [] }])).toBe(
      true,
    )
    expect(SNAPSHOTS['comic-issues'].valid([{ ...row, volumes: {} }])).toBe(
      false,
    )
    expect(SNAPSHOTS['comic-issues'].valid([{ ...row, volumes: null }])).toBe(
      false,
    )

    const base = {
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    }
    const text = JSON.stringify(body)
    expect(
      await run(
        api({
          ...base,
          '/api/public/comic-issues': ok(JSON.parse(text), text),
        }),
      ),
    ).toBe('written')
    expect(await written()).toEqual([
      'comic-issues.json',
      'items.json',
      'meta.json',
      'stats.json',
    ])
    expect(await run(api(base))).toBe('written')
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])
  })

  it('declares status as optional and writes it when served', async () => {
    const status = {
      refreshed_at: null,
      titles: 0,
      platforms: 0,
      stores_watched: 12,
      listings: 0,
    }
    expect(SNAPSHOTS.status.path).toBe('/api/public/status')
    expect(SNAPSHOTS.status.required).toBe(false)
    expect(SNAPSHOTS.status.valid(status)).toBe(true)
    expect(SNAPSHOTS.status.valid({ ...status, titles: null })).toBe(false)

    const base = {
      '/api/health': ok({ status: 'ok' }),
      '/api/public/items': ok(ITEMS),
      '/api/public/stats': ok(STATS),
    }
    expect(await run(api({ ...base, '/api/public/status': ok(status) }))).toBe(
      'written',
    )
    expect(await written()).toEqual([
      'items.json',
      'meta.json',
      'stats.json',
      'status.json',
    ])
    expect(await run(api(base))).toBe('written')
    expect(await written()).toEqual(['items.json', 'meta.json', 'stats.json'])
  })
})

describe('SNAPSHOTS and snapshotSchema.js', () => {
  it('checks every snapshot it fetches, and no other', () => {
    expect(Object.keys(SNAPSHOTS).sort()).toEqual([
      'comic-issues',
      'comics',
      'items',
      'lists',
      'next',
      'pick-for-me',
      'site-stats',
      'stats',
      'status',
    ])
  })

  it('is the one copy: the build script checks each snapshot with it', () => {
    expect(SNAPSHOTS.items.valid).toBe(Array.isArray)
    expect(SNAPSHOTS.stats.valid).toBe(isStatsBody)
    expect(SNAPSHOTS.next.valid).toBe(isNextBody)
    expect(SNAPSHOTS.status.valid).toBe(isStatusBody)
    expect(SNAPSHOTS.comics.valid).toBe(isComicsBody)
    expect(SNAPSHOTS.lists.valid).toBe(isListsBody)
    expect(SNAPSHOTS['site-stats'].valid).toBe(isSiteStatsBody)
    expect(SNAPSHOTS['pick-for-me'].valid).toBe(isPickForMeBody)
    expect(SNAPSHOTS['comic-issues'].valid).toBe(isComicIssuesBody)
  })

  it('fetches stats for games only, where the live read asks too', () => {
    expect(LIVE_PATHS.stats).toBe('/api/public/stats?type=game')
    expect(SNAPSHOTS.stats.path).toBe(LIVE_PATHS.stats)
    expect(livePath('stats')).toBe('/api/public/stats?type=game')
  })

  it('reads every other snapshot at its own name, as the build fetches it', () => {
    for (const [name, snapshot] of Object.entries(SNAPSHOTS)) {
      expect(livePath(name)).toBe(snapshot.path)
    }
    expect(livePath('constructor')).toBe('/api/public/constructor')
  })
})
