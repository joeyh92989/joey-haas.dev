import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { kitchen } from '../src/content/kitchen.js'
import {
  ADMIN_ROUTES,
  LEGACY_PREFIX,
  assertDailyPool,
  changelogFeed,
  clip,
  itemLabels,
  legacyRoutes,
  headTags,
  withHCard,
  spineFeed,
  noindex,
  publicRoutes,
  routeUrl,
  renderHead,
  robots,
  sitemap,
} from './prerender-lib.mjs'
import { ADMIN_AREAS } from '../src/components/adminAreas.js'
import { profile } from '../src/content/profile.js'
import { issuePath, volumePath } from '../src/lib/spinePaths.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const SHELL = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8')

const ITEM = {
  type: 'game',
  id: '6f1c2c1e-0000-4000-8000-000000000001',
  title: 'Hades II',
  platform: 'Nintendo Switch 2',
  rating: 9,
  cover_url: 'https://images.igdb.com/igdb/image/upload/t_cover_big/x.jpg',
}

const routeAt = (routes, at) => routes.find((route) => route.path === at)

// The committed recipe files, as prerender.mjs reads them.
const RECIPE_DIR = path.join(here, '..', 'src', 'content', 'recipes')
const RECIPES = fs
  .readdirSync(RECIPE_DIR)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) =>
    JSON.parse(fs.readFileSync(path.join(RECIPE_DIR, file), 'utf8')),
  )

describe('item pages by slug (#479)', () => {
  const slugged = { ...ITEM, slug: 'hades-ii' }
  const routes = publicRoutes({ items: [slugged] })

  it('writes the page at its slug and lists that URL in the sitemap', () => {
    const page = routeAt(routes, '/shelf/hades-ii')
    expect(page).toMatchObject({ slash: true, title: 'Hades II · My Shelf' })
    expect(page.canonical).toBeUndefined()
    expect(sitemap(routes)).toContain(
      '<loc>https://joey-haas.dev/shelf/hades-ii/</loc>',
    )
  })

  it('keeps the id form as a head whose canonical is the slug page, off the sitemap', () => {
    const old = routeAt(routes, `/shelf/${ITEM.id}`)
    expect(old.canonical).toBe('https://joey-haas.dev/shelf/hades-ii/')
    expect(headTags(old)).toContain(
      '<link rel="canonical" href="https://joey-haas.dev/shelf/hades-ii/" />',
    )
    expect(sitemap(routes)).not.toContain(ITEM.id)
  })

  it('mirrors only the id form under /spine, pointing at the slug page', () => {
    const mirrored = legacyRoutes(routes).filter((route) =>
      route.path.startsWith('/spine/'),
    )
    expect(mirrored.map((route) => route.path)).toContain(`/spine/${ITEM.id}`)
    expect(mirrored.map((route) => route.path)).not.toContain('/spine/hades-ii')
    expect(
      mirrored.find((route) => route.path === `/spine/${ITEM.id}`).canonical,
    ).toBe('https://joey-haas.dev/shelf/hades-ii/')
  })

  it('falls back to the id when the snapshot has no slug yet', () => {
    const before = publicRoutes({ items: [ITEM] })
    expect(routeAt(before, `/shelf/${ITEM.id}`).canonical).toBeUndefined()
    expect(sitemap(before)).toContain(`/shelf/${ITEM.id}/`)
  })

  it('names the slug in comic issue pages', () => {
    const comic = { ...ITEM, id: 'c1', type: 'comic', slug: 'saga' }
    const withIssues = publicRoutes({
      items: [comic],
      comicIssues: [
        {
          item_id: 'c1',
          item_slug: 'saga',
          series_title: 'Hades II',
          issues: [{ number: 5 }],
          volumes: [],
        },
      ],
    })
    expect(routeAt(withIssues, '/shelf/saga/5')).toBeTruthy()
  })
})

describe('clip', () => {
  it('cuts a long paragraph at a word', () => {
    const long = 'word '.repeat(60)
    const cut = clip(long)
    expect(cut.length).toBeLessThanOrEqual(160)
    expect(cut.endsWith('word…')).toBe(true)
  })
})

describe('publicRoutes', () => {
  const routes = publicRoutes({ items: [ITEM] })

  it('writes a slash-form head for each public list, on the catch-all', () => {
    const withLists = publicRoutes({
      items: [],
      lists: [
        {
          slug: 'best-of-2026',
          title: 'Best of 2026',
          description: 'What I finished this year.',
          count: 2,
          covers: ['https://img.example/a.jpg'],
        },
        {
          slug: 'plain',
          title: 'Plain',
          description: null,
          count: 1,
          covers: [],
        },
        { title: 'No slug' },
      ],
    })
    const best = routeAt(withLists, '/shelf/lists/best-of-2026')
    expect(best.title).toBe('Best of 2026 · My Shelf')
    expect(best.description).toBe('What I finished this year.')
    expect(best.slash).toBe(true)
    expect(best.image.url).toBe('https://img.example/a.jpg')
    expect(routeUrl(best)).toBe(
      'https://joey-haas.dev/shelf/lists/best-of-2026/',
    )
    expect(routeAt(withLists, '/shelf/lists/plain').description).toContain(
      'Plain',
    )
    expect(
      withLists.filter((route) => route.path.startsWith('/shelf/lists/')),
    ).toHaveLength(2)
  })

  it('writes a slash-form head for each recipe, on the catch-all', () => {
    const withRecipes = publicRoutes({
      items: [],
      recipes: [
        { slug: 'chili', title: 'Chili', summary: 'A pot of chili.' },
        { slug: 'plain', title: 'Plain' },
        { title: 'No slug' },
      ],
    })
    const chili = routeAt(withRecipes, '/kitchen/chili')
    expect(chili.title).toBe('Chili · Kitchen · Joey Haas')
    expect(chili.description).toBe('A pot of chili.')
    expect(chili.slash).toBe(true)
    expect(routeUrl(chili)).toBe('https://joey-haas.dev/kitchen/chili/')
    expect(routeAt(withRecipes, '/kitchen/plain').description).toContain(
      'Plain',
    )
    expect(
      withRecipes.filter((route) => route.path.startsWith('/kitchen/')),
    ).toHaveLength(2)
    expect(sitemap(withRecipes)).toContain(
      '<loc>https://joey-haas.dev/kitchen/chili/</loc>',
    )
  })

  it('lists the static pages and the items', () => {
    expect(routes.map((route) => route.path)).toEqual([
      '/',
      '/about',
      '/projects',
      '/shelf',
      '/shelf/games',
      '/shelf/3d',
      '/shelf/next',
      '/shelf/how',
      '/shelf/comics',
      '/shelf/intake',
      '/shelf/closet',
      '/shelf/lists',
      '/shelf/taste',
      '/shelf/watched',
      '/shelf/queue',
      '/now',
      '/colophon',
      '/stats',
      '/daily',
      ...(kitchen.enabled ? ['/kitchen'] : []),
      `/shelf/${ITEM.id}`,
    ])
  })

  it('writes Games its own head, and points /shelf and /spine at it', () => {
    const games = routeAt(routes, '/shelf/games')
    expect(games.title).toBe('Games · My Shelf')
    expect(routeUrl(games)).toBe('https://joey-haas.dev/shelf/games')
    expect(games.feed).toBeDefined()
    const shelf = routeAt(routes, '/shelf')
    expect(shelf.canonical).toBe('https://joey-haas.dev/shelf/games')
    const spineHead = legacyRoutes(routes).find(
      (route) => route.path === '/spine',
    )
    expect(spineHead.canonical).toBe('https://joey-haas.dev/shelf/games')
  })

  it('titles pages the way the app does', () => {
    expect(routeAt(routes, '/about').title).toBe('About · Joey Haas')
    expect(routeAt(routes, '/shelf/next').title).toBe('What’s next · My Shelf')
    expect(routeAt(routes, '/shelf/how').title).toBe('Tour · My Shelf')
    expect(routeAt(routes, '/shelf/comics').title).toBe('Comics · My Shelf')
    expect(routeAt(routes, '/shelf/lists').title).toBe('Lists · My Shelf')
    expect(routeAt(routes, '/shelf/taste').title).toBe('Taste Match · My Shelf')
    expect(routeAt(routes, '/shelf/watched').title).toBe('Watched · My Shelf')
    expect(routeAt(routes, '/shelf/queue').title).toBe('This week · My Shelf')
    expect(routeAt(routes, '/shelf/intake').title).toBe(
      'Try the intake · My Shelf',
    )
    expect(routeAt(routes, '/shelf/closet').title).toBe(
      'Try the closet · My Shelf',
    )
    expect(routeAt(routes, `/shelf/${ITEM.id}`).title).toBe(
      'Hades II · My Shelf',
    )
  })

  it('previews an item with its cover and a plain description', () => {
    const item = routeAt(routes, `/shelf/${ITEM.id}`)
    expect(item.image.url).toBe(ITEM.cover_url)
    expect(item.description).toBe(
      'Hades II on Nintendo Switch 2, in Joey Haas’s game collection on My Shelf. Rated 9/10.',
    )
  })

  it('words a film or a wanted game by what it is', () => {
    const [film, wanted] = publicRoutes({
      items: [
        { id: 'f', title: 'Heat', type: 'movie' },
        { id: 'w', title: 'Pikmin 5', type: 'game', wanted: true },
      ],
    }).slice(-2)
    expect(film.description).toBe(
      'Heat, in Joey Haas’s film collection on My Shelf.',
    )
    expect(wanted.description).toBe(
      'Pikmin 5, on Joey Haas’s want list on My Shelf.',
    )
  })

  it('leaves out items without an id', () => {
    const bare = publicRoutes({ items: [{ title: 'No id' }] })
    // One fewer while Kitchen is hidden (#1262).
    expect(bare).toHaveLength(kitchen.enabled ? 20 : 19)
  })
})

describe('renderHead', () => {
  const post = routeAt(publicRoutes({ items: [] }), '/about')
  const html = renderHead(SHELL, post)

  it('replaces the site-wide title and preview tags with the route’s', () => {
    expect(html.match(/<title>/g)).toHaveLength(1)
    expect(html).toContain('<title>About · Joey Haas</title>')
    expect(html.match(/property="og:title"/g)).toHaveLength(1)
    expect(html).toContain('content="About · Joey Haas"')
    expect(html).toContain(
      '<link rel="canonical" href="https://joey-haas.dev/about" />',
    )
    expect(html).toContain('<meta property="og:type" content="website" />')
    expect(html.match(/name="description"/g)).toHaveLength(1)
  })

  // renderHead replaces the shell's tags, so its defaults are what ships:
  // they must say what index.html says.
  it('gives the home page the shell’s description and image alt', () => {
    const shellContent = (attr) =>
      SHELL.match(new RegExp(`${attr}"\\s+content="([^"]*)"`))[1]
    const home = renderHead(SHELL, routeAt(publicRoutes({ items: [] }), '/'))
    expect(home).toContain(`content="${shellContent('name="description')}"`)
    expect(home).toContain(
      `content="${shellContent('property="og:image:alt')}"`,
    )
  })

  it('keeps the rest of the shell', () => {
    expect(html).toContain('<div id="root"></div>')
    expect(html).toContain("localStorage.getItem('theme')")
  })

  it('escapes what it writes', () => {
    const odd = renderHead(SHELL, {
      ...post,
      title: 'Tom & "Jerry" <3',
    })
    expect(odd).toContain('<title>Tom &amp; &quot;Jerry&quot; &lt;3</title>')
  })

  it('keeps $ replacement sequences literal in the title and description', () => {
    const tricky = "$' $& $` $$"
    const odd = renderHead(SHELL, {
      ...post,
      title: tricky,
      description: tricky,
    })
    // escapeHtml turns the & of $& into &amp;; every $ sequence stays as typed.
    const written = "$' $&amp; $` $$"
    expect(odd).toContain(`<title>${written}</title>`)
    expect(odd).toContain(`content="${written}"`)
    expect(odd.match(/<title>/g)).toHaveLength(1)
    expect(odd.match(/<\/head>/g)).toHaveLength(1)
    expect(odd).not.toContain('<!--route-head-->')
  })

  it('uses a summary card for a portrait cover', () => {
    const item = routeAt(publicRoutes({ items: [ITEM] }), `/shelf/${ITEM.id}`)
    const out = renderHead(SHELL, item)
    expect(out).toContain('<meta name="twitter:card" content="summary" />')
    expect(out).not.toContain('og:image:width')
  })

  it('gives item, year and month pages their slash URL, and nothing else', () => {
    const routes = publicRoutes({
      items: [{ ...ITEM, finished_at: '2026-09-14' }],
    })
    const urls = Object.fromEntries(
      routes.map((route) => [route.path, routeUrl(route)]),
    )
    expect(urls[`/shelf/${ITEM.id}`]).toBe(
      `https://joey-haas.dev/shelf/${ITEM.id}/`,
    )
    expect(urls['/shelf/year/2026']).toBe(
      'https://joey-haas.dev/shelf/year/2026/',
    )
    expect(urls['/shelf/journal/2026-09']).toBe(
      'https://joey-haas.dev/shelf/journal/2026-09/',
    )
    expect(urls['/']).toBe('https://joey-haas.dev/')
    expect(urls['/shelf']).toBe('https://joey-haas.dev/shelf')
    expect(urls['/shelf/next']).toBe('https://joey-haas.dev/shelf/next')
    expect(urls['/about']).toBe('https://joey-haas.dev/about')
    const head = renderHead(SHELL, routeAt(routes, `/shelf/${ITEM.id}`))
    const url = `https://joey-haas.dev/shelf/${ITEM.id}/`
    expect(head).toContain(`<link rel="canonical" href="${url}" />`)
    expect(head).toContain(`<meta property="og:url" content="${url}" />`)
    expect(sitemap(routes)).toContain(`<loc>${url}</loc>`)
  })
})

describe('comic issue and volume pages', () => {
  const SAGA = '6f1c2c1e-0000-4000-8000-0000000000aa'
  const COMIC_ISSUES = [
    {
      item_id: SAGA,
      series_title: 'Saga',
      issues: [
        { number: 58, name: 'Chapter 58', cover_url: 'https://cv.test/58.jpg' },
        { number: 59, name: null, cover_url: null },
      ],
      volumes: [
        {
          slug: 'ed-55-60',
          label: 'Volume Ten',
          kind: 'trade',
          line_number: 10,
          cover_url: 'https://cv.test/v10.jpg',
        },
        {
          slug: 'ed-1-6',
          label: 'Deluxe',
          kind: 'hardcover',
          line_number: null,
          cover_url: 'http://cv.test/x.jpg',
        },
        {
          slug: 'vol-3',
          label: 'Odd Book',
          kind: 'something-new',
          line_number: 3,
          cover_url: null,
        },
      ],
      // The old field: no longer read, so no page comes of it.
      editions: [{ slug: 'ed-9-9', label: 'Old', cover_url: null }],
    },
  ]
  const routes = publicRoutes({
    items: [ITEM],
    comicIssues: COMIC_ISSUES,
  })

  it('emits an issue page with its cover, slash form and no /spine mirror', () => {
    const page = routeAt(routes, `/shelf/${SAGA}/58`)
    expect(page.title).toBe('Saga #58 · My Shelf')
    expect(page.slash).toBe(true)
    expect(page.legacy).toBeUndefined()
    expect(page.image).toEqual({
      url: 'https://cv.test/58.jpg',
      alt: 'Cover of Saga #58',
    })
    expect(page.description).toContain('Saga #58')
    expect(routeUrl(page)).toBe(`https://joey-haas.dev/shelf/${SAGA}/58/`)
    expect(legacyRoutes(routes).map((r) => r.path)).not.toContain(
      `/spine/${SAGA}/58`,
    )
  })

  it('falls back to the site card without an https cover', () => {
    const bare = routeAt(routes, `/shelf/${SAGA}/59`)
    const insecure = routeAt(routes, `/shelf/${SAGA}/ed-1-6`)
    expect(bare.image.url).toMatch(/og-card/)
    expect(insecure.image.url).toBe(bare.image.url)
  })

  it('emits a volume page titled by series and label, from `volumes`', () => {
    const page = routeAt(routes, `/shelf/${SAGA}/ed-55-60`)
    expect(page.title).toBe('Saga, Volume Ten · My Shelf')
    expect(page.slash).toBe(true)
    expect(page.legacy).toBeUndefined()
    expect(page.image.url).toBe('https://cv.test/v10.jpg')
    expect(page.description).toBe(
      'Saga, Volume Ten: a trade paperback, Vol. 10, from Joey Haas’s comic shelf on My Shelf.',
    )
    expect(routes.some((r) => r.path === `/shelf/${SAGA}/ed-9-9`)).toBe(false)
    expect(renderHead(SHELL, page)).toContain(
      `<link rel="canonical" href="https://joey-haas.dev/shelf/${SAGA}/ed-55-60/" />`,
    )
  })

  it('names a book with no number or a new kind without guessing', () => {
    expect(routeAt(routes, `/shelf/${SAGA}/ed-1-6`).description).toBe(
      'Saga, Deluxe: a hardcover, from Joey Haas’s comic shelf on My Shelf.',
    )
    expect(routeAt(routes, `/shelf/${SAGA}/vol-3`).description).toBe(
      'Saga, Odd Book: something-new, Vol. 3, from Joey Haas’s comic shelf on My Shelf.',
    )
    expect(routeAt(routes, `/shelf/${SAGA}/vol-3`).slash).toBe(true)
  })

  it('puts "an" before a vowel-initial format and "a" before the rest (#972)', () => {
    const rows = publicRoutes({
      items: [],
      comicIssues: [
        {
          item_id: 'odd',
          series_title: 'Odd',
          issues: [],
          volumes: ['omnibus', 'ogn', 'compendium', 'trade'].map((kind) => ({
            slug: `vol-${kind}`,
            label: kind,
            kind,
            line_number: null,
            cover_url: null,
          })),
        },
      ],
    })
    const said = (kind) =>
      rows.find((r) => r.path.endsWith(`vol-${kind}`)).description
    expect(said('omnibus')).toContain(': an omnibus, from')
    expect(said('ogn')).toContain(': an original graphic novel, from')
    expect(said('compendium')).toContain(': a compendium, from')
    expect(said('trade')).toContain(': a trade paperback, from')
  })

  it('has the URLs the SPA links to, for an id that needs encoding', () => {
    const id = 'a b/ü'
    const rows = publicRoutes({
      items: [],
      comicIssues: [
        {
          item_id: id,
          series_title: 'Odd',
          issues: [{ number: 7, name: null, cover_url: null }],
          volumes: [
            { slug: 'vol-1', label: 'One', kind: 'trade', line_number: 1 },
          ],
        },
      ],
    })
    const [issue, edition] = rows.filter((r) => r.path.startsWith('/shelf/a'))
    expect(routeUrl(issue)).toBe(`https://joey-haas.dev${issuePath(id, 7)}`)
    expect(routeUrl(edition)).toBe(
      `https://joey-haas.dev${volumePath(id, 'vol-1')}`,
    )
  })

  it('lists them in the sitemap like item pages', () => {
    expect(sitemap(routes)).toContain(
      `<loc>https://joey-haas.dev/shelf/${SAGA}/58/</loc>`,
    )
  })

  it('adds nothing without a comic-issues snapshot', () => {
    const none = publicRoutes({ items: [ITEM] })
    expect(none.map((r) => r.path)).toEqual(
      publicRoutes({ items: [ITEM], comicIssues: [] }).map((r) => r.path),
    )
    expect(none.some((r) => r.path.startsWith(`/shelf/${SAGA}`))).toBe(false)
    expect(() => publicRoutes({ items: [], comicIssues: null })).not.toThrow()
  })

  it('skips malformed rows without crashing', () => {
    const bad = publicRoutes({
      items: [],
      comicIssues: [
        null,
        { item_id: SAGA },
        { series_title: 'No id', issues: [{ number: 1 }] },
        { item_id: SAGA, series_title: 'Saga', issues: [{ number: 'x' }, {}] },
      ],
    })
    expect(bad.some((r) => r.path.startsWith(`/shelf/${SAGA}`))).toBe(false)
  })
})

describe('publicRoutes: a comic title page by kind (#330)', () => {
  const COMIC = '6f1c2c1e-0000-4000-8000-0000000000c1'
  const item = { type: 'comic', id: COMIC, title: 'Lantern Tales' }
  const book = (n) => ({
    slug: `vol-${n}`,
    label: `Book ${n}`,
    kind: 'trade',
    line_number: n,
    cover_url: null,
  })
  const issue = (number) => ({ number, name: null, cover_url: null })
  const page = (row) =>
    routeAt(
      publicRoutes({
        items: [item],
        comicIssues: [
          { item_id: COMIC, series_title: 'Lantern Tales', ...row },
        ],
      }),
      `/shelf/${COMIC}`,
    )

  it('keeps a run as it was, with or without a kind', () => {
    const run = { issues: [issue(1)], volumes: [] }
    const old = 'Lantern Tales, in Joey Haas’s comic collection on My Shelf.'
    expect(page({ kind: 'run', ...run }).description).toBe(old)
    expect(page(run).description).toBe(old)
    expect(page(run).title).toBe('Lantern Tales · My Shelf')
  })

  it('says a line of books and counts them', () => {
    expect(
      page({
        kind: 'book_line',
        issues: [],
        volumes: [book(1), book(2), book(4)],
      }).description,
    ).toBe(
      'Lantern Tales: a line of 3 books, in Joey Haas’s comic collection on My Shelf.',
    )
  })

  it('says a single book', () => {
    expect(
      page({ kind: 'single_book', issues: [], volumes: [book(1)] }).description,
    ).toBe(
      'Lantern Tales: a single book, in Joey Haas’s comic collection on My Shelf.',
    )
  })

  it('says books and issues, singular and plural', () => {
    expect(
      page({
        kind: 'both',
        issues: [issue(1), issue(2)],
        volumes: [book(1), book(3)],
      }).description,
    ).toBe(
      'Lantern Tales: 2 books and 2 issues, in Joey Haas’s comic collection on My Shelf.',
    )
    expect(
      page({ kind: 'both', issues: [issue(1)], volumes: [book(1)] })
        .description,
    ).toBe(
      'Lantern Tales: 1 book and 1 issue, in Joey Haas’s comic collection on My Shelf.',
    )
  })

  it('leaves a kind the build does not know alone', () => {
    expect(
      page({ kind: 'mystery', issues: [], volumes: [book(1)] }).description,
    ).toBe('Lantern Tales, in Joey Haas’s comic collection on My Shelf.')
  })
})

describe('legacyRoutes', () => {
  const routes = publicRoutes({
    items: [{ ...ITEM, finished_at: '2026-09-01' }],
  })
  const legacy = legacyRoutes(routes)

  it('writes the shelf, What’s next, the tour and items at /spine', () => {
    expect(legacy.map((route) => route.path)).toEqual([
      LEGACY_PREFIX,
      `${LEGACY_PREFIX}/next`,
      `${LEGACY_PREFIX}/how`,
      `${LEGACY_PREFIX}/${ITEM.id}`,
    ])
  })

  it('points the canonical URL and og:url at /shelf', () => {
    const route = legacy.find((entry) => entry.path.endsWith(ITEM.id))
    const head = renderHead(SHELL, route)
    const url = `https://joey-haas.dev/shelf/${ITEM.id}/`
    expect(head).toContain(`<link rel="canonical" href="${url}" />`)
    expect(head).toContain(`<meta property="og:url" content="${url}" />`)
    expect(head).toContain('<title>Hades II · My Shelf</title>')
    expect(head).not.toContain('/spine/')
  })

  it('stays out of the sitemap', () => {
    expect(sitemap(routes)).not.toContain('/spine')
  })
})

describe('ADMIN_ROUTES', () => {
  it('is every admin page in the rail, plus the pages it reaches only by a link', () => {
    const rail = ADMIN_AREAS.flatMap((area) =>
      area.pages.map((page) => page.to),
    )
    expect(new Set(ADMIN_ROUTES).size).toBe(ADMIN_ROUTES.length)
    expect(ADMIN_ROUTES).toEqual(expect.arrayContaining(rail))
    expect(ADMIN_ROUTES.filter((route) => !rail.includes(route))).toEqual([
      '/admin/closet/insights',
      '/admin/closet/trips/new',
    ])
  })

  // A new admin page in App.jsx without a row here would be indexable.
  it('lists every fixed admin path in App.jsx', () => {
    const app = fs.readFileSync(path.join(here, '..', 'src', 'App.jsx'), 'utf8')
    // The admin pages are nested under AdminLayout's route: its index is
    // /admin, and each fixed child path joins onto it. The block ends at the
    // </Route> indented as its opening tag, so a nested group cannot end it.
    const admin = app.match(/^( *)<Route path="admin"[\s\S]*?^\1<\/Route>/m)
    expect(admin, 'the admin route block in App.jsx').not.toBeNull()
    // Its children, without the opening tag's own path="admin".
    const block = admin[0].slice(admin[0].indexOf('\n'))
    const children = [
      ...block.matchAll(
        /<Route path="([^":*]+)"(?! element=\{<AdminListRedirect)/g,
      ),
    ].map(([, route]) => `/admin/${route}`)
    const paths = block.includes('<Route index')
      ? ['/admin', ...children]
      : children
    expect([...ADMIN_ROUTES].sort()).toEqual(paths.sort())
  })
})

describe('SITE_URL', () => {
  it('is the profile’s site URL, without its trailing slash', () => {
    expect(profile.siteUrl).toBe('https://joey-haas.dev/')
    expect(routeUrl({ path: '/about' })).toBe('https://joey-haas.dev/about')
    expect(routeUrl({ path: '/shelf/x', slash: true })).toBe(
      'https://joey-haas.dev/shelf/x/',
    )
  })
})

describe('noindex, sitemap and robots', () => {
  it('keeps the admin out of search', () => {
    expect(noindex(SHELL)).toContain('<meta name="robots" content="noindex" />')
    expect(robots()).toContain('Disallow: /admin')
    expect(robots()).toContain('Sitemap: https://joey-haas.dev/sitemap.xml')
  })

  it('lists every route', () => {
    const xml = sitemap(publicRoutes({ items: [ITEM] }))
    expect(xml.match(/<url>/g)).toHaveLength(kitchen.enabled ? 20 : 19)
    expect(xml.includes('/kitchen')).toBe(kitchen.enabled)
    expect(xml).toContain('<loc>https://joey-haas.dev/about</loc>')
  })
})

describe('spineFeed', () => {
  it('lists finishes newest first, and nothing unfinished', () => {
    const xml = spineFeed([
      { ...ITEM, id: 'a', title: 'Older', finished_at: '2026-03-01' },
      { ...ITEM, id: 'b', title: 'Newer', finished_at: '2026-09-30' },
      { ...ITEM, id: 'c', title: 'Backlog', finished_at: null },
      {
        ...ITEM,
        id: 'd',
        title: 'A film',
        type: 'movie',
        finished_at: '2026-09-01',
      },
    ])
    const titles = [...xml.matchAll(/<title>([^<]*)<\/title>/g)].map(
      ([, title]) => title,
    )
    expect(titles).toEqual([
      'My Shelf: finished games',
      'Finished Newer',
      'Finished Older',
    ])
    expect(xml).toContain(
      '<description>Newer (Nintendo Switch 2, rated 9/10).</description>',
    )
    expect(xml).toContain('<link>https://joey-haas.dev/shelf/b/</link>')
  })

  it('keeps each GUID on the pre-rename item URL', () => {
    // What a /spine build wrote, so no reader sees an entry again as new.
    const xml = spineFeed([
      { ...ITEM, id: 'a b', title: 'Spaced', finished_at: '2026-03-01' },
    ])
    expect(xml).toContain(
      '<guid isPermaLink="false">https://joey-haas.dev/spine/a%20b/#finished-2026-03-01</guid>',
    )
    expect(xml).toContain(
      '<atom:link href="https://joey-haas.dev/shelf/feed.xml" rel="self"',
    )
  })

  it('writes one entry per finish, a replay as a new one', () => {
    const xml = spineFeed([
      {
        ...ITEM,
        id: 'r',
        title: 'Dredge',
        finished_at: '2026-10-19',
        finishes: ['2024-03-01', '2026-10-19'],
        times_completed: 2,
      },
    ])
    const titles = [...xml.matchAll(/<title>([^<]*)<\/title>/g)].map(
      ([, title]) => title,
    )
    expect(titles.slice(1)).toEqual([
      'Finished Dredge again',
      'Finished Dredge',
    ])
    // The first finish keeps the GUID it was published under.
    expect(xml).toContain(
      '<guid isPermaLink="false">https://joey-haas.dev/spine/r/#finished-2024-03-01</guid>',
    )
    expect(xml).toContain(
      '<guid isPermaLink="false">https://joey-haas.dev/spine/r/#finished-2026-10-19</guid>',
    )
  })

  it('is announced in the head of /shelf and /now', () => {
    const routes = publicRoutes({ items: [] })
    const head = renderHead(SHELL, routeAt(routes, '/now'))
    expect(head).toContain('href="/shelf/feed.xml"')
  })
})

describe('year in review routes', () => {
  it('adds a page per year with a finish', () => {
    const routes = publicRoutes({
      items: [
        { ...ITEM, id: 'a', finished_at: '2026-03-01' },
        { ...ITEM, id: 'b', finished_at: '2026-09-30' },
        { ...ITEM, id: 'c', finished_at: '2025-12-01' },
        { ...ITEM, id: 'd', finished_at: '2024-01-01', wanted: true },
      ],
    })
    const years = routes.filter((route) => route.path.includes('/year/'))
    expect(years.map((route) => route.path)).toEqual([
      '/shelf/year/2026',
      '/shelf/year/2025',
    ])
    expect(years[0].title).toBe('2026 in review · My Shelf')
    expect(years[0].description.startsWith('2 games finished in 2026')).toBe(
      true,
    )
  })
})

describe('year in review routes with comics', () => {
  const read = (read_on, over) => ({
    kind: 'issues',
    item_id: 'c1',
    title: 'Lantern Ward',
    numbers: [1],
    read_on,
    ...over,
  })
  const book = (read_on) => read(read_on, { kind: 'book', numbers: [] })
  const yearRoutes = (input) =>
    publicRoutes(input).filter((route) => route.path.includes('/year/'))
  const finished = (id, finished_at) => ({ ...ITEM, id, finished_at })

  it('adds a page per year with a finish or a read', () => {
    const years = yearRoutes({
      items: [finished('a', '2025-03-01')],
      comics: { reads: [read('2026-02-01'), read('2024-02-01')] },
    })
    expect(years.map((route) => route.path)).toEqual([
      '/shelf/year/2026',
      '/shelf/year/2025',
      '/shelf/year/2024',
    ])
  })

  it('names only what the year has', () => {
    const [both, comics, books, games] = yearRoutes({
      items: [
        finished('a', '2026-03-01'),
        finished('b', '2026-04-01'),
        finished('c', '2023-04-01'),
      ],
      comics: {
        reads: [
          read('2026-02-01', { numbers: [1, 2] }),
          read('2025-02-01'),
          book('2025-03-01'),
          book('2024-03-01'),
          book('2024-04-01'),
        ],
      },
    }).map((route) => route.description)
    expect(both).toBe(
      '2 games finished and 2 comic issues read in 2026: the highlights, the months and every finish and read, from Joey Haas’s My Shelf.',
    )
    expect(comics).toBe(
      '1 comic issue and 1 book read in 2025: the months and every read, from Joey Haas’s My Shelf.',
    )
    expect(books).toBe(
      '2 books read in 2024: the months and every read, from Joey Haas’s My Shelf.',
    )
    expect(games).toBe(
      '1 game finished in 2023: the highlights, the months, the genres and every finish, from Joey Haas’s My Shelf.',
    )
  })

  it('lists issues and books beside games', () => {
    const [year] = yearRoutes({
      items: [finished('a', '2026-03-01')],
      comics: { reads: [read('2026-02-01'), book('2026-05-01')] },
    })
    expect(year.description).toMatch(
      /^1 game finished, 1 comic issue and 1 book read in 2026:/,
    )
  })

  it('dates a year by its latest finish or read', () => {
    const lastmod = (finishedAt, readOn) =>
      yearRoutes({
        items: [finished('a', finishedAt)],
        comics: { reads: [read(readOn)] },
      })[0].lastmod
    expect(lastmod('2026-03-01', '2026-05-02')).toBe('2026-05-02')
    expect(lastmod('2026-06-01', '2026-05-02')).toBe('2026-06-01')
  })

  it('adds no page for a year with no finish, issue or book', () => {
    const years = yearRoutes({
      items: [],
      comics: { reads: [read('2026-02-01', { numbers: [] })] },
    })
    expect(years).toEqual([])
  })

  it('keeps the games years without a comics snapshot', () => {
    for (const comics of [undefined, null, {}]) {
      const years = yearRoutes({
        items: [finished('a', '2026-03-01')],
        comics,
      })
      expect(years.map((route) => route.path)).toEqual(['/shelf/year/2026'])
    }
  })
})

describe('journal month routes', () => {
  it('adds a page per month with a finish', () => {
    const routes = publicRoutes({
      items: [
        { ...ITEM, id: 'a', finished_at: '2026-09-01' },
        { ...ITEM, id: 'b', finished_at: '2026-09-30' },
        { ...ITEM, id: 'c', finished_at: '2025-12-01' },
        { ...ITEM, id: 'd', finished_at: '2024-01-01', wanted: true },
      ],
    })
    const months = routes.filter((route) => route.path.includes('/journal/'))
    expect(months.map((route) => route.path)).toEqual([
      '/shelf/journal/2026-09',
      '/shelf/journal/2025-12',
    ])
    expect(months[0].title).toBe('September 2026 · My Shelf')
    expect(
      months[0].description.startsWith('2 games finished in September 2026'),
    ).toBe(true)
    expect(months[1].description.startsWith('1 game finished')).toBe(true)
  })

  it('lists the month pages in the sitemap', () => {
    const routes = publicRoutes({
      items: [{ ...ITEM, id: 'a', finished_at: '2026-09-01' }],
    })
    expect(sitemap(routes)).toContain(
      '<loc>https://joey-haas.dev/shelf/journal/2026-09/</loc>',
    )
  })
})

describe('render.yaml rewrites', () => {
  // Render serves dist/x/index.html at /x/ but not at /x, so each prerendered
  // page needs its own rewrite ahead of the SPA catch-all. A rewrite to a
  // file the build did not write serves an empty 200, so every rule must
  // name a page this build writes: no placeholders. Item, year and month
  // pages stay on the catch-all.
  const yaml = fs.readFileSync(
    path.join(here, '..', '..', 'render.yaml'),
    'utf8',
  )
  const rules = [
    ...yaml.matchAll(/- type: rewrite\s+source: (\S+)\s+destination: (\S+)/g),
  ].map(([, source, destination]) => ({ source, destination }))
  const built = publicRoutes({
    items: [],
    recipes: RECIPES,
    comicIssues: [
      {
        item_id: 'abc',
        series_title: 'Saga',
        issues: [{ number: 1, name: null, cover_url: null }],
        volumes: [
          {
            slug: 'ed-1-2',
            label: 'Volume One',
            kind: 'trade',
            line_number: 1,
          },
        ],
      },
    ],
  })
  // Not prerendered pages: both serve the one admin head file (#1163).
  const ADMIN_REWRITES = ['/admin', '/admin/*']
  // Slash pages (item, year, month, issue, volume, recipe) stay on the catch-all.
  const pages = [...built, ...legacyRoutes(built)]
    .filter((route) => !route.slash)
    .map((route) => route.path)
    .filter((route) => route !== '/')

  it('rewrites exactly the pages this build writes, each to its own file', () => {
    const rewrites = rules
      .slice(0, -1)
      .filter((rule) => !ADMIN_REWRITES.includes(rule.source))
    expect(rewrites.map((rule) => rule.source).sort()).toEqual(
      [...pages].sort(),
    )
    for (const rule of rewrites) {
      expect(rule.destination).toBe(`${rule.source}/index.html`)
    }
  })

  it('rewrites /admin and /admin/* to the noindex admin head, ahead of the catch-all (#1163)', () => {
    // The build writes dist/admin/index.html (a noindex copy of the shell).
    expect(ADMIN_ROUTES).toContain('/admin')
    const catchAll = rules.findIndex((rule) => rule.source === '/*')
    for (const source of ADMIN_REWRITES) {
      expect(rules).toContainEqual({
        source,
        destination: '/admin/index.html',
      })
      expect(rules.findIndex((rule) => rule.source === source)).toBeLessThan(
        catchAll,
      )
    }
  })

  it('rewrites the intake demo ahead of the catch-all (AC 18)', () => {
    expect(rules).toContainEqual({
      source: '/shelf/intake',
      destination: '/shelf/intake/index.html',
    })
    expect(rules.findIndex((rule) => rule.source === '/shelf/intake')).toBe(
      rules.findIndex((rule) => rule.source === '/shelf/comics') + 1,
    )
  })

  it('rewrites the closet sandbox ahead of the catch-all (#1299)', () => {
    expect(rules).toContainEqual({
      source: '/shelf/closet',
      destination: '/shelf/closet/index.html',
    })
    expect(rules.findIndex((rule) => rule.source === '/shelf/closet')).toBe(
      rules.findIndex((rule) => rule.source === '/shelf/intake') + 1,
    )
  })

  it('keeps the SPA catch-all last', () => {
    expect(rules.at(-1)).toEqual({ source: '/*', destination: '/index.html' })
  })
})

describe('assertDailyPool', () => {
  const game = (id) => ({
    id,
    type: 'game',
    title: `Game ${id}`,
    platform: 'Nintendo Switch',
    year: 2020,
    genres: ['Platform'],
    time_to_beat_hours: 10,
  })
  const games = (count) => Array.from({ length: count }, (_, i) => game(i + 1))

  it('passes at the floor and reports the pool size', () => {
    expect(assertDailyPool(games(30))).toBe(30)
  })

  it('stops the build one game under the floor', () => {
    expect(() => assertDailyPool(games(29))).toThrow(/29 eligible games/)
  })

  it('counts only eligible games', () => {
    const items = [...games(29), { ...game(99), time_to_beat_hours: null }]
    expect(() => assertDailyPool(items)).toThrow(/29 eligible/)
  })
})

describe('an empty page (#183)', () => {
  const hidden = publicRoutes({ items: [], hidden: ['/stats'] })

  it('gets noindex in its head and nowhere else', () => {
    const shell = '<html><head><title>x</title></head><body></body></html>'
    const html = (route) => renderHead(shell, route)
    expect(html(routeAt(hidden, '/stats'))).toContain(
      '<meta name="robots" content="noindex" />',
    )
    expect(html(routeAt(hidden, '/about'))).not.toContain('noindex')
  })

  it('stays out of the sitemap, still prerendered', () => {
    expect(hidden.map((r) => r.path)).toContain('/stats')
    expect(sitemap(hidden)).not.toContain('/stats')
    expect(sitemap(hidden)).toContain('/about')
  })

  it('hides Comics the same way, in head and sitemap', () => {
    const both = publicRoutes({
      items: [],
      hidden: ['/stats', '/shelf/comics'],
    })
    const shell = '<html><head><title>x</title></head><body></body></html>'
    expect(renderHead(shell, routeAt(both, '/shelf/comics'))).toContain(
      '<meta name="robots" content="noindex" />',
    )
    expect(sitemap(both)).not.toContain('/shelf/comics')
    expect(sitemap(both)).not.toContain('/shelf</loc>')
  })

  it('changes nothing when no path is hidden', () => {
    const plain = publicRoutes({ items: [] })
    expect(plain.some((r) => r.noindex)).toBe(false)
    expect(sitemap(plain)).toContain('/stats')
  })
})

describe('the audit fixes (#266 #267 #268 #269 #290)', () => {
  const urlsIn = (xml) =>
    [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])
  const titleOf = (route) => renderHead(SHELL, route).match(/<title>([^<]*)/)[1]

  it('gives Home a canonical, og:url, structured data and twitter text', () => {
    const routes = publicRoutes({ items: [] })
    const head = renderHead(SHELL, routeAt(routes, '/'))
    expect(head).toContain(
      '<link rel="canonical" href="https://joey-haas.dev/" />',
    )
    expect(head).toContain(
      '<meta property="og:url" content="https://joey-haas.dev/" />',
    )
    expect(head).toContain('<meta name="twitter:title"')
    expect(head).toContain('<meta name="twitter:description"')
    const ld = JSON.parse(head.match(/ld\+json">([^<]*)</)[1])
    const types = ld['@graph'].map((node) => node['@type'])
    expect(types).toEqual(['Person', 'WebSite'])
    expect(ld['@graph'][0].sameAs).toEqual([
      'https://github.com/joeyh92989',
      'https://www.linkedin.com/in/haasjoseph/',
    ])
  })

  it('lists only canonical URLs in the sitemap', () => {
    const routes = publicRoutes({ items: [ITEM] })
    const listed = routes.filter((route) => !route.noindex && !route.canonical)
    expect(urlsIn(sitemap(routes))).toEqual(listed.map(routeUrl))
    expect(urlsIn(sitemap(routes))).not.toContain('https://joey-haas.dev/shelf')
  })

  it('dates items, years and months from the snapshot', () => {
    const items = [
      {
        ...ITEM,
        id: 'a',
        finished_at: '2026-03-01',
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        ...ITEM,
        id: 'b',
        title: 'B',
        finished_at: null,
        created_at: '2026-02-05T10:00:00Z',
      },
    ]
    const routes = publicRoutes({ items })
    expect(routeAt(routes, '/shelf/a').lastmod).toBe('2026-03-01')
    expect(routeAt(routes, '/shelf/b').lastmod).toBe('2026-02-05')
    expect(routeAt(routes, '/shelf/year/2026').lastmod).toBe('2026-03-01')
    expect(routeAt(routes, '/shelf/journal/2026-03').lastmod).toBe('2026-03-01')
  })

  it('qualifies colliding titles by year, so no two pages share one', () => {
    const items = [
      {
        type: 'comic',
        id: 'c1',
        title: 'Creepshow',
        year: 2024,
        creator: 'Image',
      },
      {
        type: 'comic',
        id: 'c2',
        title: 'Creepshow',
        year: 2022,
        creator: 'Image',
      },
      {
        type: 'comic',
        id: 'c3',
        title: 'Creepshow',
        year: 2022,
        creator: 'Image',
      },
      { type: 'game', id: 'g', title: 'Hades II' },
    ]
    const labels = itemLabels(items)
    expect(labels.get('c1')).toBe('Creepshow (2024, Image)')
    expect(labels.get('g')).toBe('Hades II')
    const comicIssues = items
      .filter((i) => i.type === 'comic')
      .map((i) => ({
        item_id: i.id,
        series_title: i.title,
        issues: [{ number: 1 }],
        volumes: [],
      }))
    const routes = publicRoutes({ items, comicIssues })
    const titles = routes.map(titleOf)
    expect(new Set(titles).size).toBe(titles.length)
    expect(routeAt(routes, '/shelf/c1/1').title).toBe(
      'Creepshow (2024, Image) #1 · My Shelf',
    )
  })

  it('never ends a description mid-clause', () => {
    const routes = publicRoutes({
      items: [ITEM],
      recipes: RECIPES,
    })
    expect(routeAt(routes, `/kitchen/${RECIPES[0].slug}`)).toBeDefined()
    for (const route of routes) {
      expect(route.description, route.path).toMatch(/[.!?”’)]$/)
    }
  })

  it('clips at a sentence, then a clause, then a word', () => {
    const sentence =
      'First sentence is long enough to stand alone as a snippet here. '
    expect(clip(`${sentence}${'tail '.repeat(40)}`)).toBe(sentence.trim())
    const clause = `${'word '.repeat(22)}stops, ${'more '.repeat(40)}`
    expect(clip(clause)).toMatch(/stops…$/)
  })

  it('puts no site-wide feed link on a page without a feed of its own', () => {
    const routes = publicRoutes({ items: [] })
    const head = renderHead(SHELL, routeAt(routes, '/about'))
    expect(head).not.toContain('rel="alternate"')
  })

  it('writes the changelog as a feed, links as words', () => {
    const xml = changelogFeed([
      {
        date: '2026-11-14',
        lines: ['Added [a page](/stats) today.', 'Fixed it.'],
      },
      { date: '2026-11-13', lines: ['Older.'] },
    ])
    expect(xml).toContain(
      '<atom:link href="https://joey-haas.dev/changelog.xml"',
    )
    expect(xml).toContain('Added a page today.\nFixed it.')
    expect(xml.indexOf('2026-11-14')).toBeLessThan(xml.indexOf('2026-11-13'))
    expect(xml.match(/<item>/g)).toHaveLength(2)
  })
})

describe('rel=me and the static h-card (#866)', () => {
  const routes = publicRoutes({ items: [ITEM] })

  it('puts rel=me links for GitHub and LinkedIn in every route head', () => {
    for (const route of [...routes, ...legacyRoutes(routes)]) {
      const head = headTags(route)
      expect(head).toContain(`<link rel="me" href="${profile.github}" />`)
      expect(head).toContain(`<link rel="me" href="${profile.linkedin}" />`)
    }
  })

  it('writes the h-card into #root for / and /about only', () => {
    for (const route of routes) {
      const out = withHCard(SHELL, route, '/assets/joey-abc.jpg')
      if (route.path === '/' || route.path === '/about') {
        expect(out).toContain('<div class="h-card" hidden>')
        expect(out.match(/class="h-card"/g)).toHaveLength(1)
        expect(out).toContain(
          'class="u-url u-uid p-name" href="https://joey-haas.dev/"',
        )
        expect(out).toContain(`class="u-url" rel="me" href="${profile.github}"`)
        expect(out).toContain(
          `class="u-url" rel="me" href="${profile.linkedin}"`,
        )
        expect(out).not.toMatch(/u-email|mailto:/)
        expect(out.includes('u-photo')).toBe(route.path === '/about')
      } else {
        expect(out).toBe(SHELL)
      }
    }
  })

  it('leaves the photo out when none was resolved, and keeps #root intact', () => {
    const about = routeAt(routes, '/about')
    expect(withHCard(SHELL, about, undefined)).not.toContain('u-photo')
    expect(withHCard(SHELL, about, '/assets/j.jpg')).toMatch(
      /<div id="root"><div class="h-card" hidden>[\s\S]*<\/div><\/div>/,
    )
  })
})
