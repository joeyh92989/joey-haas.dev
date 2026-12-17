---
type: design
status: done
issue: 1087
pr: 1210
epic: 962
kind: refactor
mode: auto
---

# Decompose AdminClosetToday (#1087, epic #962, #992)

## Problem

`frontend/src/pages/AdminClosetToday.jsx` is 1,308 lines: the page's whole state machine (about 530 lines of
state, refs and handlers), two sheets, the outfit card, the answer controls and the render. Story 14 of the
spike (`2026-12-14-frontend-server-state-spike-findings.md`) asks for the same split as story 13: a shell in
`pages/` at 200-350 lines, the hook and sub-components in `features/closet/admin/`.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page
reads or writes. #1081 (#1198) already put the garments read on the shared query; every `refreshGarments`
call, `onSessionEnded` handling and the after-unmount invalidation stays exactly as written.

## Solution

```mermaid
flowchart LR
  P[pages/AdminClosetToday.jsx<br/>shell: header, status, chips, layout] --> H[useClosetToday.js<br/>state, refs, call, handlers]
  P --> C[OutfitCard.jsx]
  P --> A[OutfitAlt.jsx]
  P --> M[MatchSheet.jsx]
  C --> R[AnswerControls.jsx<br/>AnswerButtons, AnswerStatus]
  H --> L[todayLib.js<br/>sourceOf, todayPath, inHamperNow, withWash]
```

Files under `frontend/src/features/closet/admin/`: `useClosetToday.js`, `todayLib.js` (helpers),
`OutfitCard.jsx`, `AnswerControls.jsx`, `OutfitAlt.jsx`, `MatchSheet.jsx`, plus a README. The route's lazy import in
`App.jsx` still points at `pages/AdminClosetToday.jsx`, so the chunk name (`AdminClosetToday-<hash>`) is unchanged.
Code is moved verbatim; only imports change (relative paths, `../lib` stays reachable from features).

## Decisions and tradeoffs (my call)

- One hook, not several: the handlers share `busyRef`, `answeringRef`, `statusRef`, `focusAfter` and the same
  `call()`; splitting them would need those threaded through, which is a behaviour risk in a pure move.
- `todayLib.js` holds the helpers so the hook stays near 500 lines.
- Existing `AdminClosetToday.test.jsx` (2,361 lines) and `closetGarmentsReads.test.jsx` already pin the page's
  behaviour, including fake-timer and after-unmount cases, so no new characterization suite is written; the gate is
  that they pass with at most import-path retargets (listed in the PR).
- Path-keyed lists updated per `frontend/CLAUDE.md` (Feature folders): `closetStyle.test.js` `FILES`,
  `adminCopyBaseline.json`, and any other list the tests flag.
- Second opinion: skipped (quota weekly, resets 2026-12-21). Low risk: a pure move.

## Before (main at 050aed14)

| File | Lines |
|---|---|
| `pages/AdminClosetToday.jsx` | 1308 |

Build: `AdminClosetToday-CH933NK0.js` 31.69 kB, gzip 10.70 kB; `adminQueries-0vrYx9ze.js` 31.22 kB, gzip 9.65 kB
(budget 12,288 gzip).

## After

| File | Lines |
|---|---|
| `pages/AdminClosetToday.jsx` (shell) | 307 |
| `features/closet/admin/useClosetToday.js` | 611 |
| `OutfitCard.jsx` | 228 |
| `MatchSheet.jsx` | 163 |
| `AnswerControls.jsx` | 65 |
| `todayLib.js` | 44 |
| `OutfitAlt.jsx` | 33 |

Build: `AdminClosetToday-BUJNmPWV.js` 32.80 kB, gzip 11.18 kB (was 10.70); `adminQueries-Dzpb9MOm.js` 31.22 kB,
gzip 9.65 kB (unchanged). Chunk name unchanged; no new chunks. Test edits: none to the Today suites;
`closetStyle.test.js` `FILES` gained the four moved JSX files. Opus review: verbatim move confirmed, one Important
(that `FILES` update) fixed.

## Tasks

1. Move the code into the files above; shell 200-350 lines. Acceptance: `npm test`, lint, typecheck, knip, prettier,
   build and `check-entry-chunk.mjs` clean; existing Today tests pass.
2. Record `wc -l` and chunk sizes after. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI `e2e-admin` loads `/admin/closet/today`; locally the chunk name is the same in the build log.
