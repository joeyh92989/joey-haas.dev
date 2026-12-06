import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ADMIN_ROUTES,
  LEGACY_PREFIX,
  assertDailyPool,
  changelogFeed,
  clip,
  itemLabels,
  excerpt,
  legacyRoutes,
  headTags,
  spineFeed,
  noindex,
  publicRoutes,
  routeUrl,
  renderHead,
  robots,
  sitemap,
  strayTripDirs,
  useFallbackImage,
} from './prerender-lib.mjs'
import { issuePath, volumePath } from '../src/lib/spinePaths.js'
import { readPublished } from './markdown-lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const SHELL = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8')

const POST = {
  slug: 'how-my-shelf-works',
  title: 'How Spine works',
  date: '2026-10-02',
  body: '## Heading\n\nSpine is the tracker behind the [shelf](/spine). It uses `code` and *emphasis*.\n\nSecond paragraph.',
}
const NOTE = {
  slug: 'a-note',
  title: 'A note',
  date: '2026-11-06',
  body: 'Render serves the slash form.\n\n```yaml\nroutes: []\n```',
}
const ITEM = {
  type: 'game',
  id: '6f1c2c1e-0000-4000-8000-000000000001',
  title: 'Hades II',
  platform: 'Nintendo Switch 2',
  rating: 9,
  cover_url: 'https://images.igdb.com/igdb/image/upload/t_cover_big/x.jpg',
}

const routeAt = (routes, at) => routes.find((route) => route.path === at)

describe('item pages by slug (#479)', () => {
  const slugged = { ...ITEM, slug: 'hades-ii' }
  const routes = publicRoutes({ posts: [], items: [slugged] })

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
    const before = publicRoutes({ posts: [], items: [ITEM] })
    expect(routeAt(before, `/shelf/${ITEM.id}`).canonical).toBeUndefined()
    expect(sitemap(before)).toContain(`/shelf/${ITEM.id}/`)
  })

  it('names the slug in comic issue pages', () => {
    const comic = { ...ITEM, id: 'c1', type: 'comic', slug: 'saga' }
    const withIssues = publicRoutes({
      posts: [],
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

describe('excerpt', () => {
  it('takes the first prose paragraph as plain text', () => {
    expect(excerpt(POST.body)).toBe(
      'Spine is the tracker behind the shelf. It uses code and emphasis.',
    )
  })

  it('keeps code span contents as written', () => {
    expect(excerpt('The `/*` catch-all and `og_url`, with *emphasis*.')).toBe(
      'The /* catch-all and og_url, with emphasis.',
    )
  })

  it('cuts a long paragraph at a word', () => {
    const long = 'word '.repeat(60)
    const cut = clip(long)
    expect(cut.length).toBeLessThanOrEqual(160)
    expect(cut.endsWith('word…')).toBe(true)
  })
})

describe('publicRoutes', () => {
  const routes = publicRoutes({ posts: [POST], items: [ITEM] })

  it('writes a slash-form head for each public list, on the catch-all', () => {
    const withLists = publicRoutes({
      posts: [],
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

  it('lists the static pages, the posts and the items', () => {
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
      '/shelf/lists',
      '/now',
      '/colophon',
      '/stats',
      '/daily',
      '/blog',
      '/blog/how-my-shelf-works',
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
    expect(routeAt(routes, '/shelf/intake').title).toBe(
      'Try the intake · My Shelf',
    )
    expect(routeAt(routes, '/blog/how-my-shelf-works').title).toBe(
      'How Spine works · Joey Haas',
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
      posts: [],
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

  it('lists Travel and its trips only while one is published', () => {
    const none = publicRoutes({ posts: [], notes: [], trips: [], items: [] })
    expect(none.some((route) => route.path.startsWith('/travel'))).toBe(false)
    const trip = {
      slug: 'croatia-greece-2026',
      title: 'Croatia & Greece',
      date: '2026-09-12',
      body: "## Day 1 · Arrive · Dubrovnik\n\nLanded late.\n\n![City walls](walls 'On the wall')\n",
      frontmatter: { summary: 'Twelve days, three places.', cover: 'walls' },
    }
    const routes = publicRoutes({ posts: [], trips: [trip], items: [] })
    expect(routes.length).toBe(none.length + 2)
    expect(routeAt(routes, '/travel').title).toBe('Travel · Joey Haas')
    expect(routeAt(routes, '/travel/croatia-greece-2026')).toMatchObject({
      title: 'Croatia & Greece · Travel · Joey Haas',
      description: 'Twelve days, three places.',
      type: 'article',
      lastmod: '2026-09-12',
      image: {
        url: 'https://joey-haas.dev/travel/croatia-greece-2026/walls-1600.webp',
        alt: 'City walls',
      },
    })
    const bare = publicRoutes({
      posts: [],
      trips: [{ ...trip, frontmatter: {} }],
      items: [],
    })
    const plain = routeAt(bare, '/travel/croatia-greece-2026')
    expect(plain.description).toBe('Landed late.')
    // No cover photo: the generated card stands in for it.
    expect(plain.image.url).toBe(
      'https://joey-haas.dev/og/travel/croatia-greece-2026.png',
    )
    expect(plain.ogCard).toMatchObject({
      kind: 'travel',
      title: 'Croatia & Greece',
    })
  })

  it('lists TIL and its notes as articles with the TIL feed', () => {
    const withNotes = publicRoutes({ posts: [], notes: [NOTE], items: [] })
    const til = routeAt(withNotes, '/til')
    const note = routeAt(withNotes, '/til/a-note')
    expect(withNotes.map((route) => route.path).slice(-2)).toEqual([
      '/til',
      '/til/a-note',
    ])
    expect(til.title).toBe('TIL · Joey Haas')
    expect(til.feed.href).toBe('/til/feed.xml')
    expect(note).toMatchObject({
      title: 'A note · TIL · Joey Haas',
      description: 'Render serves the slash form.',
      type: 'article',
      lastmod: '2026-11-06',
    })
    expect(note.feed.href).toBe('/til/feed.xml')
    expect(renderHead(SHELL, note)).toContain(
      'type="application/rss+xml" title="TIL · Joey Haas" href="/til/feed.xml"',
    )
  })

  it('leaves out TIL with no note published', () => {
    expect(routes.map((route) => route.path)).not.toContain('/til')
  })

  it('leaves out Blog with nothing published, and items without an id', () => {
    const bare = publicRoutes({ posts: [], items: [{ title: 'No id' }] })
    expect(bare.map((route) => route.path)).not.toContain('/blog')
    expect(bare).toHaveLength(15)
  })
})

describe('renderHead', () => {
  const [post] = publicRoutes({ posts: [POST], items: [] }).filter(
    (route) => route.path === '/blog/how-my-shelf-works',
  )
  const html = renderHead(SHELL, post)

  it('replaces the site-wide title and preview tags with the route’s', () => {
    expect(html.match(/<title>/g)).toHaveLength(1)
    expect(html).toContain('<title>How Spine works · Joey Haas</title>')
    expect(html.match(/property="og:title"/g)).toHaveLength(1)
    expect(html).toContain('content="How Spine works · Joey Haas"')
    expect(html).toContain(
      '<link rel="canonical" href="https://joey-haas.dev/blog/how-my-shelf-works" />',
    )
    expect(html).toContain('<meta property="og:type" content="article" />')
    expect(html.match(/name="description"/g)).toHaveLength(1)
  })

  // renderHead replaces the shell's tags, so its defaults are what ships:
  // they must say what index.html says.
  it('gives the home page the shell’s description and image alt', () => {
    const shellContent = (attr) =>
      SHELL.match(new RegExp(`${attr}"\\s+content="([^"]*)"`))[1]
    const home = renderHead(
      SHELL,
      routeAt(publicRoutes({ posts: [], items: [] }), '/'),
    )
    expect(home).toContain(`content="${shellContent('name="description')}"`)
    expect(home).toContain(
      `content="${shellContent('property="og:image:alt')}"`,
    )
  })

  it('keeps the rest of the shell', () => {
    expect(html).toContain('<div id="root"></div>')
    expect(html).toContain("localStorage.getItem('theme')")
    expect(html).toContain('rel="alternate"')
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
    const item = routeAt(
      publicRoutes({ posts: [], items: [ITEM] }),
      `/shelf/${ITEM.id}`,
    )
    const out = renderHead(SHELL, item)
    expect(out).toContain('<meta name="twitter:card" content="summary" />')
    expect(out).not.toContain('og:image:width')
  })

  it('gives item, year and month pages their slash URL, and nothing else', () => {
    const routes = publicRoutes({
      posts: [POST],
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
    expect(urls['/blog/how-my-shelf-works']).toBe(
      'https://joey-haas.dev/blog/how-my-shelf-works',
    )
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
    posts: [],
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

  it('has the URLs the SPA links to, for an id that needs encoding', () => {
    const id = 'a b/ü'
    const rows = publicRoutes({
      posts: [],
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
    const none = publicRoutes({ posts: [], items: [ITEM] })
    expect(none.map((r) => r.path)).toEqual(
      publicRoutes({ posts: [], items: [ITEM], comicIssues: [] }).map(
        (r) => r.path,
      ),
    )
    expect(none.some((r) => r.path.startsWith(`/shelf/${SAGA}`))).toBe(false)
    expect(() =>
      publicRoutes({ posts: [], items: [], comicIssues: null }),
    ).not.toThrow()
  })

  it('skips malformed rows without crashing', () => {
    const bad = publicRoutes({
      posts: [],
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
        posts: [],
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

describe('strayTripDirs', () => {
  it('names every travel folder that is not a published trip', () => {
    // A draft's built photos are copied from public/ like any other file;
    // only a published trip's folder may stay in dist.
    expect(
      strayTripDirs(
        ['lisbon-2019', 'croatia-greece-2026', 'ireland-2014'],
        [{ slug: 'lisbon-2019' }],
      ),
    ).toEqual(['croatia-greece-2026', 'ireland-2014'])
  })

  it('keeps everything when every folder is published', () => {
    expect(strayTripDirs(['lisbon-2019'], [{ slug: 'lisbon-2019' }])).toEqual(
      [],
    )
  })
})

describe('legacyRoutes', () => {
  const routes = publicRoutes({
    posts: [],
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

describe('noindex, sitemap and robots', () => {
  it('keeps the admin out of search', () => {
    expect(noindex(SHELL)).toContain('<meta name="robots" content="noindex" />')
    expect(robots()).toContain('Disallow: /admin')
    expect(robots()).toContain('Sitemap: https://joey-haas.dev/sitemap.xml')
  })

  it('lists every route, with a post’s date', () => {
    const xml = sitemap(publicRoutes({ posts: [POST], items: [ITEM] }))
    expect(xml.match(/<url>/g)).toHaveLength(17)
    expect(xml).toContain(
      '<loc>https://joey-haas.dev/blog/how-my-shelf-works</loc><lastmod>2026-10-02</lastmod>',
    )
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
    const routes = publicRoutes({ posts: [], items: [] })
    const head = renderHead(SHELL, routeAt(routes, '/now'))
    expect(head).toContain('href="/shelf/feed.xml"')
  })
})

describe('year in review routes', () => {
  it('adds a page per year with a finish', () => {
    const routes = publicRoutes({
      posts: [],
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

describe('journal month routes', () => {
  it('adds a page per month with a finish', () => {
    const routes = publicRoutes({
      posts: [],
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
      posts: [],
      items: [{ ...ITEM, id: 'a', finished_at: '2026-09-01' }],
    })
    expect(sitemap(routes)).toContain(
      '<loc>https://joey-haas.dev/shelf/journal/2026-09/</loc>',
    )
  })
})

// What the build publishes, read the way prerender.mjs reads it.
const publishedPosts = await readPublished(path.join(here, '..', 'posts'))
const publishedNotes = await readPublished(path.join(here, '..', 'notes'))
const publishedTrips = await readPublished(path.join(here, '..', 'trips'))

describe('render.yaml rewrites', () => {
  // Render serves dist/x/index.html at /x/ but not at /x, so each prerendered
  // page needs its own rewrite ahead of the SPA catch-all. A rewrite to a
  // file the build did not write serves an empty 200, so every rule must
  // name a page this build writes: no placeholders, and a post's rule comes
  // and goes with the post. Item, year and month pages stay on the catch-all.
  const yaml = fs.readFileSync(
    path.join(here, '..', '..', 'render.yaml'),
    'utf8',
  )
  const rules = [
    ...yaml.matchAll(/- type: rewrite\s+source: (\S+)\s+destination: (\S+)/g),
  ].map(([, source, destination]) => ({ source, destination }))
  const built = publicRoutes({
    posts: publishedPosts,
    notes: publishedNotes,
    trips: publishedTrips,
    items: [],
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
  // Slash pages (item, year, month, issue, volume) stay on the catch-all.
  const pages = [...built, ...legacyRoutes(built)]
    .filter((route) => !route.slash)
    .map((route) => route.path)
    .filter((route) => route !== '/')

  it('rewrites exactly the pages this build writes, each to its own file', () => {
    const rewrites = rules.slice(0, -1)
    expect(rewrites.map((rule) => rule.source).sort()).toEqual(
      [...pages].sort(),
    )
    for (const rule of rewrites) {
      expect(rule.destination).toBe(`${rule.source}/index.html`)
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

  it('redirects the pre-rename blog slug to the new one (#483)', () => {
    expect(yaml).toMatch(
      /- type: redirect\s+source: \/blog\/how-spine-works\s+destination: \/blog\/how-my-shelf-works\s/,
    )
    // The old slug is not a page this build writes, so no rewrite names it.
    expect(rules.map((rule) => rule.source)).not.toContain(
      '/blog/how-spine-works',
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
  const hidden = publicRoutes({ posts: [], items: [], hidden: ['/stats'] })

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
      posts: [],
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
    const plain = publicRoutes({ posts: [], items: [] })
    expect(plain.some((r) => r.noindex)).toBe(false)
    expect(sitemap(plain)).toContain('/stats')
  })
})

describe('the audit fixes (#266 #267 #268 #269 #290)', () => {
  const urlsIn = (xml) =>
    [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])
  const titleOf = (route) => renderHead(SHELL, route).match(/<title>([^<]*)/)[1]

  it('gives Home a canonical, og:url, structured data and twitter text', () => {
    const routes = publicRoutes({ posts: [], items: [] })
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

  it('marks a post up as a BlogPosting', () => {
    const routes = publicRoutes({ posts: [POST], items: [] })
    const head = renderHead(SHELL, routeAt(routes, '/blog/how-my-shelf-works'))
    const ld = JSON.parse(head.match(/ld\+json">([^<]*)</)[1])
    expect(ld['@type']).toBe('BlogPosting')
    expect(ld.datePublished).toBe('2026-10-02')
    expect(ld.headline).toBe('How Spine works')
  })

  it('lists only canonical URLs in the sitemap', () => {
    const routes = publicRoutes({ posts: [POST], items: [ITEM] })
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
    const routes = publicRoutes({ posts: [], items })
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
    const routes = publicRoutes({ posts: [], items, comicIssues })
    const titles = routes.map(titleOf)
    expect(new Set(titles).size).toBe(titles.length)
    expect(routeAt(routes, '/shelf/c1/1').title).toBe(
      'Creepshow (2024, Image) #1 · My Shelf',
    )
  })

  it('never ends a description mid-clause', () => {
    const routes = publicRoutes({
      posts: [POST],
      items: [ITEM],
      notes: [NOTE],
    })
    for (const route of routes) {
      expect(route.description, route.path).toMatch(/[.!?”’)]$/)
    }
    expect(routeAt(routes, '/blog').description.length).toBeGreaterThan(60)
  })

  it('clips at a sentence, then a clause, then a word', () => {
    const sentence =
      'First sentence is long enough to stand alone as a snippet here. '
    expect(clip(`${sentence}${'tail '.repeat(40)}`)).toBe(sentence.trim())
    const clause = `${'word '.repeat(22)}stops, ${'more '.repeat(40)}`
    expect(clip(clause)).toMatch(/stops…$/)
  })

  it('announces the blog feed on Home and Blog, once', () => {
    const routes = publicRoutes({ posts: [POST], items: [] })
    for (const at of ['/', '/blog']) {
      const head = renderHead(SHELL, routeAt(routes, at))
      expect(head.match(/href="\/feed.xml"/g)).toHaveLength(1)
    }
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

describe('generated link-preview cards', () => {
  const routes = publicRoutes({
    posts: [POST],
    notes: [NOTE],
    trips: [],
    items: [ITEM],
  })

  it('gives each post and note its own image and an alt that names it', () => {
    const post = routeAt(routes, '/blog/how-my-shelf-works')
    const note = routeAt(routes, '/til/a-note')
    expect(post.image).toEqual({
      url: 'https://joey-haas.dev/og/blog/how-my-shelf-works.png',
      width: 1200,
      height: 630,
      alt: 'How Spine works, a post on joey-haas.dev',
    })
    expect(note.image.url).toBe('https://joey-haas.dev/og/til/a-note.png')
    expect(note.image.alt).toBe('A note, a TIL note on joey-haas.dev')
    expect(post.ogCard).toEqual({
      kind: 'blog',
      slug: 'how-my-shelf-works',
      title: 'How Spine works',
      date: '2026-10-02',
    })
  })

  it('writes the page’s own image into og:image, og:image:alt and twitter', () => {
    const html = renderHead(SHELL, routeAt(routes, '/til/a-note'))
    expect(html).toContain(
      '<meta property="og:image" content="https://joey-haas.dev/og/til/a-note.png" />',
    )
    expect(html).toContain(
      '<meta property="og:image:alt" content="A note, a TIL note on joey-haas.dev" />',
    )
    expect(html).toContain(
      '<meta name="twitter:card" content="summary_large_image" />',
    )
    expect(html).not.toContain('og-card.png')
  })

  it('leaves home, static pages and shelf items as they were', () => {
    for (const path of ['/', '/about', '/blog', `/shelf/${ITEM.id}`]) {
      const route = routeAt(routes, path)
      expect(route.ogCard).toBeUndefined()
      expect(route.image.url).not.toContain('/og/')
    }
  })

  it('falls back to the site card when a drawing fails', () => {
    const fallback = useFallbackImage(routeAt(routes, '/til/a-note'))
    expect(fallback.ogCard).toBeUndefined()
    expect(fallback.image.url).toBe('https://joey-haas.dev/og-card.png')
    expect(renderHead(SHELL, fallback)).toContain('og-card.png')
  })
})
