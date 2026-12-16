// Realistic admin answers for the Film log page (#1062), served from the page
// so the spec needs no backend: a long title, a 60-character unbroken title,
// a stopped watch, a note at the limit, a watch a disc run counts. A POST or
// DELETE changes the served log, so a save and an Undo can be followed.

export const OFF_REASON =
  'Needs a TMDB_API_TOKEN on the API; movies are off until it is set.'

const UNBROKEN = 'Supercalifragilisticexpialidocious_Unbreakable_Name_Of_60Ch'
const LONG =
  'The Extended Collector’s Edition Of Dune: Part Two With Every Deleted Scene'

const RESULTS = [
  { tmdb_id: 693134, title: 'Dune: Part Two', year: 2024, poster_url: null },
  { tmdb_id: 438631, title: 'Dune', year: 2021, poster_url: null },
  { tmdb_id: 841, title: 'Dune', year: 1984, poster_url: null },
  { tmdb_id: 1, title: LONG, year: 2024, poster_url: null },
  { tmdb_id: 2, title: UNBROKEN, year: null, poster_url: null },
]

function title(id, name, year, rating) {
  return {
    id,
    tmdb_id: id + 1000,
    title: name,
    year,
    poster_url: null,
    rating,
    seen_before: false,
    is_public: false,
    hidden_by_item: false,
  }
}

const ROWS = () => [
  {
    id: 1,
    watched_on: '2026-12-12',
    where: 'prime',
    minutes_in: null,
    note: 'Tighter than I expected. The ending holds.',
    run_linked: false,
    title: title(1, 'Conclave', 2024, 7),
  },
  {
    id: 2,
    watched_on: '2026-12-10',
    where: 'prime',
    minutes_in: 47,
    note: 'Lost me in the first act.',
    run_linked: false,
    title: title(2, 'Megalopolis', 2024, null),
  },
  {
    id: 3,
    watched_on: '2026-12-06',
    where: 'disc',
    minutes_in: null,
    note: null,
    run_linked: true,
    title: title(3, 'Heat', 1995, 10),
  },
  {
    id: 4,
    watched_on: '2026-11-30',
    where: 'disney_plus',
    minutes_in: null,
    note: 'Good first hour, then it quotes the others. '.repeat(4).trim(),
    run_linked: false,
    title: title(4, UNBROKEN, 2024, 6),
  },
]

/**
 * Serves /api/watch/** and the admin shell's own calls.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{configured?: boolean, searchFails?: boolean, empty?: boolean}} [options]
 */
export async function serveWatchLog(page, options = {}) {
  const { configured = true, searchFails = false, empty = false } = options
  let log = empty ? [] : ROWS()
  let nextId = 100
  const calls = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })
    const path = url.pathname
    if (path === '/api/auth/me') return json({ email: 'admin@example.com' })
    if (path === '/api/track') return route.abort()
    if (path === '/api/intake/counts') return json({ shelf: 0, closet: 0 })
    if (path === '/api/watch/search') {
      if (!configured)
        return json({
          state: 'not_configured',
          reason: OFF_REASON,
          results: [],
        })
      if (searchFails)
        return json({
          state: 'failed',
          reason: 'TMDB did not answer.',
          results: [],
        })
      return json({ state: 'ok', reason: null, results: RESULTS })
    }
    if (path === '/api/watch/log' && method === 'GET')
      return json({ entries: log })
    if (path === '/api/watch/log' && method === 'POST') {
      const body = request.postDataJSON()
      calls.push({ method, body })
      if (body.mode === 'seen_before')
        return json({
          entry: null,
          title: { ...title(9, body.title, body.year, body.rating) },
        })
      const row = {
        id: nextId++,
        watched_on: body.watched_on ?? '2026-12-14',
        where: body.where ?? null,
        minutes_in: body.minutes_in ?? null,
        note: body.note ?? null,
        run_linked: false,
        title: title(nextId, body.title, body.year, body.rating ?? null),
      }
      log = [row, ...log]
      return json({ entry: row, title: row.title, created: true })
    }
    const del = path.match(/^\/api\/watch\/log\/(\d+)$/)
    if (del && method === 'DELETE') {
      calls.push({ method, id: Number(del[1]) })
      log = log.filter((row) => row.id !== Number(del[1]))
      return json({ id: Number(del[1]) })
    }
    return json({ detail: 'not mocked' }, 404)
  })
  return { calls }
}
