---
type: design
status: done
issue: 1094
epic: 962
pr: 1222
kind: refactor
mode: auto
---

# Decompose AdminComic (#1094, epic #962, #992)

## Problem

`frontend/src/pages/AdminComic.jsx` is 781 lines (re-measured on origin/main a34604de; over the 700-line threshold of
#1093, so the story stands): the comic edit page's state, fetch, writes and handlers (about 290 lines) and a 290-line
render. Story 21 of the spike (`2026-12-14-frontend-server-state-spike-findings.md`) asks for the same split as stories
13 to 16: a shell in `pages/` at 200-350 lines, the hook and sub-components in a feature admin folder.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page reads or writes.
The shared form diff (`formDiff.js`) and relink (`relink.js`) from #1085 stay as they are. Every
`refreshItems(queryClient)` call, with the client captured while mounted, stays as written (after-unmount and
lost-reply behaviour). The comic refresh route (`/api/comics/:id/refresh`, #950) stays the relink's `refreshPath`.

## Solution

Folder: `frontend/src/features/shelf/admin/`. Comic admin code does not have its own feature folder: the comic page's
detail twin (`AdminItem`, #1216) and the shared `formDiff.js` / `relink.js`, which `AdminComic` already imports, live
there, so the comic files join them.

```mermaid
flowchart LR
  P[pages/AdminComic.jsx<br/>shell: states, header, layout] --> H[useAdminComic.js<br/>state, fetch, writes, handlers]
  H --> L[adminComicLib.js<br/>toForm, toPayload, changedFields, syncUntouched, detailOf]
  P --> F[ComicSeriesForm.jsx<br/>series form]
  P --> I[ComicIssuesPanel.jsx<br/>issues summary, add form]
  P --> M[ComicMatchPanel.jsx<br/>Comic Vine match, refresh, relink]
```

The route's lazy import in `App.jsx` still points at `pages/AdminComic.jsx`, so the chunk name (`AdminComic-<hash>`) is
unchanged. Code is moved verbatim; only imports change.

## Decisions and tradeoffs (my call)

- One hook: the handlers share `item`, `form`, `wall` and the error state; splitting them would thread state through,
  a behaviour risk in a pure move.
- `AdminComic.test.jsx` already pins the page, so no new characterization suite; the gate is that it passes with at most
  import-path retargets.
- Path-keyed lists checked per `frontend/CLAUDE.md` (Feature folders): `adminDataStyle.test.js`, `adminPolish.test.js`,
  `adminCopyBaseline.json`, any style/lint file list.
- Second opinion: skipped (quota weekly, resets 2026-12-21). Low risk: a pure move.

## Before (main at a34604de)

| File | Lines |
|---|---|
| `pages/AdminComic.jsx` | 781 |

Build (`VITE_DAILY_SALT=dummy`): `AdminComic-18RHvSMf.js` 15.54 kB, gzip 5.36 kB; `adminQueries-D9oDNtqu.js` 31.22 kB,
gzip 9.65 kB; total JS gzip (`cat dist/assets/*.js | gzip -9 | wc -c`) 949,461 bytes.

## After

| File | Lines |
|---|---|
| `pages/AdminComic.jsx` (shell) | 253 |
| `features/shelf/admin/useAdminComic.js` | 338 |
| `features/shelf/admin/ComicSeriesForm.jsx` | 155 |
| `features/shelf/admin/ComicIssuesPanel.jsx` | 77 |
| `features/shelf/admin/ComicMatchPanel.jsx` | 64 |
| `features/shelf/admin/adminComicLib.js` | 60 |

Build: `AdminComic-C1a1mits.js` 16.71 kB, gzip 5.73 kB (was 5.36, +0.37); `adminQueries-Dk8ssaPV.js` 31.22 kB, gzip 9.65 kB
(unchanged); total JS gzip 949,874 bytes (+413). Chunk name unchanged; no new chunks. The per-chunk change is under 1 KB
(module wrappers and prop plumbing).

Test edits: `AdminComic.test.jsx` unchanged (no import retargets). `adminDataStyle.test.js` `FILES` gained the three `Comic*.jsx`
files. `adminCopyBaseline.json`, `adminPolish.test.js` and `check-entry-chunk*` needed no change.

Beyond a pure move: `meta` and `linked` (`item.source_metadata ?? {}`; `item.external_source === 'comicvine' && item.external_id`)
moved from the page shell to the top of `ComicMatchPanel`, the only user, expressions unchanged. `toPayload` is module-private
in `adminComicLib.js`. Each of the hook and three components declares its own `const COPY = spine.comics.admin`. The three
components are prop wrappers around the moved JSX. No handler was renamed or rewritten.

Second opinion: skipped (quota weekly, resets 2026-12-21).

## Tasks

1. Move the code into the files above; shell 200-350 lines. Acceptance: `npm test`, lint, typecheck, knip, prettier,
   build and `check-entry-chunk.mjs` clean; existing AdminComic tests pass.
2. Record `wc -l` and chunk sizes after. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI `e2e-admin` loads the comic edit page; locally the chunk name is the same in the build log.

Opus review: verbatim move confirmed line-by-line; no Critical, Important or Minor findings.
