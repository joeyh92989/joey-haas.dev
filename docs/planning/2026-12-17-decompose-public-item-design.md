---
type: design
status: done
pr: 1219
issue: 1090
epic: 962
kind: refactor
mode: auto
---

# Decompose the public Item page (#1090, epic #962, #992)

## Problem

`frontend/src/pages/Item.jsx` is 1,351 lines: the pure helpers (played lines, status words, time-to-beat), the Tiles,
the comic summary and "What's next" cards, the Description toggle, the data hook (snapshot preview, detail read,
comic runs), the Games sheet, the skeleton and the item view in one file. Story 17 of the spike
(`2026-12-14-frontend-server-state-spike-findings.md`) asks for what #1086 did for AdminCollection: a shell in
`pages/` at 200-350 lines, the pieces in `features/shelf/`. Unlike the admin stories, this page is public: it never
loads the query client, and `useLiveRead` stays as the read.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page reads, renders
or prerenders; the backend.

## Solution

```mermaid
flowchart LR
  P[pages/Item.jsx<br/>shell: route param, status states, ItemView] --> H[useItemPage.js<br/>state, useLiveRead, runs and wall effects]
  P --> L[itemLib.js<br/>pure helpers]
  P --> T[ItemTiles.jsx]
  P --> C[ItemComic.jsx<br/>ComicSummary, WhatsNext, ComicCards]
  P --> D[ItemDescription.jsx]
  P --> G[GameSheet.jsx]
  P --> S[ItemSkeleton.jsx]
```

Files go under `frontend/src/features/shelf/` (not `admin/`: nothing here is admin-only, and the public-bundle
source-graph test forbids the reverse). The route's lazy import in `App.jsx` still points at `pages/Item.jsx`, so the
chunk is still `Item-<hash>.js` and `PUBLIC_CHUNKS` keeps `'Item'`. Each new module has the shell (or a sibling in this
chunk) as its only importer, so Rollup keeps them in the Item chunk. Code is moved verbatim; only imports and `export`
keywords change. Exact file boundaries may flex so the shell lands at 200-350 lines.

## Decisions and tradeoffs (my call)

- One hook, not several, for the page's state and effects: they share setters and the request token; splitting would
  thread them through, a behaviour risk in a pure move.
- `features/shelf/` holds public pieces beside `features/shelf/admin/`; the lint rules (a feature may not import
  `pages/`) mean the shell keeps whatever needs `NotFound`.
- `Item.test.jsx` (2,048 lines) and `shelfItemsReads.test.jsx` already pin the page's behaviour, so no new
  characterization suite; the gate is that they pass with at most import-path retargets (listed in the PR).
- Path-keyed lists (`frontend/CLAUDE.md`, Feature folders): none needed; nothing keys on `Item.jsx` or on public
  `features/` files.
- Opus final review: verbatim move confirmed, no Critical or Important; two Minor (README "Used by" cell, this bullet) fixed.
- Prerender: `scripts/prerender*.mjs`, `src/lib/snapshot*` and `src/content/` are not touched and the prerender only
  writes the head of `index.html` (the body is the SPA shell), so the output cannot change; the proof is still a diff of
  the route list and head output built from fixture items, plus a before/after diff of `dist/**/*.html`.
- Second opinion: skipped (quota weekly, resets 2026-12-21).

## Before (main at d7d40c59)

| File | Lines |
|---|---|
| `pages/Item.jsx` | 1351 |

Build (`VITE_DAILY_SALT=dummy`): `Item-AP3G1eY6.js` 32.58 kB, gzip 11.10 kB; entry `index-Bco10w8o.js` 459.11 kB,
gzip 120.13 kB; total JS gzip (`gzip -9` of every `dist/assets/*.js`) 1,023,712 bytes. `check-entry-chunk.mjs` passes.

## After

| File | Lines |
|---|---|
| `pages/Item.jsx` (shell: `Item`, `ItemPage`, `ItemView`) | 347 |
| `features/shelf/itemLib.js` | 266 |
| `features/shelf/ItemComic.jsx` | 287 |
| `features/shelf/GameSheet.jsx` | 186 |
| `features/shelf/useItemPage.js` | 171 |
| `features/shelf/ItemTiles.jsx` | 66 |
| `features/shelf/ItemDescription.jsx` | 62 |
| `features/shelf/ItemSkeleton.jsx` | 62 |

Non-verbatim spots (everything else moved verbatim; only imports and `export` keywords change):

1. `itemChipGroups(item)` in `itemLib.js`. Before: the `chipGroups` array and its `.filter` inline in `ItemView`. After: the same expression inside the function, `const chipGroups = itemChipGroups(item)` in `ItemView`.
2. `itemRailGroups(chipGroups)` in `itemLib.js`. Before: the `railGroups` array inline in `ItemView`. After: the same expression in the function, called from `ItemView`.
3. `useItemPage(id)`: the old `ItemPage` state, `useLiveRead`, effects, `markIssue`, `shown`, `usePageTitle` and `useCanonicalKey` lines verbatim inside a function that returns `{signedIn, preview, expanded, setExpanded, runs, skipped, wall, read, failed, retry, tryAgain, afterWrite, missing, loaded, markIssue}`; `ItemPage` destructures it.
4. `GameSheet` is a named export (knip rejects an unused default).

Build (`VITE_DAILY_SALT=dummy`): `Item-DlXx3SaJ.js` 32.97 kB, gzip 11.21 kB (was 11.10: +0.11 KB, the new function and hook
wrappers and returned-object names do not minify); entry `index-Bco10w8o.js` byte-identical (same hash, 120.13 kB gzip);
total JS gzip 1,023,793 bytes (+81). `check-entry-chunk.mjs` passes. Chunk name unchanged, no new chunks, `PUBLIC_CHUNKS`
untouched. No test file needed a change (no path-keyed list names `Item.jsx`).

Prerender: `scripts/`, `src/lib/` and `src/content/` are unchanged. A local build has no snapshot, so it writes no item
pages; all 50 `dist/**/*.html` files are identical before and after once the content hashes in asset names are
normalised. `prerender-lib.test.mjs` (the fixture items) passes unchanged.

## Tasks

1. Move the code into the files above. Acceptance: `npm test`, lint, typecheck, knip, prettier, build and
   `check-entry-chunk.mjs` clean; existing tests pass.
2. Prerender proof, sizes, `wc -l`. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI e2e loads item pages at their slug; the prerender smoke check pins titles and that no private fields reach public
pages. Locally the chunk name is the same in the build log.
