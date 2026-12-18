// Realistic admin answers for the Queue page (#1070), served from the page so
// the spec needs no backend: a carry-over film, a show, a long title and a
// 60-character unbroken one. The actions change the served queue, so a save,
// a swap and "Not this week" can be followed.

const UNBROKEN = 'Supercalifragilisticexpialidocious_Unbreakable_Name_Of_60Ch'

const ROWS = () => [
  {
    id: 1,
    position: 1,
    kind: 'carry',
    media_type: 'movie',
    tmdb_id: 1001,
    title: 'Michael Clayton',
    year: 2007,
    poster_url: null,
    slots_used: 2,
    minutes: 79,
    season: null,
    episode: null,
    episodes: null,
    reason: 'Carry-over: stopped 40 minutes in; 119 minutes in all',
    status: 'open',
    available: null,
    title_id: null,
    title_public: null,
  },
  {
    id: 2,
    position: 2,
    kind: 'new',
    media_type: 'tv',
    tmdb_id: 1002,
    title: 'Andor',
    year: 2022,
    poster_url: null,
    slots_used: 1,
    minutes: 41,
    season: 1,
    episode: 1,
    episodes: 1,
    reason: 'Next up: S1E1',
    status: 'open',
    available: null,
    title_id: null,
    title_public: null,
  },
]

const SWAPPED = {
  id: 9,
  position: 1,
  kind: 'new',
  media_type: 'movie',
  tmdb_id: 1009,
  title: UNBROKEN,
  year: 1974,
  poster_url: null,
  slots_used: 2,
  minutes: 113,
  season: null,
  episode: null,
  episodes: null,
  reason: 'New pick: thriller, close to films you rated 8 or higher',
  status: 'open',
  available: null,
  title_id: null,
  title_public: null,
}

/**
 * Serves /api/watching/queue/** and the admin shell's own calls.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{empty?: boolean, unavailable?: boolean, swapFits?: boolean}} [options]
 */
export async function serveWatchQueue(page, options = {}) {
  const { empty = false, unavailable = false, swapFits = true } = options
  let rows = empty ? [] : ROWS()
  const calls = []
  const view = () => ({
    built_at: empty ? null : '2026-12-15T06:42:00Z',
    slots_total: 3,
    slots_used: rows.reduce((n, row) => n + row.slots_used, 0),
    entries: rows,
  })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })
    if (path === '/api/auth/me') return json({ email: 'admin@example.com' })
    if (path === '/api/track') return route.abort()
    if (path === '/api/intake/counts') return json({ shelf: 0, closet: 0 })
    if (path === '/api/watching/queue' && method === 'GET') return json(view())
    if (path === '/api/watching/queue/recheck' && method === 'POST') {
      calls.push({ method, path })
      if (unavailable)
        rows = rows.map((row, i) =>
          i === 0 ? { ...row, available: false } : row,
        )
      return json({ ok: true, checked: unavailable ? 1 : 0 })
    }
    const act = path.match(/^\/api\/watching\/queue\/(\d+)\/(\w+)$/)
    if (act && method === 'POST') {
      const id = Number(act[1])
      const body = request.postDataJSON() ?? {}
      calls.push({ method, path, body })
      if (act[2] === 'swap') {
        if (!swapFits)
          return json({ detail: 'No other pick fits two slots.' }, 409)
        rows = rows.map((row) => (row.id === id ? SWAPPED : row))
      } else if (act[2] === 'skip') {
        rows = rows.filter((row) => row.id !== id)
      } else if (act[2] === 'watched' || act[2] === 'stopped') {
        const status = act[2]
        rows = rows.map((row) => (row.id === id ? { ...row, status } : row))
      }
      return json({ ok: true })
    }
    return json({ detail: 'not mocked' }, 404)
  })
  return { calls }
}
