---
type: design
status: done
issue: 1089
pr: 1216
epic: 962
kind: refactor
mode: auto
---

# Decompose AdminItem (#1089, epic #962, #992)

## Problem

`frontend/src/pages/AdminItem.jsx` is 1,069 lines: the item edit page's state, fetch, writes and handlers (about 330
lines), the `RegistryLine` component, form helpers, and a 410-line render. Story 16 of the spike
(`2026-12-14-frontend-server-state-spike-findings.md`) asks for the same split as stories 13 to 15 (#1086, #1087,
#1088): a shell in `pages/` at 200-350 lines, the hook and sub-components in `features/shelf/admin/`.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page reads or
writes. The shared form diff (`formDiff.js`) and relink (`relink.js`) from #1085 stay as they are. Every
`refreshItems(queryClient)` call, with the client captured while mounted, stays as written (after-unmount
behaviour, #1204/#1208).

## Solution

```mermaid
flowchart LR
  P[pages/AdminItem.jsx<br/>shell: states, header, layout] --> H[useAdminItem.js<br/>state, fetch, writes, handlers]
  H --> L[adminItemLib.js<br/>constants, toForm, toPayload, changedFields]
  P --> F[ItemForm.jsx<br/>the edit form]
  P --> R[ItemPlaythroughs.jsx<br/>status and runs]
  P --> G[RegistryLine.jsx]
  F --> G
```

Files go under `frontend/src/features/shelf/admin/`. The route's lazy import in `App.jsx` still points at
`pages/AdminItem.jsx`, so the chunk name (`AdminItem-<hash>`) is unchanged. Code is moved verbatim; only imports
change.

## Decisions and tradeoffs (my call)

- One hook: the handlers share `item`, `form`, `pinGuard` and the error/notice state; splitting them would thread
  state through, a behaviour risk in a pure move.
- `AdminItem.test.jsx` (1,487 lines) already pins the page, so no new characterization suite; the gate is that it
  passes with at most import-path retargets.
- Path-keyed lists checked per `frontend/CLAUDE.md` (Feature folders): `adminDataStyle.test.js`, `adminPolish.test.js`,
  `adminCopyBaseline.json`, any style/lint file list.
- Second opinion: skipped (quota weekly, resets 2026-12-21). Low risk: a pure move.

## Before (main at db09af50)

| File | Lines |
|---|---|
| `pages/AdminItem.jsx` | 1069 |

Build (`VITE_DAILY_SALT=dummy`): `AdminItem-D-4-cmjk.js` 19.97 kB, gzip 6.12 kB; `adminQueries-PLT92m7J.js` 31.22 kB,
gzip 9.65 kB; total JS gzip (`cat dist/assets/*.js | gzip -9 | wc -c`) 948,747 bytes.

## After

| File | Lines |
|---|---|
| `pages/AdminItem.jsx` (shell) | 223 |
| `features/shelf/admin/useAdminItem.js` | 368 |
| `features/shelf/admin/ItemForm.jsx` | 306 |
| `features/shelf/admin/adminItemLib.js` | 118 |
| `features/shelf/admin/RegistryLine.jsx` | 93 |
| `features/shelf/admin/ItemPlaythroughs.jsx` | 73 |

Build: `AdminItem-BtobzAUA.js` 20.68 kB, gzip 6.40 kB (was 6.12, +0.28); `adminQueries-DVM2ZanE.js` 31.22 kB, gzip 9.65 kB
(unchanged); total JS gzip 949,001 bytes (+254). Chunk name unchanged; no new chunks. The per-chunk change is under 1 KB
(module wrappers and prop plumbing).

Test edits: `AdminItem.test.jsx` unchanged (no import retargets). `adminDataStyle.test.js` `FILES` gained the three new
`.jsx` files (the legacy-class guard used to reach that JSX through `pages/AdminItem.jsx`). `adminCopyBaseline.json`,
`adminPolish.test.js` and `check-entry-chunk.test.mjs` needed no change.

Beyond a pure move: none in logic. New import headers; `export` added to `TYPES`, `OWNED_FORMATS`, `toForm`,
`changedFields`, `TAKE_MAX`, `SWITCH_2`; `RegistryLine` is a default export; `ItemForm` (props `id, item, form, setForm,
set, save, saving, remove, applyServerItem`) and `ItemPlaythroughs` (props `item, runBusy, writeRuns`) are wrappers
around the moved JSX. No handler was renamed or rewritten.

## Tasks

1. Move the code into the files above; shell 200-350 lines. Acceptance: `npm test`, lint, typecheck, knip, prettier,
   build and `check-entry-chunk.mjs` clean; existing AdminItem tests pass.
2. Record `wc -l` and chunk sizes after. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI `e2e-admin` loads the item edit page; locally the chunk name is the same in the build log.

Opus review: verbatim move confirmed line-by-line; no Critical or Important findings; two Minor doc nits fixed (README consumers, a stale comment in PlaythroughEditor.jsx).
