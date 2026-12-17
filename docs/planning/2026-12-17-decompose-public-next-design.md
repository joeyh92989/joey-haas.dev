---
type: design
status: done
pr: 1220
issue: 1091
epic: 962
kind: refactor
mode: auto
---

# Decompose the public Next page (#1091, epic #962, #992)

## Problem

`frontend/src/pages/Next.jsx` is 884 lines: pure helpers, the section components, and `Tonight` (about 440 lines of
state, effects and writes) in one file. Story 18 of the spike
(`2026-12-14-frontend-server-state-spike-findings.md`) asks for what #1086 and #1090 did: a shell in `pages/` at
200-350 lines, the pieces in `features/recs/`. The page is public and prerendered: it loads no query client, and its
snapshot-then-live read (`useSnapshotThenLive`) stays as is.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; what the page reads, renders or prerenders;
the backend.

## Solution

```mermaid
flowchart LR
  P[pages/Next.jsx<br/>shell: h1, jump nav, sort, page JSX] --> L[nextLib.js<br/>copy, sorts, pure helpers]
  P --> S[NextSections.jsx<br/>Freshness, Section, Rows, ComicsThisWeek]
  P --> T[Tonight.jsx<br/>JSX]
  T --> H[useTonight.js<br/>state, effects, writes]
```

`App.jsx` still lazy-imports `pages/Next.jsx`, so the chunk stays `Next-<hash>.js` and `PUBLIC_CHUNKS` keeps `'Next'`.
Each new module is imported only by the shell or a sibling, so Rollup keeps them in the Next chunk. The `<h1>` stays in
the shell, so `designConsistency.test.js` `H1_ALLOWED` is unchanged.

## Decisions and tradeoffs (my call)

- One hook (`useTonight`) for Tonight's state, effects and request refs: they share setters; splitting would thread
  them through, a behaviour risk in a pure move.
- `Next.test.jsx` (1,431 lines, 63 tests) already pins the page, so no characterization suite; it passes unchanged.
- Second opinion: skipped (quota weekly, resets 2026-12-21).

## Before / after (main at df5dba06)

| File | Before | After |
|---|---|---|
| `pages/Next.jsx` | 884 | 212 |
| `features/recs/useTonight.js` | | 348 |
| `features/recs/Tonight.jsx` | | 189 |
| `features/recs/NextSections.jsx` | | 135 |
| `features/recs/nextLib.js` | | 88 |

Non-verbatim spots (everything else moved verbatim; imports and `export` keywords change):

1. `nextLib.js`: `copy`, `SORTS`, `SORT_KEY`, `storedSort`, `rowKey`, `withLists`, `jumpItems` and `TOP_PICKS_SHOWN` gain `export` (knip-clean named exports); `TOP_PICKS_SHOWN` moved here from beside `Rows` because the shell uses it; the private `list()` helper moved here unexported, verbatim.
2. `NextSections.jsx`: `Freshness`, `Section`, `Rows`, `ComicsThisWeek` gain `export`.
3. `useTonight.js`: the `function Tonight(...) {` header becomes `export function useTonight({ tonight, signedIn, onRefresh, onLead })`; body verbatim, plus an appended `return { ... }` of the values the JSX reads.
4. `Tonight.jsx`: `export function Tonight(...)` starts by destructuring `useTonight(...)`; the JSX is verbatim; a new one-line doc comment is added (the original doc comment moved unchanged to `useTonight.js`).

Build (`VITE_DAILY_SALT=dummy`), main vs branch: `Next` chunk 25.56 kB / gzip 8.68 kB to 26.08 kB / 8.87 kB (+0.19 KB:
function and hook wrappers and the returned object's names do not minify); entry `index-Bco10w8o.js` byte-identical
(120.13 kB gzip); total JS gzip 1,023,396 to 1,023,715 bytes (+319). `check-entry-chunk.mjs` passes. No new chunk.

Prerender with real data (`npm run snapshot`, 122 items, same snapshot on both trees): 363 routes, 514 `dist/**/*.html`
files, 0 differences after normalising asset hashes.

## Tasks

1. Move the code (done). 2. Prerender proof, sizes, `wc -l`, Opus final review (no Critical or Important; three Minor doc notes fixed).

Ship notes: no migration; no backend change.

## Smoke check

The prerender smoke check pins the Next page's sections, live picks, both lanes, pick-for-me and that no private keys
reach it; the output is identical, so it is unaffected.
