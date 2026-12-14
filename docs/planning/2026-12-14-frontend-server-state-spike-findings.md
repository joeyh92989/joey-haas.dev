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

1. **(b) passes every gate the card set; (a) fails two.** Admin-chunk cost: 11.9 KB gzip
   for (a), over the 10 KB gate, against 1.0 KB for (b). Invariants: (a) needs a provider
   wrapper in every standalone page test and breaks fake-timer suites; (b) needs one
   global reset line. Both dedupe the shared read, keep the route-enter refetch contract,
   clear on sign-out and do not retry 401/403. (b) deleted more page plumbing (-141 lines
   against -148, with 76 fewer added). The tie-break (no new dependency) also points to (b).
2. **Mutations do not need a mutation abstraction yet.** In both ports the writes kept their
   own `withDeadline`, 409 and toast handling and only swapped "re-read and call the
   layout's setter" for `invalidate(key)`. The generic `useApiMutation` the epic names
   would add API without removing code; shared 409 parsing belongs to the twin stories.
3. **The cache must stay out of public chunks.** Public pages already have `useLiveRead` and
   `useSnapshotThenLive`; the cache is admin state (it is cleared on sign-out). It lives in
   its own module that no public page imports, and a guard should say so.
4. **A counts route is worth one endpoint.** On every admin route the layout downloads two
   full collections it does not render, plus the whole review deck for one number, over
   four round trips on a cold free-tier API.
5. **Moving files is cheap for the bundle and costly for the guards.** Output is identical,
   but four tests fail and four guards go blind. Guards first, then moves, and only when a
   story is already touching the file.

## Recommendation

- **Layer: option (b).** `lib/apiCache.js` with `useCachedRead`, `invalidate`, `setData`,
  `clearCache`, `HttpError`; reset in `src/test-setup.js`; admin code only. Public pages keep
  `useLiveRead` / `useSnapshotThenLive`. No `@tanstack/react-query`, no `useApiMutation`:
  writes call `invalidate` after they land.
- **Counts: add `GET /api/admin/counts`** returning `{closet_review, closet_untagged,
  intake: {shelf, closet}, submissions}`, computed by the same functions as the source routes
  and pinned equal to them by backend tests. The layout reads only that (via the cache, key
  `/api/admin/counts`); writes that move a count invalidate it. `/api/items` moves to Home
  and Jobs through `useCachedRead`, so other routes never load it. The five `Outlet`
  callbacks (`setClosetUntagged`, `setClosetReview`, `refreshIntakeCounts`, `refreshItems`,
  `setSubmissionsPending`) become `invalidate` calls and are deleted.
- **Layout, target tree:**

  ```
  src/
    pages/            route shells only: what App.jsx lazy-imports (chunk names stay)
    features/<area>/  hooks and sub-components extracted from a page of that area
      admin/          admin-only pieces; no public page may reach them
    components/       shared UI and every *Classes.js module (stay here: ADR 0011 scans)
    lib/              pure logic and shared hooks (apiCache.js is admin-only)
  ```

  Areas: `closet`, `shelf` (collection, comics, items, catalogue), `recs` (Discover, Radar,
  Play Next, Next), `item` (the public title page). Rules: a route file stays in `pages/` under
  its current name; a new extracted piece goes in `features/<area>/`; an existing
  `components/` file moves only when a story already edits it; class modules do not move.
  Import layers: `features/` may import `lib`, `components`, `content`; `lib` and
  `components` may not import `features`; `features/*/admin/**` and `lib/apiCache.js` are
  unreachable from `PUBLIC_CHUNKS` and `EAGER_PAGES`.
- **A shell around 200-350 lines per decomposed page** stays the epic's target.

## Implementation stories

In dependency order. Each is one PR and leaves `npm test`, `npm run lint`,
`npm run typecheck`, `knip`, the build and `check-entry-chunk.mjs` green.

1. **Frontend arch: share snapshot validators, `LIVE_PATHS` and route definitions between
   `scripts/` and `src/`.** Keeps **#990** unchanged; independent of everything below and can
   run any time. AC as written in #990.

2. **Frontend arch: guards that see `src/features/`.** Before any file moves. Extend
   `eslint.config.js` with the import-layer rules above; widen `adminCopyScan.test.js` and
   `adminFeedback.test.js` to `features/**`; add a `check-entry-chunk.test.mjs` case that no
   public or eager page reaches `features/*/admin/**` or `lib/apiCache.js` in the source walk.
   AC: a deliberately misplaced fixture file fails each widened guard (shown in the PR); no
   file moves in this PR; `frontend/CLAUDE.md` documents the tree and rules. New story.

3. **Frontend arch: `lib/apiCache.js`, the admin read cache.** The module from option (b),
   productionised: `// @ts-check`, unit tests for dedupe, last-subscriber abort, `staleMs`,
   `invalidate(prefix)`, `setData`, `clearCache`, a failed re-read keeping data, 401/403
   surfaced as `HttpError` with no retry; `beforeEach(clearCache)` in `src/test-setup.js`;
   a `frontend/CLAUDE.md` rule ("admin reads go through `useCachedRead`; public pages keep
   `useLiveRead`"). No adopters. AC: the module's tests pass and the built entry and public
   chunks do not contain it. New story (the layer half of **#992**). Fix what the prototype
   got wrong on a self-review: `getSnapshot` creates entries during render (move creation to
   `subscribe`); `clearCache()` drops entries that mounted subscribers still hold (bump a
   generation and re-subscribe, with a test); an aborted read leaves `pending` false and no
   data (treat it as not started, and re-read on the next subscribe).

4. **Frontend arch: `GET /api/admin/counts`.** Backend route (admin session required) returning
   the four counts from the same functions the source routes use, without building images,
   prices or the full rows. AC: backend tests pin each count equal to the matching field of
   `/api/closet/review`, `/api/closet/garments`, `/api/intake/counts`,
   `/api/submissions/count` on the same fixture; 401 when signed out; `smoke.sh` unaffected.
   New story.

5. **Frontend arch: `AdminLayout` reads counts, Home and Jobs read items.** The layout reads
   `/api/admin/counts` through the cache (re-read on entering Closet and the Add pages, as
   today), `clearCache()` on sign-out; Home and Jobs read `/api/items` themselves through
   `useCachedRead`; the `Outlet` callbacks stay as thin `invalidate` wrappers for now. AC: on
   a non-Home admin route the layout makes no `/api/items`, `/api/closet/garments` or
   `/api/closet/review` request (test); `AdminLayout.test.jsx`'s refetch-on-enter cases
   pass, rewritten for the new route; badges and Home figures unchanged. Depends on 3, 4.

6. **Frontend arch: retire the layout's `Outlet` callbacks.** The 8 callers (`AdminCloset`,
   `AdminClosetReview`, `AdminSubmissions`, `AdminCollection`, `AdminSitting`,
   `AdminNewBatch`, `AdminAdd`, `AddSection`) call `invalidate('/api/admin/counts')` or
   `invalidate('/api/items')` after a write; the five callbacks are deleted from the context.
   AC: a test per caller shows the badge or figure follows its write; `grep` finds no
   `setClosetUntagged|setClosetReview|refreshIntakeCounts|refreshItems|setSubmissionsPending`.
   Depends on 5.

7. **Frontend arch: closet pages share the garments read.** `AdminCloset`,
   `AdminClosetToday`, `AdminClosetProfile`, `GarmentCheck` and `lib/closetLaundry.js` read
   `/api/closet/garments` through `useCachedRead` (writes `invalidate` or `setData`). AC: one
   garments request when moving between these pages within `staleMs` (test); existing suites
   green without edits beyond fixtures. Depends on 3.

8. **Frontend arch: shelf pages share the items read.** `AdminCollection`, `AdminComics` and
   `PlayNext` read `/api/items` through `useCachedRead`; their `loadSeq` / `live` guards go.
   AC: as story 7, for `/api/items`. Depends on 3 (and 5 for the shared key).

9. **Frontend arch: one recommendations hook for Discover and Radar.**
   `features/recs/admin/useAdminRecommendations.js` on the cache, owning fetch, abort,
   generate, answer, 409 and drop for both pages. Refines **#991** (first AC). AC: both pages'
   suites green; the shared hook has its own tests including the `#955` `finally` race.
   Depends on 2, 3.

10. **Frontend arch: shared shelf actions for Collection and Comics.**
    `features/shelf/admin/useAdminShelfActions.js` (bulk visibility, refresh, redo, delete),
    with the comic refresh route kept (`#950`). Refines **#991** (second AC). Depends on 2, 8.

11. **Frontend arch: shared form diff and relink for the detail twins, one 409 parser.**
    `AdminItem` / `AdminComic` share diff and relink helpers; `AdminClosetReview` and
    `lib/closetLaundry.js` share one refusal parser. Refines **#991** (third AC). Depends on 2.

12. **Frontend arch: decompose `AdminCollection`.** Route shell in `pages/` around 200-350
    lines; state hook and sub-components in `features/shelf/`. AC: `wc -l` of the shell in
    range, suites green, chunk name unchanged. Depends on 10. Replaces part of **#992**.

13. **Frontend arch: decompose `AdminClosetToday`.** As 12, in `features/closet/`. Depends on 7.

14. **Frontend arch: decompose `AdminClosetWeek`.** As 12, in `features/closet/`. Depends on 7.

15. **Frontend arch: decompose `AdminItem`.** As 12, in `features/shelf/`. Depends on 11.

16. **Frontend arch: decompose the public `Item` page.** As 12, in `features/item/`; no cache
    (public), `useLiveRead` stays; the `Item` chunk name and `PUBLIC_CHUNKS` entry unchanged.
    Depends on 2.

17. **Frontend arch: decompose the public `Next` and `Shelf3D` pages.** As 16, `features/recs/`
    and the existing `components/shelf3d/`. Depends on 2.

18. **Frontend arch: re-measure and close out the remaining long pages.** After 9-17, re-count
    `AdminComics`, `AdminComic`, `PlayNext`, `AdminCatalogue`, `AdminComicVolume`; split any
    still over 700 lines as in 12, or record why not. Closes the rest of **#992**.

**Mapping:** #990 kept as story 1. #991 replaced by stories 9, 10 and 11. #992 replaced by
stories 3 and 5-8 (the shared-state half) and 12-18 (the decomposition half). Stories 2 and 4
are new. #989's own AC ("stories filed as sub-issues") is left to the epic flow: this spike
files nothing.

## Questions

None that need Joey: no paid service, external account or secret is involved.

## Second opinion

Gate: spike findings. Model: Gemini (`gemini-4-neon-high`, Antigravity). Conversation
`138e9d94-7b1b-4ffb-8fd5-4e32ba73b1d7`.

Second opinion: skipped (exit 3: a denied `Bash` command ended the headless turn with an
empty response). Not retried, per `second-opinion.md`; listed as a tooling defect in the run
summary. In its place Claude re-read the option (b) prototype against the findings; the three
defects it found are now acceptance criteria on story 3. The card gate's findings (above, in
the card) still shaped the experiments.
