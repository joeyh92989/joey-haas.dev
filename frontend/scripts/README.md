# Build scripts

Four Node scripts run around `vite build` (`npm run build`):

```
fetch-snapshot.mjs  →  build-search-index.mjs  →  vite build  →  prerender.mjs  →  generate-rss.mjs
```

## fetch-snapshot.mjs

**What and why.** It writes the public API's response bodies to
`public/snapshot/items.json`, `stats.json` (games only: `/api/public/stats?type=game`), `next.json`, `status.json`,
`comics.json` and `site-stats.json`, which Vite then copies into `dist/`. (`picks.json` and `radar.json` are retired with their
routes.) The API is on Render's free tier and sleeps after about 15 idle
minutes. Without the snapshot, `/shelf` would open with a thirty-second
"Waking the server" notice. With it, the page paints straight away and then
refreshes from the API. Home and Projects read the same file for their cover
strips, so they still make no API calls.

**When it runs.**

- Only when `VITE_API_URL` is set, which is the Render static site. CI and
  local builds skip it, so they stay offline and deterministic.
- It never fails the build. Each data request is retried once. If the API
  doesn't wake within 120 s, or returns
  something unexpected, the build ships without a snapshot, and the site
  behaves as it did before the snapshot existed.
- Each body must parse to its expected shape first. The shapes (and `LIVE_PATHS`) live in
  `src/lib/snapshotSchema.js`, the one copy the app also checks snapshot and live bodies
  with (`src/lib/snapshot.js`).
- Required snapshots (`items`, `stats`) are written together or not at all.
- `next`, `status`, `comics`, `site-stats`, `pick-for-me` and
  `comic-issues` are optional; if one fails, the build leaves that file out.
  `comic-issues.json` (`/api/public/comic-issues`) is read only by the
  prerender, for the heads of the comic issue and edition pages; without it
  those pages keep the site card. The nightly does not compare it.
- The prerender also reads `comics.json`, for the year pages of comic reads.
- Beside them it writes `meta.json`, `{"fetched_at": "<ISO time>"}`, which
  the admin Dashboard reads for the snapshot row of its jobs panel. It is
  not an API body, so the nightly compare does not read it, and it is
  cleared with the others when a run fails.
- When it runs, it first deletes the snapshot files an earlier run left in
  `public/snapshot/` (temp files too), and does so again on every failure, so
  a failed run ships no snapshot rather than a stale one.

**Usage.**

```bash
npm run snapshot   # fetch from production into public/snapshot/ for local dev
VITE_DAILY_SALT=local npm run build   # on Render: snapshot, vite build, prerender, then the changelog feed
```

**Refreshing.** Every deploy refreshes the snapshot. Between deploys,
`.github/workflows/nightly.yml` runs nightly at 00:17 UTC: it refreshes the
picks, the catalogue and the suggestions first, then compares the live API
bodies with the deployed files and triggers a static-site deploy through a
Render deploy hook only when they differ. A failure on `items` or `stats`
fails the compare; `next` and `comics` are skipped with a warning
when the API cannot serve them (a 404 until it has deployed); `status` and
`site-stats` are not compared at all, since `next` differs every night and
the redeploy that follows refreshes them. See the root
README → Collection snapshot and Nightly job.

**Gotchas.**

- `public/snapshot/` is gitignored and must never be committed.
- Files fetched by `npm run snapshot` stay in `public/snapshot/` and are copied
  into later local builds until you delete them. An offline build (no
  `VITE_API_URL`) leaves them alone; a build that does fetch replaces or
  removes them.
- The files are the API's response text, byte for byte (number literals such
  as `86.0` included), so the snapshot workflow can compare them with the live
  API. Change what the API publishes and you change what the snapshot
  publishes, so `test_public.py` covers both.

## snapshot-presence.mjs

Not a step of its own: `vite.config.js` calls `snapshotPresence(dir)` when
Vite starts, after `fetch-snapshot.mjs` has written `public/snapshot/`, and
defines the answer as `__SNAPSHOT_PRESENCE__` for
`src/lib/snapshotPresence.js` (#125). It reads `items.json` and
`comics.json` and answers, per key, `true` (a game or a series to show),
`false` (written and empty) or `null` (missing or unreadable). Only `false`
hides a link: the Games and Comics tabs (`SpineTabs`). A first comic reaches
the links at the next build, which the nightly job triggers when the
snapshot changes.
Tests: `snapshot-presence.test.mjs`.

## build-search-index.mjs

**What and why.** It writes `public/search-index.json`, the site search's
index of public shelf items and comic series, which Vite copies into
`dist/`. Search runs entirely in the browser, so it works while the API
sleeps. The static pages (`STATIC_PAGES` in `src/content/pages.js`) are
bundled into the app instead, so the dialog always has them.

**What goes in.** Each entry is `{g, t, s, title, sub, href, cover?}`: the
group, the normalized title and secondary text (`src/lib/normalize.js`, the
same function the dialog applies to the query), and what the row shows.
Items come from `public/snapshot/items.json`; comic series from
`comics.json`, or from the comic items when that file is absent, never both.
Covers are kept only when they are https. Without a snapshot the index holds
pages only, and the build carries on.

**Budget.** The script fails when the index is over 100 KB gzipped
(`BUDGET_BYTES`), because the dialog fetches it whole on first open. It
writes to a temporary file and renames it, so a failed run never leaves a
half-written index.

**Never committed.** Like the snapshot, it holds the public rows of the day
and is gitignored.

**Run it alone:** `node scripts/build-search-index.mjs` (after
`fetch-snapshot.mjs` for shelf rows). Tests: `build-search-index.test.mjs`.

## prerender.mjs

**What and why.** Crawlers and link previewers (Slack, iMessage, LinkedIn)
mostly do not run JavaScript, so before this every URL previewed as "Joey
Haas" with the site card. After `vite build`, it writes a copy of
`dist/index.html` for every public route, each with its own `<title>`,
description, canonical URL and Open Graph tags, plus `sitemap.xml` and
`robots.txt`. Only the head changes: the body is the same SPA shell, and the
app renders the page as before.

**Routes.** The static pages (`/`, `/about`, `/projects`, `/shelf`,
`/shelf/games`, `/shelf/next`, `/now`, `/colophon`, `/stats`, `/daily`),
every item in `dist/snapshot/items.json`, and a Year in review page
for each year with a finish (`/shelf/year/<year>`). An item's preview image is its
cover. Copy comes from
`src/content/`, so a wording change there reaches the previews.

**Year pages.** There is one for each year with a finished game, or a dated
comic read of an issue or a book. A year whose reads name neither gets none. The reads come from `comics.json`, through the same
`src/lib/comicReads.js` the page uses; a build without that file, or with one
written before reads had dates, writes the games years only. The description
names only what the year has, and `lastmod` is its latest finish or read.

**Shelfle's pool floor.** When the build has a snapshot, `assertDailyPool`
counts the games `/daily` can pick from (`dailyPool` in `src/lib/daily.js`)
and stops the build under `MIN_POOL` (30), logging the count otherwise. A
build without a snapshot skips the check, since `/daily` then shows its
empty state.

**The shelf's feed.** It also writes `dist/shelf/feed.xml`, the twenty most
recent finishes in the snapshot (`spineFeed`), announced in the heads of
`/shelf` and `/now`, and the same bytes at `dist/spine/feed.xml`, the URL
subscribers had before the rename. Item GUIDs stay on the `/spine/<id>/`
form (`LEGACY_PREFIX`), so a reader does not see every entry again. A build
without a snapshot writes an empty channel.

**Pre-rename heads.** `legacyRoutes` copies the shelf, What's next, How it
works and every item page to its old `/spine` path, with the canonical URL
and `og:url` left on `/shelf`. A link shared before the rename still
previews as its page, and the app then redirects to `/shelf`. They are not
in the sitemap. `render.yaml` keeps rewrites for `/spine`, `/spine/next` and
`/spine/how`, and the exact-match test counts them.

**The `render.yaml` rewrites.** Render serves an existing file before any
rule, but it serves `shelf/next/index.html` only at `/shelf/next/`. At
`/shelf/next` the `/* → /index.html` catch-all wins and the page previews as
the site card (found in production on 2026-10-19, after #55). So
`render.yaml` rewrites each prerendered path to its own `index.html` ahead of
the catch-all, and `prerender-lib.test.mjs` fails unless the rules name
exactly the static pages. There are no placeholders:
a rewrite to a file the build did not write serves an **empty 200**, not the
SPA (seen on 2026-10-19). Item, year and month pages (`/shelf/:slug`, `/shelf/year/:year`,
`/shelf/journal/:month`) change between deploys and stay on the catch-all;
their prerendered heads are served only at the trailing-slash URL. So those
routes carry `slash: true`, and `routeUrl` gives them the slash form in the
canonical, `og:url` and sitemap, as `src/lib/spinePaths.js` does for every
in-app link and the feed. A redirect from the bare form would loop on Render
for any path without a file, so the bare form stays the SPA. Asset URLs are
root-absolute (`/assets/…`), so they resolve from any depth.

**Privacy.** Items come only from the snapshot, which holds what
`/api/public/items` serves: public items. A build without a snapshot (CI,
local) prerenders no item pages. Each admin page in `ADMIN_ROUTES` gets a
`noindex` copy, and `robots.txt` disallows `/admin`. `render.yaml` rewrites
`/admin` and `/admin/*` to `/admin/index.html` (the noindex head) and sends an
`X-Robots-Tag: noindex` header for both, so an admin item page
(`/admin/collection/<id>`) and the no-slash forms get the admin head too (#1163). `ADMIN_ROUTES` is derived: every page in
`ADMIN_AREAS` (`src/components/adminAreas.js`), plus `UNLISTED_ADMIN_ROUTES` for an admin
page reached only by a link (Insights). `prerender-lib.test.mjs` holds it to `App.jsx`'s admin
routes. The site origin (`SITE_URL`) is `profile.siteUrl` (`src/content/profile.js`).

**Gotchas.**

- `dist/index.html` is both the home page and the SPA fallback for every
  other path, so it keeps no canonical or `og:url`: an unknown path must not
  claim to be the home page.
- The pure parts (routes, head, sitemap) live in
  `prerender-lib.mjs` and are tested in `prerender-lib.test.mjs`.

## generate-rss.mjs

It writes the changelog feed, `dist/changelog.xml`, from `frontend/changelog.md`
(the 20 newest entries, `changelogFeed` in `prerender-lib.mjs`). It runs after
`vite build`, because it writes into `dist/`.

## project-heroes.mjs

Writes the Projects cards' hero images, `public/projects/<slug>-<dark|light>.webp`
(1200 x 560, each under 80 KB). It opens two public pages with Playwright
(`/shelf/games/` for My Shelf, `/` for This site), in each theme, with the
analytics opt-out set and `/api/track` blocked, and compresses with sharp,
lowering the quality until the file fits. Public pages only; never point it at
`/admin`. Run by hand when a page's look changes: `node scripts/project-heroes.mjs`
(from `frontend/`; `E2E_BASE_URL` shoots another site, default
`https://joey-haas.dev`; for a local build, serve it with `vite preview` and
set `PROJECT_HEROES_API=https://api.joey-haas.dev` so the shelf shows live
figures instead of its "last saved copy" notice), then commit the WebP files. The card's `hero` entry in
`content/projects.js` holds the alt text, which should be rewritten if the shot
changes.

## e2e-admin-db.mjs

Prepares the local database for the admin browser suite (`npm run e2e:admin`,
and the `e2e-admin` CI job): creates `joeyhaas_e2e` if it is missing, then runs
`alembic upgrade head` on it. It is idempotent and touches no other database.
It needs a build in `frontend/dist` first and `psql` on PATH.
`E2E_PG_ADMIN_URL` overrides the maintenance connection used to create the
database; the database it migrates is always `joeyhaas_e2e`.

## fixture-snapshot.test.mjs

A Vitest file, not a build step. It checks that every snapshot file in
`frontend/e2e/fixtures/snapshot/` passes the shape check in
`fetch-snapshot.mjs` (`SNAPSHOTS`), and that every required snapshot has a
fixture, so a changed snapshot shape fails here instead of in the CI `e2e`
job. Run it with `npm test`.

## entry-point.mjs

`isEntryPoint(import.meta.url)`: true when the calling script is the file node was started with
(through a symlink too), so `fetch-snapshot.mjs`, `build-search-index.mjs`,
`check-entry-chunk.mjs`, `doctor.mjs` and `sync-print-tokens.mjs` run their work only when
started, not when a test imports them. Tested in `entry-point.test.mjs`.

## Other test files

Vitest files that sit beside the scripts, run by `npm test`; none is a build
step.

- `fetch-snapshot.test.mjs` runs `fetchSnapshot` against a stubbed API and a
  temporary folder: that nothing runs without an API URL, that bodies are
  written verbatim, and what a failed wake or a malformed body leaves behind.
- `node-imports.test.mjs` loads `prerender-lib.mjs`, `fetch-snapshot.mjs`,
  `build-search-index.mjs` and the other scripts using `entry-point.mjs` in a child `node` process: they import `src/` modules
  (`adminAreas.js`, `snapshotSchema.js`, content), and Vitest would hide one that only
  loads through Vite.
- `render-headers.test.mjs` reads `render.yaml` and checks the static site's
  response headers (cache lifetimes, HSTS, referrer and permissions policy,
  and the `X-Robots-Tag: noindex` on `/admin` and `/admin/*` only).

## fixtures/

The synthetic snapshot files CI builds from live in
`frontend/e2e/fixtures/snapshot/`, explained in `frontend/e2e/fixtures/README.md`
and checked by `fixture-snapshot.test.mjs` above.

Separate from the build: `closet/` holds the Stitch Fix order export, a script pasted into the browser console (see `closet/README.md`).

## doctor.mjs

**What and why.** `npm run doctor` fails, naming the fix (`npm ci`), when
`node_modules` has a dependency missing or at the wrong version against
`package-lock.json`. A checkout whose install had fallen behind (it lacked
`class-variance-authority`) made the admin Playwright config list 0 tests with no
clear error. Extraneous packages are ignored. It runs `npm ls --depth=0 --json`,
about a second. It is not part of CI, which installs with `npm ci` first.

**Usage.** `cd frontend && npm run doctor`, before the local browser tests.

## sync-print-tokens.mjs

**What and why.** Paper is light whatever theme the visitor browses in, so
`src/styles/print.css` needs the light palette under `@media print`. CSS cannot
share one declaration block between a plain selector and a media query, so the
block between the `BEGIN` and `END light tokens` markers in `print.css` is
generated from `[data-theme='light']` in `src/styles/tokens.css` (#995).

**When it runs.** By hand after a light token changes:
`node scripts/sync-print-tokens.mjs`. `--check` exits 1 when `print.css` is
stale; `sync-print-tokens.test.mjs` runs the same comparison, so a stale copy
fails the suite and CI. It is not part of `npm run build`.
