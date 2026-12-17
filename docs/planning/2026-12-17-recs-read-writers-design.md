---
type: plan
status: done
pr: 1229
issue: 1207
epic: 962
kind: feature
mode: auto
---

# Recommendations read: every writer invalidates, then a 30 s staleTime (#1207, epic #962)

Follow-up recorded in the [#1083 plan](2026-12-17-recs-hook-design.md): the recommendations read kept
`staleTime: 0` because two writers did not invalidate it.

## Spec

**Problem.** `AdminStoreList` answers and the Jobs page's radar "Run now" change recommendations but never
invalidate `/api/recommendations`, so the two list reads (`recsDiscover`, `recsRadar`) cannot yet have a
fresh window. The walk Discover -> Radar -> Discover costs 3 reads.

**Acceptance.**
- StoreList answers invalidate the recommendations reads, also after unmount.
- Jobs radar run-now invalidates them.
- `staleTime` 30 s for the two list reads, as the other admin reads.
- Probe: the walk reads fewer than 3 times; before/after recorded.
- All gates stay green; react-query stays admin-only, adminQueries chunk under 12,288 B.

**Out of scope.** Other Frontend arch stories; backend.

## Design

- `lib/refreshRecs.js`: `refreshRecs(client)` invalidates `recsDiscover`, `recsRadar`, `recsWatching`
  (twin of `refreshItems`), returning the promise. Writers call it with the client captured while mounted.
- `AdminStoreList.answer`: after any answer that reached the server (success, 409 is a server answer too, a
  lost reply) call `refreshRecs`, including `dismiss` (a dismissal changes the recommendation row). Awaited
  where the page already awaits `refreshItems`; not on a non-OK reply that changed nothing.
- `useJobRun`: where the job's path starts with `/api/recommendations/`, also `refreshRecs` next to
  `refreshItems`, either outcome (a run can get partway), before the row shows its result.
- `adminQueries.js` `STALE_MS`: add the two list keys at 30_000, comment updated. `recsWatching` and
  `finishedGames` stay 0 (not the recommendations read; watching is rewritten by `want` answers in more
  places, finishedGames shares items' prefix but not its key).
- Probe `recsReads.test.jsx`: `EXPECTED.walk` goes from total 3 to 2 (discover 1, radar 1); the third mount
  is inside the window.

## Tasks (Sonnet implementer, TDD)

1. Probe first: set `EXPECTED.walk` to `{total: 2, discover: 1, radar: 1}`, see it fail (3), note before.
2. `refreshRecs` + test; `STALE_MS`; probe green.
3. StoreList: tests (answer invalidates; after unmount), then code.
4. `useJobRun`: tests (radar run invalidates, failed run too, after unmount, non-recs path does not), then code.
5. README/docs touch where `refreshItems` is documented; `adminQueries` doc comment.

## Gates

`npm test`, `lint`, `typecheck`, `knip`, `format:check`, `VITE_DAILY_SALT=dummy npx vite build`,
`node scripts/check-entry-chunk.mjs`. Frontend only, no migration, no changelog (no visible change).

## Second opinion

Gemini plan gate skipped: weekly quota exhausted; owed.

## Result

Reads of `GET /api/recommendations` (probe `recsReads.test.jsx`):

| Case | Before | After |
|---|---|---|
| Discover alone / Radar alone | 1 / 1 | 1 / 1 |
| Walk Discover, Radar, Discover | 3 (discover 2, radar 1) | 2 (discover 1, radar 1) |

adminQueries chunk gzip: 9,646 before (per #1083 plan), 9,653 after (budget 12,288).

Review (Opus): no Critical. Important: `personalised` can lag 30 s after a rating, so RateAFew now also
invalidates the recs reads (fixed; Discover reads its list twice after a rating, once more than the
`refreshPersonalised` patch alone, accepted). Minors fixed: real radar job path in tests, a wrong 409
comment. Left, documented in the STALE_MS comment: radar `catalogue.stores_at` lags up to 30 s after a
catalogue source refresh; `refreshRecs` style differs from `refreshItems` (async).
