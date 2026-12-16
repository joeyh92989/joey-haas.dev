---
type: spike-findings
status: done
issue: 989
epic: 962
kind: spike
mode: auto
---

# Spike findings: shared server-state layer and feature-folder decomposition (#989)

Card: [2026-12-14-frontend-server-state-spike-card.md](2026-12-14-frontend-server-state-spike-card.md).
All code below was throwaway, built in a scratch copy of `frontend/` (origin/main `2d624558`)
with its own `npm ci`, three local branches (`opt-a`, `opt-b`, `move`), never pushed.

## What happened

### Baseline

`VITE_DAILY_SALT=local npm run build`, then `node scripts/check-entry-chunk.mjs` (passes).
Sizes measured with `wc -c` and `gzip -9c | wc -c` on `dist/assets/*.js`:

| Chunk | Raw bytes | Gzip bytes |
|---|---:|---:|
| entry `index-*.js` | 332,603 | 106,608 |
| `AdminLayout` | 14,194 | 5,025 |
| `AdminCloset` | 11,595 | 4,076 |
| `Item` (public) | 32,546 | 11,062 |
| `Next` (public) | 25,525 | 8,653 |
| all JS | 2,991,439 | |

With the layout mounted at `/admin/closet`, a probe test (layout + `AdminCloset`, stubbed
`fetch`) counted **2** reads of `/api/closet/garments`: one for the layout's untagged figure,
one for the page.

### Option (a): `@tanstack/react-query` 5.108.7

Port: `lib/adminQueries.js` (49 lines: client factory, `readJson(path)` on `withDeadline`
with `READ_DEADLINE_MS`, no retry on 401/403, `staleTime` 30 s), `AdminLayout`'s items,
garments and review reads to `useQuery`, route-enter refetches as `invalidateQueries`,
`client.clear()` on sign-out, and `AdminCloset`'s read to `useQuery` with Tag now / wash
re-reads as `invalidateQueries` and the hamper's optimistic edit as `setQueryData`.
Diff: 4 files, +121 / -148, plus the module.

| Measure | Result |
|---|---|
| Entry chunk | 332,645 raw / 106,619 gz (+42 raw: one more lazy chunk name in Vite's preload map; no react-query code, `QueryClient` grep finds it only in the new chunk) |
| New shared chunk (`adminQueries-*.js`, react-query + module) | **39,013 raw / 11,860 gz** |
| All JS | +38,633 raw |
| `check-entry-chunk.mjs` | passes (it has no react-query marker, so this proves only the old rules) |
| Garments reads at `/admin/closet` | 1 |
| `AdminLayout` / `Admin` / `AdminJobs` tests | 22/22, 23/23, 25/25, **after** a fix: the first port rendered `QueryClientProvider` inside the same component that called `useQuery`, and all 111 tests failed with "No QueryClient set". The provider has to sit in a wrapper above the layout. |
| `AdminCloset` tests (41) | 0 pass standalone; with a provider wrapper added to both render sites, 33 pass; the 8 "a slow Tag now" tests (`vi.useFakeTimers()`) still fail, and `shouldAdvanceTime: true` does not fix them. Each fake-timer suite of an adopting page needs rework. |

Stopped at the 35 minute cap with those 8 failing.

**Follow-up after the second opinion (20 minute box, 12:46 to 12:47 by the clock).** Finding 4
said the fake-timer failures were never diagnosed. Re-run in the scratch copy:

| Change | `AdminCloset` tests |
|---|---|
| test `QueryClient` with `retry: false` and `gcTime: Infinity` | 33/41: still the same 8 failing |
| plus `notifyManager.setScheduler(queueMicrotask)` (react-query batches its notifications on `setTimeout(0)`, which a fake clock never runs) | **41/41** |
| scheduler line kept, test client back to the production retry policy | 40/41 (the follow-up-read-fails case waits on a retry) |

So the claim "each fake-timer suite needs rework" was wrong. The real test cost of (a) is
three fixed pieces: the scheduler line once in `src/test-setup.js`, a test client with
`retry: false`, and a provider wrapper (one shared `renderWithAdminClient` helper) in each
standalone admin page test whose page adopts. With them, (a) also runs 111/111 across the
four suites.

### Option (b): keyed cache beside `useLiveRead`

Port: `lib/apiCache.js` (166 lines formatted, `// @ts-check`): a module-level `Map` of
entries, `useCachedRead(path, {key, staleMs})` built on `useSyncExternalStore` returning
`useLiveRead`'s shape (`data`, `live`, `failed`, `retry`) plus `error`, in-flight dedupe,
abort when the last subscriber leaves, `invalidate(prefix)`, `setData(key, fn)`,
`clearCache()`, and `HttpError` carrying the status. No automatic retries. Same ports as (a).
Diff: 3 files, +45 / -141, plus the module and one test-setup line.

| Measure | Result |
|---|---|
| Entry chunk | 332,641 raw / 106,613 gz (+38 raw, same preload-map reason; no cache code) |
| New shared chunk (`apiCache-*.js`) | **1,941 raw / 984 gz** |
| All JS | +1,229 raw |
| `check-entry-chunk.mjs` | passes |
| Garments reads at `/admin/closet` | 1 |
| `AdminLayout` / `Admin` / `AdminCloset` / `AdminJobs` tests | **111/111**, fake-timer suites included, with one `beforeEach(() => clearCache())` in `src/test-setup.js` and no change to any test file. Without the reset, 18 of 41 `AdminCloset` tests fail: the cache leaks between tests, so the reset is mandatory, but it is one line for the whole suite. |
| `AdminLayout.test.jsx` route-enter refetch counts (Home/Jobs, Closet) | hold in both options |

Neither port wired a public page. Folding the cache into `useLiveRead` itself would put about
1 KB gzip into every public chunk that reads through it (`Item`, `ComicIssue`,
`ComicVolume`, `ShelfList`); react-query in the same position would be about 11.9 KB gzip.

### Badge counts

No local admin data exists (no snapshot, no fixtures for garments or review), so this is
judged by the handlers and by what the shell renders.

- The shell itself renders three things: the Closet area badge (`closetReview`, from
  `tiles.flagged` of `GET /api/closet/review`), the Add pages' badges (`/api/intake/counts`)
  and the Submissions badge (`/api/submissions/count`). The last two are already count
  routes.
- `items` and `closetUntagged` are **not** badges: Home (`Admin.jsx:305`,
  `dashboardCounts`) and Jobs (`AdminJobs.jsx:28`, `recentChanges`) compute from them. The
  issue's "solely for badge counts" is wrong on that point, but the waste is real: the
  layout loads both on sign-in on all 29 admin routes.
- Handler work: `GET /api/items` (`backend/items.py` `list_items` + `_mark_excluded`) reads
  every item, then holds, read marks, runs, pick events and journals. `GET /api/closet/garments`
  (`closet_routes.py:816`) reads every garment, images, prices, 12-month wears, last worn and
  dirty state. `GET /api/closet/review` (`closet_review_routes.py:255`) builds the whole
  review deck with images, opinions, dirty state and prices. The public snapshot's
  `items.json` (122 public rows) is 112,257 raw / 14,485 gz bytes, a lower bound for the
  admin `/api/items`, which also carries hidden rows.

### Feature-folder move

Moved `AdminCloset.jsx` and its test, `GarmentTile.jsx`, `GarmentTable.jsx` and
`closetClasses.js` into `src/features/closet/` with a script rewriting relative imports.
`closetClasses.js` alone has about 30 importers, so 5 moved files touched 45.

- **Build output did not change:** the entry (`index-BKgi93Rf.js`) and `AdminCloset`
  (`AdminCloset-q3P5FSuJ.js`) chunk hashes are byte-identical to the baseline, because Vite
  names chunks by file basename and `PUBLIC_CHUNKS` keys on those names.
- `npm run lint`, `npm run typecheck`, `knip`, the build and `check-entry-chunk.mjs`: pass.
- **Fail loudly** (path-keyed): `check-entry-chunk.test.mjs` (class modules are read only from
  `components/{,ui}`), `classCollisions.test.js` (`import.meta.glob('./components/**/*Classes.js')`),
  `classSpacing.test.js` (per-file baseline keyed by path:
  `features/closet/closetClasses.js: 40 > 0`), `closetStyle.test.js` (named paths).
- **Go silently blind** (directory-scoped scans that simply stop seeing a moved file):
  `adminCopyScan.test.js` (`DIRS = ['pages', 'components']`, baseline keyed by path),
  `adminFeedback.test.js` (`pages/Admin*.jsx`, `components/` and `components/intake/`),
  the `eslint.config.js` import-layer rules (only `src/lib/**` and `src/components/**`; a
  file under `src/features/` may import `pages/` or `layouts/`), and `designConsistency.test.js`'s
  named eager-file lists.
- The other 11 failing files in that run were scratch-copy artefacts (the copy had no
  `backend/`, `render.yaml` or root `README.md`, which some tests read), not the move.

## What it shows

1. **The fake-timer argument against (a) did not hold up; the deciding evidence is how much
   (b) has to grow.** After the follow-up both options pass 111/111 and both dedupe the shared
   read (2 requests down to 1). The second opinion then listed what a production cache needs
   that the 166-line prototype lacks, and the code confirms each one: a fixed writer
   inventory per key (finding 1), a newer read beating an older in-flight one on
   `invalidate()` (2), an imperative read for non-React callers such as
   `lib/closetLaundry.js` `loadHamperIds` and `AdminClosetProfile`'s `piecesInWash()` (2),
   an awaitable re-read for writers that hold `busy` until fresh data lands (2), eviction
   for parameterised keys (2), and a purge on a mid-session 401/403 (10). React-query 5
   already has each one: `invalidateQueries` cancels an in-flight refetch
   (`cancelRefetch` defaults to true) and resolves once the re-read lands; there are
   `fetchQuery` / `ensureQueryData` for imperative reads, `gcTime` for eviction, and
   `QueryCache` `onError` for the 401 purge. Built by hand in (b), that is about the size of
   query-core, and nobody else would maintain it.
2. **The card's size gate fails (a) by 1.9 KB, and I am overriding it.** The gate (at most
   10 KB gzip in the admin chunk) was set when (b) was expected to stay near 200 lines. (a)
   costs 11,860 B gzip in a lazy chunk that only the signed-in owner downloads, and 0 B in
   the entry and every public chunk. Against that, (b) would mean several hundred lines of
   custom concurrency code. The card's tie-break ("no new dependency") only applied to a
   tie, and this is not one.
3. **Mutations stay hand-written.** In both ports the writes kept their own `withDeadline`,
   409 and toast handling and only replaced "re-read and call the layout's setter" with an
   invalidation. `useMutation` adds nothing there yet; 409 wording goes through
   `errorMessage` (finding 7).
4. **The cache must stay out of public chunks.** It holds admin data, is cleared on sign-out
   and on 401/403, and is not needed by public pages, which keep `useLiveRead` /
   `useSnapshotThenLive`. Today `check-entry-chunk.mjs` has no react-query marker, so a
   built-chunk guard is needed as well as the source walk.
5. **One combined counts route is the wrong cut (finding 5).** `/api/intake/counts` and
   `/api/submissions/count` are already cheap. Folding them in would re-run the closet
   review deck on every intake or submissions invalidation, and one failing query would
   drop every badge. Only the closet numbers are expensive: `flagged` needs the deck (`_load`
   / `_deck`, trapped inside `create_closet_review_router`'s closure at
   `backend/closet_review_routes.py:192`) and `untagged` comes from the full garment list.
6. **Moving files is cheap for the bundle and costly for the guards.** The build output is
   byte-identical, but four tests fail loudly and several guards go blind. `adminCopyScan`
   reads one directory level and only `^Admin…\.jsx` names, so an extracted
   `features/shelf/admin/CollectionTable.jsx` would be invisible even after widening the
   directory list. `adminFeedback` runs its status/elapsed/`window.confirm` checks on
   `pages/` only. `designConsistency.test.js` pins `pages/Next.jsx` in `H1_ALLOWED`.

## Recommendation

- **Layer: `@tanstack/react-query` 5, admin code only.** One `QueryClient` made in a small
  wrapper above `AdminLayout` (the provider must sit above the component that calls
  `useQuery`; the first port's mistake). `lib/adminQueries.js` holds the client factory,
  `readJson(path)` on `withDeadline(READ_DEADLINE_MS)`, the key table, and
  `readCached(client, key)` (a `fetchQuery` wrapper) for imperative callers such as
  `closetLaundry`. Policy: no retry on 401/403. `QueryCache` `onError` clears the client and
  sends the session-ended path on a 401/403. `client.clear()` runs on sign-out. Writes
  `await client.invalidateQueries(...)` before they clear `busy`.
- **`staleTime: 0` per key until its writers are all wired.** A key gets a non-zero
  `staleTime` only in the PR that makes every writer in the inventory below invalidate it.
  Until then every mount revalidates, which keeps today's freshness and the route-enter
  refetch contract (`AdminLayout.jsx:211-224`).
- **Writer inventory** (from `grep` of `method: 'POST'|'PATCH'|'PUT'|'DELETE'` callers at
  `2d624558`; files that build the path in a variable are marked †, and each adoption story
  re-greps):

  | Key | Writers that must invalidate it |
  |---|---|
  | `/api/items` | `AdminCollection` (edit, bulk, bulk-delete, visibility, redo), `AdminComics` (follow, visibility, redo, delete), `AdminItem` (PATCH, status, playthroughs, refresh-metadata, never, delete), `AdminComic` (PATCH, refresh, wall, relink), `lib/statusMoves.js`, `RateAFew`, `WrapUpSheet`, `PlayJournal` and `Admin.jsx` (sessions), `intake/DoneStep` (visibility), `AddSection` (`/api/intake/add`), `AdminSitting` (commit), `AdminDiscover` (own/want answer †), `EditionLinkPicker` †, `lib/comicEdits.js` †, `lib/volumeEdits.js` †, `AdminPullList` (follow) |
  | `/api/closet/garments` | `AdminCloset` (tag), `AdminClosetToday` (garment PATCH) and `AdminClosetWeek` (`/api/closet/feedback`: answer and undo change `temperature_flags`; also Today's answers), `AdminClosetProfile` (profile save), `AdminGarment` (PATCH, hamper, DELETE), `intake/GarmentCheck` (PATCH, tag), `lib/closetLaundry.js` (hamper, laundry, undo), `lib/intakeRemove.js` (garment DELETE), `AdminClosetReview` (pack, sell, donate, unpack, undo †), `Admin.jsx` and `WeekDayDetails` (`/api/closet/wore`: wears), `GarmentProductPanel` † (price), `AddSection` and `AdminSitting` (closet commits) |
  | `/api/closet/counts` (new) | every garments writer above, plus the nightly (so the key is re-read on entering the Closet area, as today) |
  | `/api/intake/counts` | `AddSection`, `AdminSitting`, `AdminNewBatch`, `AdminAdd`, intake step components (`CheckStep`, `DetailsStep`, `LinkCheck`, `SeedCheck`, `ShootStep`), `lib/intakeRemove.js`, `lib/useReadNext.js` |
  | `/api/submissions/count` | `AdminSubmissions` (decide), which also keeps its mount-time re-read |

- **Counts: no `/api/admin/counts`.** Add only `GET /api/closet/counts` →
  `{flagged, untagged}`: move `_load` / `_deck` out of the router closure into a module
  function shared with `GET /api/closet/review`, and count `untagged` in SQL. The layout reads
  three independent cached keys (closet counts, intake counts, submissions count), so one
  failure costs one badge. Home reads `/api/closet/counts` and `/api/items` itself.
  `items`, `closetUntagged` and `closetReview` leave the `Outlet` context, and the five
  callbacks become invalidations.
- **Deploy order.** The frontend story that switches the layout to `/api/closet/counts` merges
  only after the backend story is live in production (`GET /api/version` reports it). Roll
  back the frontend first, then the backend.
- **409 wording.** Extend `errorMessage` in `lib/api.js` with an optional
  `conflictFallback` next to `ownConflicts`, and move the hand-rolled 409 parsers
  (`closetLaundry`, `AdminClosetReview`, `AdminItem`, `AdminComic`, `AdminCollection`,
  `AdminDiscover`) onto it. No second refusal helper.
- **Layout, target tree:**

  ```
  src/
    pages/            route shells only: what App.jsx lazy-imports (chunk names stay)
    features/<area>/  hooks and sub-components extracted from a page of that area
      admin/          admin-only pieces; no public or eager page may reach them
    components/       shared UI and every *Classes.js module (ADR 0011 scans stay)
      intake/, shelf3d/   grandfathered feature folders: they stay, new work may extend them
    lib/              pure logic and shared hooks
  ```

  Areas: `closet`, `shelf` (collection, comics, items and the public title page),
  `recs` (Discover, Radar, Play Next, Next), `intake`, `lists`, `site` (Home, Jobs,
  analytics, submissions). Rules: a route file stays in `pages/` under its name; a new
  extracted piece goes in `features/<area>/` (or extends a grandfathered folder of the same
  area); an existing file moves only when a story already edits it; class modules do not
  move. Import layers: `features/` may import `lib`, `components`, `content`; `lib` and
  `components` may not import `features`; `features/*/admin/**`, `lib/adminQueries.js` and
  `@tanstack/react-query` are unreachable from `PUBLIC_CHUNKS` and `EAGER_PAGES`.
- **Shell target:** about 200-350 lines per decomposed route file.

## Implementation stories

In dependency order. Each is one PR and leaves `npm test`, `npm run lint`,
`npm run typecheck`, `knip`, the build and `check-entry-chunk.mjs` green.

1. **Frontend arch: share snapshot validators, `LIVE_PATHS` and route definitions between
   `scripts/` and `src/`.** Keeps **#990** unchanged; independent; any time. AC as in #990.

2. **Frontend arch: guards that see `src/features/`.** No file moves. `eslint.config.js` gets
   the import-layer rules above. `adminCopyScan.test.js` walks `features/**` recursively with
   no `^Admin` name filter there (a fixture named `CollectionTable.jsx` under
   `features/x/admin/` must fail). `adminFeedback.test.js` runs its full `feedbackGaps` and
   `window.confirm` checks on `features/*/admin/**`. `check-entry-chunk.mjs` gains a
   react-query marker string, failing if it appears in the entry or a `PUBLIC_CHUNKS`
   chunk. `check-entry-chunk.test.mjs` adds the source-walk ban, and its class-module scan and
   `classCollisions.test.js`'s glob widen to `features/**`. `frontend/CLAUDE.md` documents the
   tree, the rules and the path-keyed lists a move must update (`classSpacing` baseline,
   `closetStyle`, `designConsistency` `H1_ALLOWED` and eager lists, `adminCopyBaseline.json`).
   AC: each widened guard fails on a planted fixture (shown in the PR, then removed). New.

3. **Frontend arch: the admin query client.** Add `@tanstack/react-query` 5. Add
   `lib/adminQueries.js` (`// @ts-check`: client factory, `readJson`, `readCached`, key table,
   no retry on 401/403, `QueryCache` `onError` purge on 401/403, `staleTime: 0` default), an
   `AdminQueryRoot` wrapper above `AdminLayout` in `App.jsx`, `client.clear()` on sign-out, the
   scheduler line in `src/test-setup.js`, and a `renderWithAdminClient` test helper with
   `retry: false`. No page adopts yet. AC: unit tests for the 401/403 purge and no-retry, and
   for sign-out clearing; the built entry and public chunks carry no react-query marker
   (story 2's guard); admin chunk cost recorded in the PR. Depends on 2. The layer half of
   **#992**.

4. **Frontend arch: one 409 wording through `errorMessage`.** Add `conflictFallback` and
   migrate the six hand-rolled 409 parsers. AC: each page's existing 409 test keeps its words;
   `grep` finds no other `status === 409` body parser. Refines **#991** (the closet part of
   its third AC). Independent.

5. **Frontend arch: `GET /api/closet/counts`.** Backend: `_load` / `_deck` move to a module
   function used by `/api/closet/review` and the new route; `untagged` is a SQL count;
   admin session required. AC: backend tests pin `flagged` equal to `/api/closet/review`'s
   `tiles.flagged`, and `untagged` equal to `/api/closet/garments`' `counts.untagged`, on one
   fixture; 401 signed out; `/api/closet/review`'s own tests unchanged. New.

6. **Frontend arch: `AdminLayout` and Home on the query client.** Only after story 5 is live in
   production (`GET /api/version`); roll back this one first. The layout reads
   `/api/closet/counts`, `/api/intake/counts` and `/api/submissions/count` as three keys
   (re-read on entering Closet and the Add pages, as today). Home reads `/api/closet/counts`
   and `/api/items`, and Jobs reads `/api/items`, all `staleTime: 0`. `items`,
   `closetUntagged` and `closetReview` leave the `Outlet` context; the five callbacks
   remain as thin invalidation wrappers. AC: on a non-Home admin route no `/api/items`,
   `/api/closet/garments` or `/api/closet/review` request (test); `AdminLayout.test.jsx`'s
   `Outlet` and refetch-on-enter cases rewritten and passing; badges and Home figures
   unchanged. Depends on 3, 5.

7. **Frontend arch: retire the layout's `Outlet` callbacks.** The 8 callers (`AdminCloset`,
   `AdminClosetReview`, `AdminSubmissions`, `AdminCollection`, `AdminSitting`,
   `AdminNewBatch`, `AdminAdd`, `AddSection`) invalidate the matching count key or
   `/api/items` and await it; `AdminSubmissions` keeps its mount-time re-read. AC: a test per
   caller shows the badge or figure following its write; `grep` finds none of the five
   callback names. Depends on 6.

8. **Frontend arch: closet pages share the garments read.** `AdminCloset`, `AdminClosetToday`,
   `AdminClosetProfile`, `AdminGarment`, `GarmentCheck` read through `useQuery`;
   `closetLaundry.loadHamperIds` and `piecesInWash()` use `readCached`. Every garments writer
   in the inventory invalidates `/api/closet/garments` and `/api/closet/counts`; only then
   does the key get `staleTime` 30 s. AC: one garments request moving between these pages
   (test); a delete in `AdminGarment` is absent on return to the Closet (test); existing
   suites green, wrapped in `renderWithAdminClient`. Depends on 3, 7.

9. **Frontend arch: shelf pages share the items read.** `AdminCollection`, `AdminComics`,
   `PlayNext` read `/api/items` through `useQuery`; every items writer in the inventory
   invalidates it; then `staleTime` 30 s. AC as story 8, plus: `PlayNext`'s `round` re-reads
   items with `/api/picker/continuing` and `/api/picker/skipped-today` after pin and Never
   (test); `AdminCollection` keeps its 401 `unauthorized` state and awaits the re-read before
   clearing `saving`. Depends on 3, 6.

10. **Frontend arch: one recommendations hook for Discover and Radar.**
    `features/recs/admin/useAdminRecommendations.js` on the query client: fetch, abort,
    generate, answer, 409, drop. Refines **#991** (first AC). AC: both suites green; the hook's
    own tests include the `#955` `finally` race. Depends on 2, 3.

11. **Frontend arch: shared shelf actions for Collection and Comics.**
    `features/shelf/admin/useAdminShelfActions.js` (bulk visibility, refresh, redo, delete),
    keeping the comic refresh route (`#950`). Refines **#991** (second AC). Depends on 2, 9.

12. **Frontend arch: shared form diff and relink for the detail twins.** `AdminItem` and
    `AdminComic` share diff and relink helpers in `features/shelf/admin/`. Refines **#991**
    (third AC, form half). Depends on 2, 4.

13. **Frontend arch: decompose `AdminCollection`.** Shell in `pages/` at 200-350 lines; hook
    and sub-components in `features/shelf/admin/`. AC: `wc -l` in range; suites green; chunk
    name unchanged. Depends on 11. Part of **#992**.

14. **Frontend arch: decompose `AdminClosetToday`.** As 13, in `features/closet/admin/`.
    Depends on 8.

15. **Frontend arch: decompose `AdminClosetWeek`.** As 13, in `features/closet/admin/`.
    Depends on 8.

16. **Frontend arch: decompose `AdminItem`.** As 13, in `features/shelf/admin/`. Depends on 12.

17. **Frontend arch: decompose the public `Item` page.** As 13, in `features/shelf/`; no query
    client (public), `useLiveRead` stays; `Item` chunk name and `PUBLIC_CHUNKS` entry unchanged.
    Depends on 2.

18. **Frontend arch: decompose the public `Next` page.** As 17, in `features/recs/`; update
    `designConsistency.test.js` `H1_ALLOWED` if the `<h1>` moves. Depends on 2.

19. **Frontend arch: decompose the public `Shelf3D` page.** As 17, extending the grandfathered
    `components/shelf3d/`. Depends on 2.

20. **Frontend arch: decompose `AdminComics`.** As 13, `features/shelf/admin/`; re-measure first,
    since story 11 shrinks it, and close with a recorded reason if it is already under 700 lines.
    Depends on 11.

21. **Frontend arch: decompose `AdminComic`.** As 20. Depends on 12.

22. **Frontend arch: decompose `PlayNext`.** As 13, `features/recs/admin/`. Depends on 9.

23. **Frontend arch: decompose `AdminCatalogue`.** As 13, `features/shelf/admin/`. Depends on 2.

24. **Frontend arch: decompose `AdminComicVolume`.** As 13, `features/shelf/admin/`. Depends on 2.

**Mapping:** #990 is kept as story 1. #991 is replaced by stories 4, 10, 11 and 12. #992 is
replaced by stories 3 and 6-9 (shared state) and 13-24 (one page per PR). Stories 2 and 5 are
new. This spike files nothing.

## Questions

None that need Joey: no paid service, external account or secret is involved. One decision
to review: the layer is react-query, which reverses this doc's first draft and overrides the
card's 10 KB gate (see What it shows, 1 and 2).

## Second opinion

Gate: spike findings. Model: Gemini (`gemini-4-neon-high`, Antigravity). The first call
(`138e9d94-7b1b-4ffb-8fd5-4e32ba73b1d7`) failed with exit 3 (a denied `Bash` command ended the
headless turn), which is a tooling defect. The coordinator's rerun succeeded: conversation
`66e8a284-c9b9-4e22-9478-73c986f0367a`, verdict **fix first**. Claude checked every claim
against the code before disposing of it.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | Cached `/api/items` and `/api/closet/garments` would go stale: many writers (`AdminGarment`, `AdminClosetReview`, `Admin.jsx`, `AdminItem`, `AdminComic`, `AdminDiscover`, `AdminSitting`, `AddSection`) were not in the stories | **accepted:** writer inventory per key in the recommendation; `staleTime: 0` until every writer of a key invalidates it; stories 8 and 9 wire the writers before raising it |
| 2 | Critical | The cache design missed imperative callers (`closetLaundry.loadHamperIds`, `piecesInWash`), sequencing on `invalidate()`, awaitable re-reads and eviction | **accepted:** verified (`closetLaundry.js:1-4`, `AdminClosetProfile.jsx:119,128`). These are what moved the layer to react-query (`fetchQuery` as `readCached`, `cancelRefetch`, awaited `invalidateQueries`, `gcTime`) |
| 3 | Critical | Story 2 leaves guards blind: `adminCopyScan` is non-recursive with a `^Admin` filter; `adminFeedback` checks pages only; no built-chunk marker; `H1_ALLOWED` pins `pages/Next.jsx` | **accepted:** story 2 rewritten with recursive scans, no name filter under `features/`, full feedback checks, a built-chunk marker, and the path-keyed lists documented |
| 4 | Important | The react-query rejection rested on an undiagnosed fake-timer failure; the 10 KB gate pre-excluded it; (b) broke the card's "not a third abstraction" rule | **accepted:** tested in a 20 minute box. `retry: false` alone left 8 failing; adding `notifyManager.setScheduler(queueMicrotask)` gave 41/41. With the fake-timer reason gone and findings 1, 2 and 10 growing (b), the recommendation is now react-query, with the gate override stated |
| 5 | Important | `/api/admin/counts` still runs the review deck and couples four subsystems; `closet_untagged` is not a shell badge; `_deck` is trapped in a closure | **accepted:** combined route cut; only `GET /api/closet/counts` with `_load`/`_deck` extracted and a SQL `untagged`; intake and submissions counts stay separate keys |
| 6 | Important | Stories 5 and 6 broke Home/Jobs freshness, the `Outlet` contract, `AdminLayout.test.jsx` assertions and `AdminSubmissions`' mount refresh | **accepted:** `staleTime: 0` for Home/Jobs items; story 6 removes `items`/`closetUntagged`/`closetReview` from context and rewrites those tests; story 7 keeps the mount-time re-read |
| 7 | Important | A new 409 parser duplicated `errorMessage(…, {ownConflicts: true})` | **accepted:** story 4 extends `errorMessage` with `conflictFallback` and migrates all six parsers |
| 8 | Important | Stories 17 and 18 were not one PR each; `Shelf3D` contradicted the tree; areas missed `intake`, `lists`, `site` | **accepted:** one page per story (18-24); `components/shelf3d/` and `components/intake/` named grandfathered; `item` folded into `shelf`; `intake`, `lists`, `site` added |
| 9 | Minor | Story 8 understated `PlayNext`'s `round` and `AdminCollection`'s 401 state and await-before-clear | **accepted:** AC added to story 9 |
| 10 | Minor | No purge on a mid-session 401/403; no deploy-order gate for the counts switch | **accepted:** `QueryCache` `onError` purge in story 3; story 6 waits for story 5 live, with rollback order |

Also kept from the first draft: three defects in the option (b) prototype found on Claude's
self-review (entry creation during render, `clearCache` orphaning subscribers, an aborted read
left with no data). They no longer become stories, because (b) is not chosen.
