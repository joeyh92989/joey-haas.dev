---
type: design
status: done
pr: 1212
issue: 1086
epic: 962
kind: refactor
mode: auto
---

# Decompose AdminCollection (#1086, epic #962, #992)

## Problem

`frontend/src/pages/AdminCollection.jsx` is 1,225 lines: the page's state and handlers (about 465 lines), the shelf
view, the header and the add form in one render. Story 13 of the spike
(`2026-12-14-frontend-server-state-spike-findings.md`) asks for a shell in `pages/` at 200-350 lines, with the
hook and sub-components in `features/shelf/admin/`. The sibling is #1087 (PR #1210, AdminClosetToday).

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page reads or
writes. #1082 (#1204) put the items read on `useItemsRead` and #1084 (#1208) put the shared actions on
`useAdminShelfActions`; every invalidation, lost-reply and after-unmount behaviour stays exactly as written.

## Solution

```mermaid
flowchart LR
  P[pages/AdminCollection.jsx<br/>shell: status states, banners, layout] --> H[useAdminCollection.js<br/>state, refs, handlers]
  H --> S[useAdminShelfActions]
  H --> L[collectionLib.js<br/>constants, pure helpers]
  P --> HD[CollectionHeader.jsx]
  P --> SV[CollectionShelf.jsx<br/>shelf view, HeroTiles; the list view's bulk bar and table stay in the shell]
  P --> AD[CollectionAddSection.jsx<br/>the add form]
```

Files under `frontend/src/features/shelf/admin/`: `useAdminCollection.js`, `collectionLib.js`,
`CollectionHeader.jsx`, `CollectionShelf.jsx`, `CollectionAddSection.jsx`, plus a README entry. The route's lazy
import in `App.jsx` still points at `pages/AdminCollection.jsx`, so the chunk name (`AdminCollection-<hash>`) is
unchanged. Code is moved verbatim; only imports change.

## Decisions and tradeoffs (my call)

- One hook, not several: the handlers share refs, `shelf` actions and the same setters; splitting them would
  thread those through, a behaviour risk in a pure move.
- Exact file boundaries may flex so the shell lands at 200-350 lines.
- `AdminCollection.test.jsx` (2,349 lines), `shelfItemsReads.test.jsx` and `shelfActions.characterization.test.jsx`
  already pin the page's behaviour (including after-unmount and lost-reply), so no new characterization suite; the
  gate is that they pass with at most import-path retargets (listed in the PR).
- Path-keyed lists updated per `frontend/CLAUDE.md` (Feature folders): `adminPolish.test.js`
  (`adminCopyBaseline.json` needed no change), any style/lint file list, and whatever else the tests flag.
- Second opinion: skipped (quota weekly, resets 2026-12-21).

## Before (main at 57a12c00)

| File | Lines |
|---|---|
| `pages/AdminCollection.jsx` | 1225 |

Build: `AdminCollection-C3O0xbIe.js` 19.72 kB, gzip 7.27 kB; `adminQueries-YjiWhOM1.js` 31.22 kB, gzip 9.65 kB.

## After

| File | Lines |
|---|---|
| `pages/AdminCollection.jsx` (shell) | 348 |
| `features/shelf/admin/useAdminCollection.js` | 553 |
| `CollectionShelf.jsx` | 290 |
| `CollectionHeader.jsx` | 122 |
| `collectionLib.js` | 72 |
| `CollectionAddSection.jsx` | 66 |

Build: `AdminCollection-BN73pkRb.js` 22.45 kB, gzip 8.12 kB (was 7.27; prop and return-object names do not minify);
`adminQueries-DnRZgAnG.js` 31.22 kB, gzip 9.65 kB (unchanged; budget 12,288). Chunk name unchanged; no new chunks.
Test edits: `adminPolish.test.js` HEAD_LINK entry retargeted to `features/shelf/admin/CollectionHeader.jsx`; the three
Collection suites untouched. Opus review: verbatim move confirmed, no Critical or Important; two Minor (misplaced JSDoc copied from main, doc drift fixed).

## Tasks

1. Move the code into the files above. Acceptance: `npm test`, lint, typecheck, knip, prettier, build and
   `check-entry-chunk.mjs` clean; existing tests pass.
2. Record `wc -l` and chunk sizes. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI `e2e-admin` loads `/admin/collection`; locally the chunk name is the same in the build log.
