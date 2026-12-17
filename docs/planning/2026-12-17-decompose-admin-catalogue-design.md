---
type: design
status: done
issue: 1096
epic: 962
pr: 1225
kind: refactor
mode: auto
---

# Decompose AdminCatalogue (#1096, epic #962, #992)

## Problem

`frontend/src/pages/AdminCatalogue.jsx` is 685 lines (measured on origin/main 133c3269): the Sources page's status
read, five presses and the resolve loop (about 220 lines), three row/panel components and a 130-line render. Story 23
of the spike (`2026-12-14-frontend-server-state-spike-findings.md`) asks for the split of stories 13 to 16, 21 and 22: a
shell in `pages/` at 200-350 lines, the hook and sub-components in a feature admin folder.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page reads or writes;
`features/recs/admin` and `pages/PlayNext.jsx` (#1095, another lane). Every `refreshItems(queryClient)` call, with the
client captured while mounted, stays as written (after-unmount and lost-reply behaviour), as do the effect's `live` flag
and the `finally` blocks of `press` and `resolveAll`.

## Solution

Folder: `frontend/src/features/shelf/admin/` (the Sources page is a shelf admin page; its detail twins already live there).

```mermaid
flowchart LR
  P[pages/AdminCatalogue.jsx<br/>shell: header, tiles, table] --> H[useAdminCatalogue.js<br/>status read, presses, resolve loop]
  H --> L[catalogueLib.js<br/>constants, fetchStatus, runState, words]
  P --> S[CatalogueSourceRow.jsx]
  P --> N[CatalogueNeedsMatch.jsx<br/>NeedsMatchRow + NeedsMatch]
  P --> D[CatalogueDisagreements.jsx]
```

The route's lazy import in `App.jsx` still points at `pages/AdminCatalogue.jsx`, so the chunk name is unchanged.

## Decisions and tradeoffs (my call)

- One hook: the presses share `running`, `message`, `error`, `round` and `load`; splitting would thread state, a
  behaviour risk in a pure move.
- `AdminCatalogue.test.jsx` (822 lines) already pins the page, including the items invalidation, so no new
  characterization suite; the gate is that it passes with at most import-path retargets.
- Path-keyed lists checked per `frontend/CLAUDE.md` (Feature folders): `adminDataStyle.test.js`, `designFollowups.test.jsx`
  (mono-font check), `adminCopyBaseline.json`, the feature file list.
- Second opinion: skipped (quota weekly, resets 2026-12-21). Low risk: a pure move.

## Before / After

| File | Before | After |
|---|---|---|
| `pages/AdminCatalogue.jsx` | 685 | 201 (shell) |
| `features/shelf/admin/useAdminCatalogue.js` | | 184 |
| `features/shelf/admin/catalogueLib.js` | | 92 |
| `features/shelf/admin/CatalogueNeedsMatch.jsx` | | 186 |
| `features/shelf/admin/CatalogueSourceRow.jsx` | | 62 |
| `features/shelf/admin/CatalogueDisagreements.jsx` | | 47 |

Build (`VITE_DAILY_SALT=dummy`, same salt both sides): main `AdminCatalogue-C7HyPJIc.js` 11.56 kB, gzip 4,259 B;
branch `AdminCatalogue-Cj8_2WuE.js` 11.91 kB, gzip 4,380 B (+121 B, under 1 KB: module wrappers and prop plumbing).
`adminQueries` unchanged (31.22 kB, gzip 9,657 B). Total JS gzip 949,874 -> 949,887 (+13). Chunk name unchanged; no new chunks.

Test edits: `AdminCatalogue.test.jsx` import of `runState`, `showingWords`, `unmatchedWords` retargeted to `catalogueLib.js`
(nothing else). `adminDataStyle.test.js` `FILES` gained the three `Catalogue*.jsx`; `designFollowups.test.jsx` mono-font
check lists `CatalogueSourceRow.jsx` (the `<code>` moved there). `adminCopyBaseline.json` needed no change.

Beyond a pure move: imports rewritten to relative paths; lib constants and helpers gained `export`; `SourceRow`,
`NeedsMatch`, `Disagreements` became default exports (function names kept; the shell imports them as `Catalogue*`, keys unchanged); the state and
handlers are wrapped in `useAdminCatalogue()` with a return object (body verbatim); the shell destructures it.
`NeedsMatchRow` and `NeedsMatch` share one file.

Second opinion: skipped (quota weekly, resets 2026-12-21).

## Tasks

1. Move the code into the files above; shell 200-350 lines. Acceptance: `npm test`, lint, typecheck, knip, prettier,
   build and `check-entry-chunk.mjs` clean; existing AdminCatalogue tests pass.
2. Record `wc -l` and chunk sizes. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI `e2e-admin` loads the Sources page; locally the chunk name is the same in the build log.

Opus review: verbatim move confirmed line by line; no Critical or Important findings. Minors: the shell no longer exports `runState` and friends (only the test used them, retargeted); a doubled JSDoc above `showingWords` is carried over from main; function names differ from file names (cosmetic).
