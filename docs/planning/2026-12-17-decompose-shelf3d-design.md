---
type: design
status: done
pr: 1223
issue: 1092
epic: 962
kind: refactor
mode: auto
---

# Decompose the public Shelf3D page (#1092, epic #962, #992)

## Problem

`frontend/src/pages/Shelf3D.jsx` is 812 lines: the page's state plus `ShelfBody` (about 600 lines of hooks, effects and JSX).
Story 19 of the spike (`2026-12-14-frontend-server-state-spike-findings.md`) asks for what #1086 and #1090 did: a shell
in `pages/` at 200-350 lines, the pieces in the grandfathered `components/shelf3d/` (not `features/`). The page is public:
it loads no query client, and its lazy chunk name `Shelf3D` and its `PUBLIC_CHUNKS` entry stay.

## Scope

In: move code, no behaviour change (scene setup, animation loop, disposal, WebGL fallback, error boundary untouched).
Out: the other Frontend arch stories; what the page reads, renders or prerenders; the backend; `features/shelf/admin` (F17).

## Solution

```mermaid
flowchart LR
  P[pages/Shelf3D.jsx<br/>Shelf3D state + ShelfBody composition] --> H[useShelfBody.js<br/>state, refs, effects]
  P --> T[ShelfTop.jsx<br/>links, search, ResultBar, toolbar]
  P --> S[ShelfStage.jsx<br/>stage, canvas, error boundary]
  P --> A[ShelfStageActions.jsx<br/>overlay buttons]
```

`App.jsx` still lazy-imports `pages/Shelf3D.jsx`; every new module is imported only by the shell or a sibling, so Rollup
keeps them in the `Shelf3D` chunk, and three.js stays only there. The `<h1>` stays in the shell (`PageHeader`), so
`designConsistency.test.js` `H1_ALLOWED` is unchanged.

## Decisions and tradeoffs (my call)

- `ShelfBody`'s composition stays in the shell: with it out, the shell was 181 lines, under the 200-350 AC.
- One hook (`useShelfBody`): its state, refs and effects share values; splitting would thread them through, a behaviour
  risk in a pure move. Hook call order is unchanged.
- The 18 `pages/Shelf3D*.test.jsx` files plus the `components/shelf3d/` suites already pin the page (723+ tests), so no
  characterization suite; they pass unchanged.
- Second opinion: skipped (quota weekly, resets 2026-12-21).

## Before / after (main at a34604de)

| File | Before | After |
|---|---|---|
| `pages/Shelf3D.jsx` | 812 | 344 |
| `components/shelf3d/useShelfBody.js` | | 304 |
| `components/shelf3d/ShelfStage.jsx` | | 133 |
| `components/shelf3d/ShelfTop.jsx` | | 123 |
| `components/shelf3d/ShelfStageActions.jsx` | | 69 |

Non-verbatim spots (everything else moved verbatim; imports, `export` keywords and Prettier reflow change):

1. `useShelfBody.js`: `function ShelfBody({...})` becomes `export function useShelfBody(props)`, destructuring from `props`
   only what the hook body reads; hook order, effect bodies, dep arrays and eslint-disable comments unchanged.
2. The hook ends with a `return { ...props, ... }` of what the JSX reads.
3. `wantPanel`, `drawer`, `listBlock` JSX sit in the shell's `ShelfBody` after the hook call; `stageBlock` JSX is in
   `ShelfStage.jsx`. `useRef(canvasLayer)` and `useCanvasReady` stay in the hook, so hook order holds.
4. `toGames`: `import('./Games.jsx')` becomes `import('../../pages/Games.jsx')`, the same module (dynamic import).
5. The `origin` ref is destructured as `origin: originRef` in the shell and `ShelfStage`, written as `originRef.current`
   (the `react-hooks/immutability` lint rule rejects writing `.current` on a hook's returned value).
6. Overlay buttons are `ShelfStageActions({ body })`; the `railed && target != null &&` guard stays in the shell.
7. `ShelfStage`, `ShelfTop`, `ShelfStageActions` take `{ body }` and destructure; `ShelfTop` wraps the sibling elements
   in a fragment; `ShelfBody(props)` calls `useShelfBody(props)`.
8. `NO_ENTRIES` is private to the hook file; `STAGE_ID` and `LIST_ID` are exported from it; `RoomScene = memo(RoomSceneView)`
   moved to `ShelfStage.jsx`.

Build (`VITE_DAILY_SALT=dummy`), main vs branch: `Shelf3D` chunk 1,111.50 kB / gzip 316.88 kB to 1,112.82 kB / 317.19 kB
(+0.31 KB reported by Vite; +0.39 KB at gzip -9: function and hook wrappers and the returned object's names do not
minify); entry `index-Bco10w8o.js` byte-identical (120.13 kB gzip); no other chunk changes beyond hash noise (raw sizes
identical); total JS gzip (gzip -9, 194 files) 1,024,254 to 1,024,683 bytes (+429). three.js (`WebGLRenderer`) appears
only in the `Shelf3D` chunk on both. `check-entry-chunk.mjs` passes. No new chunk.

Prerender with real data (`npm run snapshot`, 122 items, same snapshot on both trees): 363 routes, 514
`dist/**/*.html` files, 0 differences after normalising asset hashes.

## Tasks

1. Move the code (done). 2. Prerender proof, sizes, `wc -l`, Opus final review (no Critical or Important; five Minor cosmetic notes left: duplicated JSDoc, floating file comments, import order, README wording, one `body` prop).

Ship notes: no migration; no backend change.

## Smoke check

The prerender smoke check pins public page output; the prerendered HTML is identical, so it is unaffected.
