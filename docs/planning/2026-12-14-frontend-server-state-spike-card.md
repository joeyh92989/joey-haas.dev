---
type: spike-card
status: done
issue: 989
epic: 962
kind: spike
mode: auto
---

# Spike card: shared server-state layer and feature-folder decomposition (#989)

## Question

Epic #962 wants one abortable, deadline-aware way to read and write the API, so that
`AdminLayout` and the admin pages stop double-fetching, badges stop going stale, and the
twelve 670-1,350-line pages can be split into route shells, hooks and sub-components.
Three decisions block the stories:

1. **Server-state layer:** (a) `@tanstack/react-query`, kept strictly inside lazy
   chunks, or (b) a small internal `useApiQuery` / `useApiMutation` with a keyed
   invalidation cache, built on `apiFetch`, `withDeadline` and `AbortController`?
2. **Badge counts:** a lightweight `GET /api/admin/counts`, or one cache that
   `AdminLayout` and the child pages share?
3. **Layout:** what feature-folder layout (`features/closet/`, `features/comics/`,
   `features/games/` …) and which chunk-boundary rules keep `check-entry-chunk.mjs` and
   its test green while pages move?

Facts checked before writing this card (origin/main at `2d624558`):

- 71 non-test files under `frontend/src` call `apiFetch` (72 match, counting `lib/api.js`
  itself); 49 of the 71 never mention a `signal`. Cancellation styles in those files: `let live = true` (18 files),
  `cancelled = true` (14), `new AbortController` (9), `withDeadline` (13), sequence
  counters (2), `useSnapshotThenLive` (4).
- `AdminLayout` is a lazy chunk (`App.jsx:34`). On sign-in it reads `/api/items`
  (every row), `/api/closet/garments` (every garment, for `counts.untagged`),
  `/api/closet/review` (the whole review deck, for `tiles.flagged`),
  `/api/intake/counts` and `/api/submissions/count`. The last two are already small
  count endpoints.
- The issue's "solely for badge counts" is only partly right. `/api/items` is not a
  badge: Home (`Admin.jsx:305`, `dashboardCounts`) and Jobs (`AdminJobs.jsx:28`,
  `recentChanges`) compute from every row. `closetUntagged` is a Home figure.
  Only `closetReview` feeds a rail badge. But the layout loads `/api/items` and
  `/api/closet/garments` on sign-in on **every** admin route, and `AdminCollection`,
  `AdminComics`, `PlayNext`, `AdminCloset`, `AdminClosetToday`,
  `AdminClosetProfile`, `GarmentCheck` and `closetLaundry` each read the same
  collections again.
- Public lazy pages that call the API: `Item`, `Next`, `ComicIssue`, `ComicVolume`,
  `ShelfList` (plus the eager `RootLayout`'s session check). Any shared layer they import
  lands in a chunk public visitors download.
- A read layer already exists: `lib/useLiveRead.js` (108 lines: `apiFetch` +
  `withDeadline(READ_DEADLINE_MS)` + abort on unmount/deps change + a promise-returning
  `retry()`), used by 7 pages, and `lib/useSnapshotThenLive.js` (in-flight dedupe by name,
  ref-counted abort), with `lib/useRefreshAfterWrite.js` for re-read-after-write. Option (b)
  is therefore "grow `useLiveRead` a keyed cache", not a third abstraction.

## Approach

All throwaway, in a scratch copy of `frontend/` with its own `npm ci` under the session
scratchpad (never pushed, never symlinked to the worktree's `node_modules`). Between
measurements run `vite build` plus `node scripts/check-entry-chunk.mjs`; the full
`npm run build` only for the baseline and the final pick.

Scope decided up front: **the shared cache is admin-first.** Public pages keep
`useLiveRead` / `useSnapshotThenLive` as their API; the spike measures what a public page
would pay if `useLiveRead` itself grew the cache, but no public page gets a provider.

1. **Baseline:** record raw and gzip sizes of the entry chunk, `AdminLayout`, `Admin`,
   `AdminCloset`, `AdminJobs`, `Item` and `Next` chunks.
2. **Option (a), 35 min cap:** install `@tanstack/react-query`; `QueryClientProvider` in
   `AdminLayout`; port the layout's five reads and `AdminCloset`'s garments read to
   `useQuery`, and one write (`AdminCloset`'s Tag now or wash) to `useMutation` that
   invalidates the garments key so Home's untagged figure follows without an `Outlet`
   setter. Rebuild; grep every chunk for a react-query marker string (the entry check has
   none), record which chunk it lands in and its gzip cost.
3. **Option (b), 35 min cap:** a `// @ts-check` `lib/apiCache.js` (keyed store:
   subscribe, in-flight dedupe, `staleMs`, `invalidate(prefix)`, `clear()`) behind a
   `useLiveRead(path, deps, {key, staleMs})` option, plus a small `useApiMutation`; same
   ports and same write. Rebuild and record the same numbers, including the `Item` chunk
   (which imports `useLiveRead`).
4. **Invariants, both options:** cache cleared on confirmed sign-out; no retry on 401/403
   (the pages' `SESSION_ENDED` path stays); `AdminLayout.test.jsx`'s exact route-enter
   refetch counts (Home/Jobs, Closet, Add) still hold or the change is named. Run
   `AdminLayout`, `Admin`, `AdminCloset` and `AdminJobs` tests and record what each
   option breaks: a provider wrapper per standalone page test for (a), an `afterEach`
   `clear()` for (b).
5. **Counts:** no local admin data exists (no snapshot, no fixtures for garments/review),
   so judge by the handlers' query work and by which reads the shell itself renders:
   separate the shell badges (`closetReview`, intake, submissions) from Home/Jobs reads
   (`items`, `closetUntagged`). The public snapshot's `items.json` gives a lower bound for
   `/api/items`.
6. **Layout, 20 min:** move one admin page with its closet-only components and a
   `*Classes.js` module into `src/features/closet/`, plus check how a public page move
   would be seen; run full `npm test`, `npm run lint`, `npm run typecheck`, `knip`, the
   build and `check-entry-chunk`. List both the guards that fail and the guards that go
   **silently** blind (directory-scoped scans).

## What result answers it

- **Layer, numeric gates:** 0 B added to the entry chunk and to every public chunk that
  does not opt in; admin-chunk cost recorded in gzip bytes; both pass the four
  invariants. Then (a) wins only if its admin-chunk cost is at most 10 KB gzip **and** its
  port deletes more page plumbing than (b)'s; (b) wins if it meets the invariants in
  under ~200 lines including tests' needs. A tie goes to the option with no new
  dependency.
- **Counts:** add `/api/admin/counts` only for shell badges whose current source is a
  heavy route; Home/Jobs reads move to Home/Jobs.
- **Layout:** a written target tree and the list of guards (failing and silently blind)
  to change before the first move, proven by one move that leaves every guard green.
- **Stories:** an ordered list of one-PR stories for the epic, saying which of #990,
  #991 and #992 each refines or replaces.

## Timebox

2 hours of work: 35 min per option, 20 min for the move, the rest for counts, findings
and stories. An option that is not ported in its cap is recorded as a cost finding.

## Second opinion

Gate: spike card. Model: Gemini (`gemini-4-neon-high`, Antigravity). Conversation
`674c6a00-075d-40cd-a045-9e51d74810ac`. Verdict: **fix first**. No `denied_actions`
reported. Every claim below was checked against the files before its disposition.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Provider in `AdminLayout` cannot serve public `Item`; public caller list incomplete; entry check has no react-query marker | Critical | **accepted:** layer scoped admin-first up front; public callers listed (`ComicIssue`, `ComicVolume`, `ShelfList` added); every chunk grepped for a react-query marker |
| 2 | No mutation or invalidation is prototyped | Critical | **accepted:** both options port one write that invalidates the garments key |
| 3 | Sign-out purge, 401/403 no-retry, test isolation missing | Critical | **accepted:** step 4 makes them invariants for both options |
| 4 | Step 5 runs too few guards; directory-scoped scans go silently blind after a move | Critical | **accepted:** full `npm test`, lint, typecheck, knip; list silent exclusions as well as failures (verified: `adminCopyScan.test.js` scans `['pages','components']`, eslint layer rules cover only `src/lib` and `src/components`) |
| 5 | Counts cannot be measured locally; Home/Jobs reads should leave the layout | Important | **accepted:** step 5 judges by handler work and by what the shell renders |
| 6 | Option (b) ignores `useLiveRead` / `useSnapshotThenLive` | Important | **accepted:** (b) is now "grow `useLiveRead` a keyed cache" |
| 7 | Decision rule not numeric and pre-decides (b) | Important | **accepted:** numeric gates and a stated tie-break |
| 8 | Route-enter refetch counts and five `Outlet` callbacks not accounted for | Important | **accepted:** part of step 4's invariants |
| 9 | Timebox too tight and asymmetric | Important | **accepted:** symmetric 35 min caps, `vite build` between measurements |
| 10 | 72 includes `api.js`; scratch `node_modules`; moved page is not one of the twelve | Minor | **accepted:** count corrected to 71; scratch copy has its own `npm ci`; the move tests guards, not a god page, which is enough for the question |
