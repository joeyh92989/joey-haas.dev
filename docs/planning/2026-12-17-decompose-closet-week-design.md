---
type: design
status: done
issue: 1088
pr: 1214
epic: 962
kind: refactor
mode: auto
---

# Decompose AdminClosetWeek (#1088, epic #962, #992)

## Problem

`frontend/src/pages/AdminClosetWeek.jsx` is 1,061 lines: the Week ledger's whole state machine (about 760 lines of
state, refs, effects and handlers) plus the render. Story 15 of the spike
(`2026-12-14-frontend-server-state-spike-findings.md`) asks for the same split as stories 13 and 14: a shell in
`pages/` at 200-350 lines, the hook and sub-components in `features/closet/admin/`.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page reads or
writes. #1081 (#1198) put the garments read on the shared query; every `refreshGarments` call and the
after-unmount behaviour stays exactly as written.

## Solution

```mermaid
flowchart LR
  P[pages/AdminClosetWeek.jsx<br/>shell: view switch, header, ledger render] --> H[useWeekLedger.js<br/>state, refs, effects, handlers]
  H --> L[weekLib.js<br/>stateless helpers]
```

Files go under `frontend/src/features/closet/admin/`. The route's lazy import in `App.jsx` still points at
`pages/AdminClosetWeek.jsx`, so the chunk name (`AdminClosetWeek-<hash>`) is unchanged. Code is moved verbatim;
only imports change.

## Decisions and tradeoffs (my call)

- One hook: the handlers share `busyRef`, `controller`, `alive`, `held` and `keepOpen`; splitting them would thread
  refs through, a behaviour risk in a pure move.
- `AdminClosetWeek.test.jsx` (1,699 lines), `AdminClosetWeekLooks.test.jsx` and `closetGarmentsReads.test.jsx` already
  pin the page, so no new characterization suite; the gate is that they pass with at most import-path retargets.
- Path-keyed lists checked per `frontend/CLAUDE.md` (Feature folders), notably `closetStyle.test.js` `FILES`.
- Second opinion: skipped (quota weekly, resets 2026-12-21). Low risk: a pure move.

## Before (main at c73f0af6)

| File | Lines |
|---|---|
| `pages/AdminClosetWeek.jsx` | 1061 |

Build (`VITE_DAILY_SALT=dummy`): `AdminClosetWeek-CKwWuMrv.js` 37.32 kB, gzip 12.78 kB; `adminQueries-DF-e4x2p.js`
31.22 kB, gzip 9.65 kB; total JS gzip (`cat dist/assets/*.js | gzip -9 | wc -c`) 947,163 bytes.

## After

| File | Lines |
|---|---|
| `pages/AdminClosetWeek.jsx` (shell) | 260 |
| `features/closet/admin/useWeekLedger.js` | 873 |
| `features/closet/admin/weekLib.js` | 19 |

Build: `AdminClosetWeek-RQakqhSG.js` 38.23 kB, gzip 13.17 kB (was 12.78, +0.39); `adminQueries-B-UQvdE0.js` 31.22 kB,
gzip 9.65 kB (unchanged); total JS gzip 947,577 bytes (+414). Chunk name unchanged; no new chunks. Test edits: none.
No new `.jsx`, so `closetStyle.test.js` `FILES` needed no change. One tiny change beyond a move: the alert's Reload
button wrote `keepOpen.current` from the shell, which the React Compiler lint rule (`react-hooks/immutability`) rejects for a value returned from a hook, so those lines became the
hook's `reloadAfterWrite` (same logic). `lockKeyOf` (the pure lock-key expression) moved to `weekLib.js`.

## Tasks

1. Move the code into the files above; shell 200-350 lines. Acceptance: `npm test`, lint, typecheck, knip, prettier,
   build and `check-entry-chunk.mjs` clean; existing Week tests pass.
2. Record `wc -l` and chunk sizes after. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI `e2e-admin` loads `/admin/closet/week`; locally the chunk name is the same in the build log.

Opus review: verbatim move confirmed; no Critical or Important findings; doc wording fixed.
