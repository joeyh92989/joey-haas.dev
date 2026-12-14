---
type: plan
status: active
issue: 990
epic: 962
kind: refactor
mode: auto
---

# Share snapshot validators, LIVE_PATHS and route definitions between scripts/ and src/ (#990)

Story 1 of the frontend state spike (`docs/planning/2026-12-14-frontend-server-state-spike-findings.md`,
"Implementation stories" 1). A refactor: **behaviour unchanged**, and the build must write the same pages.

## Goal

Each contract the build scripts and the app share has one home:

| Contract | Today | After |
|---|---|---|
| Snapshot shape validators (stats, next, status, comics, lists, site-stats, pick-for-me) | copied in `scripts/fetch-snapshot.mjs` and `src/lib/snapshot.js`, "keep in step" comments | `src/lib/snapshotSchema.js`, imported by both |
| `LIVE_PATHS` (`stats` → `/api/public/stats?type=game`) | `useSnapshotThenLive.js` and `SNAPSHOTS.stats.path` | `snapshotSchema.js`; `fetch-snapshot.mjs` uses `LIVE_PATHS.stats` |
| `isEntryPoint()` | copied in `fetch-snapshot.mjs` and `build-search-index.mjs` (and a weaker, no-symlink form in `check-entry-chunk.mjs`, `doctor.mjs`, `sync-print-tokens.mjs`) | `scripts/entry-point.mjs`, `isEntryPoint(import.meta.url)`, used by all five |
| `ADMIN_ROUTES` | a hand list in `prerender-lib.mjs` (third copy beside `App.jsx` and `adminAreas.js`) | derived from `ADMIN_AREAS` page paths, plus the one admin page not in the rail (`/admin/closet/insights`, reached from Review) |
| `SITE_URL` | hard-coded in `prerender-lib.mjs` | `profile.siteUrl` without its trailing slash |

## Design calls (auto mode, mine)

1. **`snapshotSchema.js` lives in `src/lib/`**, pure and `// @ts-check`, with no browser or Node API, so Vite
   bundles it and Node imports it from `scripts/` the way `prerender-lib.mjs` already imports `src/lib/*`. It also
   takes the two one-sided validators (`isMetaBody`, read only by the app; `isComicIssuesBody`, read only by the
   build) so every snapshot shape is in one file. `snapshot.js` keeps its `SHAPES` map and fetch/cache; the
   script keeps `SNAPSHOTS` (paths, `required`).
2. **`isEntryPoint` takes the caller's `import.meta.url`** (and, for tests, the started file, defaulting to
   `process.argv[1]`): the copies compare `process.argv[1]` with their own module URL, so a shared helper must be
   told whose URL to compare. `livePath(name)` (a `LIVE_PATHS` entry, else `/api/public/<name>`, own keys only)
   replaces `useSnapshotThenLive`'s inline lookup; `LIVE_PATHS` names the nightly compare's shell copy.
5. **The build loads `src/` modules in plain Node** (`adminAreas.js` is new to that list): a test loads
   `prerender-lib.mjs`, `fetch-snapshot.mjs` and `build-search-index.mjs` in a child `node`, since Vitest's
   transform would hide a JSX or `@/` import; `frontend/CLAUDE.md` states the constraint.
3. **`ADMIN_ROUTES` = the `to` of every `ADMIN_AREAS` page, plus `UNLISTED_ADMIN_ROUTES` kept in
   `prerender-lib.mjs`** (`/admin/closet/insights`). Not `also`: Games' `also` is `/admin/collection`, a prefix
   for the item pages, not a page. The existing test that compares `ADMIN_ROUTES` with `App.jsx`'s admin routes
   stays the guard. `adminAreas.js` is **not edited** (lane I, #844, works in the closet admin); its header comment
   ("keep in step with ... `ADMIN_ROUTES`") stays true.
4. **Order:** `ADMIN_ROUTES` order changes (area order). Nothing reads its order: the prerender writes one file per
   route. The test compares sorted lists.

Out of scope: the snapshot JSON shapes, prerendered HTML, `adminAreas.js`, the query-client stories (#1076 and
later).

## Tasks (TDD; one implementer, me)

All in `frontend/`.

1. **`src/lib/snapshotSchema.js`** + `snapshotSchema.test.js`: each validator accepts a minimal good body and
   rejects the cases the two copies' tests cover today (moved where they test the predicate itself);
   `LIVE_PATHS.stats`; `useSnapshotThenLive('stats')` asks for `?type=game`. Then `snapshot.js` and `fetch-snapshot.mjs` import it (delete the copies and their
   "keep in step" comments), `useSnapshotThenLive.js` imports `LIVE_PATHS`. Accept:
   `npx vitest run src/lib/snapshot src/lib/useSnapshotThenLive scripts/fetch-snapshot.test.mjs`.
2. **`scripts/entry-point.mjs`** + `entry-point.test.mjs` (true for the started file, through a symlink; false
   for another module or a missing `argv[1]`); all five scripts import it. Accept:
   `npx vitest run scripts/entry-point.test.mjs scripts/fetch-snapshot.test.mjs scripts/build-search-index.test.mjs`.
3. **`prerender-lib.mjs`**: `ADMIN_ROUTES` derived, `SITE_URL` from `profile.siteUrl`. Tests: the existing
   App.jsx comparison; `ADMIN_ROUTES` has no duplicates; `SITE_URL`-based URLs unchanged (existing
   `routeUrl`/sitemap expectations). Accept: `npx vitest run scripts/prerender-lib.test.mjs`.
4. **Docs:** `scripts/README.md` (the entry-point helper, the schema module), `frontend/CLAUDE.md` if it names the
   copies; `python3 scripts/docs-index.py write`.

## Accept (whole branch)

- `npm run format:check`, `npm run lint`, `npm run typecheck`, `VITE_DAILY_SALT=local npm run knip`, full
  `npm test` (includes every `scripts/*.test.mjs`).
- `python3 scripts/docs-index.py check`.
- **Identical output, twice:** offline, and with `public/snapshot/` seeded from `e2e/fixtures/snapshot/` (item,
  list, comic, year and month pages and the feeds, so `SITE_URL` is exercised), each against an `origin/main`
  build made the same way. `VITE_DAILY_SALT=local npm run build`, then a listing of every `dist/**/*.html` with its
  `<title>`, canonical and robots meta, and a hash of each HTML/XML/robots/search-index file with hashed asset names
  normalised (`s/-[A-Za-z0-9_-]{8}\.(js|css|jpg|png|webp|woff2)/.\1/g`), diffed against the same listing from `origin/main` (taken before any change: deterministic across two
  builds, 93 lines). Must be empty. `node scripts/check-entry-chunk.mjs` passes as before.
- No smoke-check change: no route, title or header changes.

## Risks

| Risk | Mitigation |
|---|---|
| A validator subtly changes while being merged | Copies were character-identical (checked); the moved tests and the existing snapshot/fetch tests run against the one copy |
| A new admin page added to `App.jsx` but not to `ADMIN_AREAS` | The App.jsx comparison test fails, as it does today for the hand list |
| Node cannot import the schema module | It has no imports; `prerender-lib.mjs` already imports sibling `src/lib` modules the same way |

## Second opinion

Gate: plan. Model: Gemini (Antigravity). Conversation `b0914d08-1d5d-4226-b037-db5a63481a22`. Verdict: fix
first. No `denied_actions`. Note: the code for tasks 1-3 was written while the gate ran; the accepted findings
were applied on top before the plan was committed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `adminAreas.js` becomes a Node import with no guard; its header comment | Important | accepted: `scripts/node-imports.test.mjs` loads the build scripts in a child `node`; `frontend/CLAUDE.md` states the constraint. The `adminAreas.js` comment: rejected for now (lane I, #844, may touch the file; the comment's "keep in step" still holds, since the test enforces it) |
| 2 | The offline diff never exercises `SITE_URL` in item/list/feed output; normaliser unspecified | Important | accepted: a second diff with a fixture-seeded snapshot (76 routes, identical); the normaliser is in the plan |
| 3 | Validator and `LIVE_PATHS` wiring partly unguarded by tests | Important | accepted: `snapshotSchema.test.js` checks the stats and meta rejections and that `SNAPSHOTS` uses the shared functions; `useSnapshotThenLive.test.jsx` checks the stats URL |
| 4 | `isComicIssuesBody` in the entry chunk's module graph | Important | noted: named imports only, so Rollup drops it; `check-entry-chunk.mjs` output and the built pages are unchanged; `readSnapshot('comic-issues')` stays null (`SHAPES` has no such key) |
| 5 | `LIVE_PATHS` lookup without `hasOwn`; nightly.yml copy | Important | accepted: `livePath()` with `Object.hasOwn`; the `LIVE_PATHS` comment names nightly.yml (shell, cannot import) |
| 6 | Three more scripts carry a weaker entry guard | Important | accepted: `check-entry-chunk.mjs`, `doctor.mjs`, `sync-print-tokens.mjs` use `isEntryPoint` |
| 7 | Entry-point tests mutate `process.argv` | Minor | accepted: optional `entry` parameter, `// @vitest-environment node` |
| 8 | App.jsx guard regex skips multi-line `<Route>`; doc updates conditional | Minor | docs accepted (both updated); the regex: rejected, unchanged by this refactor and out of scope |
| 9 | Accept lacks `docs-index.py check`; the `SITE_URL` test passes if hard-coded | Minor | check accepted; the test: noted, the two values are equal by design, the test pins the link |
