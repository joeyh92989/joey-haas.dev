---
type: plan
status: done
pr: PRNUM
issue: 1083
epic: 962
kind: refactor
mode: auto
---

# One recommendations hook for Discover and Radar (#1083, epic #962)

Story 10 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md)). Sibling of
[#1081](2026-12-16-closet-garments-read-design.md) (garments) and #1082 (items); builds on the admin query
client (#1076). Refines #991's first AC.

## Problem

`AdminDiscover.jsx` and `AdminRadar.jsx` carry about 180 lines of the same state machine: a `state` /
`apply` / `attempt` load effect on `withDeadline`, a `mounted` ref, `generate` (a `finally` that reads the
list again and must not replace a failed generate's error, #955), `answer` (409 as an answer, `drop`), and
`busy`. The twins have drifted before (#950, #954, #955). Neither page shares a read with anything.

## Scope

In: `features/recs/admin/useAdminRecommendations.js` on the admin query client (fetch, abort, generate,
answer, 409, drop); `ADMIN_KEYS` entries for the four reads; both pages adopt it; the hook's own tests
(including the #955 `finally` race); a reads probe; a README for the new folder.
Out: other Frontend arch stories; backend; `RecommendationCard`, `RateAFew`; `AdminStoreList` and the
Jobs run-now of `radar` (they write recommendations but are not Discover/Radar).

## Design

```mermaid
flowchart LR
  P[AdminDiscover / AdminRadar] -->|kind| H[useAdminRecommendations]
  H --> Q[(admin query client)]
  Q -->|readQuery keys| API[/api/recommendations?kind=.../]
  H -->|generate, answer| W[POST /api/recommendations/...]
  W -->|invalidate + await| Q
```

`useAdminRecommendations(kind)` with `kind` `'discover'` or `'radar'`:

- **Reads** (`useQueries`/`useQuery` over `readQuery`): discover reads `/api/recommendations?kind=discover`
  plus the finished games `/api/items?type=game&status=finished` (optional: a failed second read gives
  `[]`, picks still show); radar reads `/api/recommendations?kind=radar` plus
  `/api/recommendations/watching` (both required). Abort comes from the query client (unmount cancels the
  in-flight read). Returns `status` (`loading` | `unauthorized` | `error` | `ready`, a 401/403 or the
  client's session-ended report is `unauthorized`), `data`, `extra`, `retry`.
- **`generate(body, onResult)`**: busy true, clear error and message; POST; on success call
  `onResult(result)` (the page turns it into its message, empty note, digital error); on failure set the
  error. Then, whether it succeeded or not and **even after unmount**, invalidate the list and await it,
  so busy holds until the fresh list lands. A reload that fails after a failed generate does not replace
  the generate's error. No early `return` before the invalidation (the defect #1198's review found).
- **`answer(row, action)`**: busy; POST; **409** is the suggestion's own answer
  (`errorMessage(..., {conflictFallback: 'already answered'})`, `"<title>: <why>"`), the card is dropped,
  no re-read; other non-OK sets the error and keeps the card; success drops the card; radar re-reads the
  list after `want` (as today); a thrown error (lost reply) invalidates the list to read the truth.
  Writes use `queryClient` captured while mounted, so they still invalidate after unmount.
- **`drop(row)`**: `setQueryData` filter, so a read landing later does not bring the card back
  (the write cancels an in-flight list read before it starts).
- **`refreshPersonalised()`** (discover): re-reads only the `personalised` flag into the cached list.
- Keys: `ADMIN_KEYS.recsDiscover`, `recsRadar`, `recsWatching`, `finishedGames` (first element = the
  path with its query string, which `readJson` fetches).
- `staleTime` stays 0 for all four (my call): `AdminStoreList` answers and the Jobs run-now of `radar`
  also change recommendations and do not invalidate, so a 30 s window could show a stale list. Every
  mount re-reads, as today; the probe records it. A follow-up can add those two writers, then a window.

## Decisions (my calls, auto mode)

- One hook with a `kind` argument and a per-kind config, not two hooks sharing helpers: the page
  differences are only keys, the generate body and the post-answer re-read.
- Pages keep their copy (messages, `emptyNote`, `digital_error` wording) and their exported helpers
  (`rankingWords`, `emptyWords`, `ago`, `soonestWindow`, `byMonth`); the hook carries behaviour only.
- Mutations stay hand-written (spike finding 3).
- #1082 (shelf items read, PR #1204) adds `refreshItems(queryClient)` after own/want answers in both
  pages. If it merges first, that call moves into the hook's `answer` (also on a lost reply); if this
  merges first, #1204 resolves it.

## Tasks (Sonnet implementers, TDD)

1. **Baseline probe.** `frontend/src/pages/recsReads.test.jsx` (like `shelfItemsReads.test.jsx`):
   `GET /api/recommendations` requests per route alone and across Discover -> Radar -> Discover in one
   router and one client. Run on the unmodified pages, record the numbers in the file's header comment.
   Commit with those as `EXPECTED`.
2. **Keys and hook.** Add the four `ADMIN_KEYS` entries (`adminQueries.test.js` for the key paths),
   `features/recs/admin/useAdminRecommendations.js`, its tests
   `useAdminRecommendations.test.jsx` (see below) and `features/recs/admin/README.md`. The hook is not
   imported by a page yet (knip: land it with task 3 if knip objects, same PR).
3. **Adopt.** `AdminDiscover.jsx` and `AdminRadar.jsx` use the hook; their tests render in
   `renderWithAdminClient` and keep every existing case green with the same words; probe `EXPECTED`
   updated to the measured "after". Pages shrink by the shared state machine.
4. **Preflight and measure.** `npm test`, `lint`, `typecheck`, `knip`, `format:check`, build,
   `check-entry-chunk.mjs`; admin query chunk gzip after.

Hook tests (each seen failing with its guard removed):
the #955 `finally` race (a failed generate's error survives a failing reload; a generate settling after
unmount does not read again but still invalidates, so the next mount re-reads; busy holds until the
reload lands); a lost reply on answer invalidates; an answer resolving after unmount still invalidates;
409 drops the card with the answer's own words and does not re-read; a non-OK answer keeps the card;
a list read in flight when an answer is pressed cannot revive the card; abort on unmount (the read's
signal aborts); 401 and 403 give `unauthorized`; `retry` re-reads; discover still lists picks when the
finished-games read fails; radar errors when `watching` fails.

## Ship notes

Frontend only, no migration, no backend. Changelog: none (no user-visible change).

## Measure

Admin query chunk gzip (`check-entry-chunk`, guard figure): **9,555** on origin/main before #1204
(`adminQueries-DaWq116k.js`, 30,984 raw), 9,559 on main with #1204 (its recorded figure), **9,646** on this
branch merged with main (31,217 raw; budget 12,288, 2,642 to spare): +87 B for four keys. Hook and pages
land in the lazy admin page chunks, not the query chunk.
Entry `index-DrhVqiXJ.js` 336,964 raw / 107,928 gzip before.

## Second opinion

Second opinion: skipped (quota weekly, resets 2026-12-21). Owed line added to the gemini-owed list.

## Result

Reads of `GET /api/recommendations` (probe `recsReads.test.jsx`, before measured on the unmodified pages):

| Case | Before | After |
|---|---|---|
| AdminDiscover alone | 1 | 1 |
| AdminRadar alone | 1 | 1 |
| Walk Discover, Radar, Discover | 3 (discover 2, radar 1) | 3 (same) |

Unchanged on purpose: `staleTime` stays 0 (see Design), so each mount still reads. Pages shrank
(Discover 391 to 271 lines, Radar 402 to 289). #1204 merged first, so its `refreshItems` after own/want
(and on a lost reply) moved into the hook's `answer`.

## Review record

Opus whole-branch review: no Critical, no Important. Minors fixed (test-only): a vacuous wait, an
overclaiming test name, import-order noise, and a new `signedIn`-flip test per page. Left as is, recorded:
(a) the #955 gate keys on whether an action error is showing, not on its cause, so a failed reload can
stay hidden behind a radar `digital_error` or a non-OK answer; (b) with the production retry policy a
failing optional finished-games read delays Discover's picks by the backoff (about 3 s) where the old page
showed them at once; (c) the `signedIn` remount resets the page's choices. Follow-up: add the
`AdminStoreList` answer and the Jobs run-now of `radar` as invalidating writers, then a 30 s window.

## Sources

Spike findings story 10; #991, #955, #1190, #1193, #1194, #1196, #1198, #1204.
