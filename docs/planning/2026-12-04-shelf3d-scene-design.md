---
type: design
status: done
pr: 731
kind: feature
mode: auto
---

# Scene, toon material, outlines and the WebGL fallback (#712)

Epic: #708. Brief: [`2026-12-03-shelf-3d-cartooney-design.md`](2026-12-03-shelf-3d-cartooney-design.md)
("Visual Language", "Accessibility & Performance"). Spike:
[`2026-12-03-shelf-3d-spike.md`](2026-12-03-shelf-3d-spike.md) ("Bundle", "Prototype").

## Problem

The view needs its rendering foundation: the 3D libraries, a cel-shaded material on the
site's tokens, ink outlines, live theme sync, and a fallback when WebGL is missing.

## Scope

- **In:** dependencies; the entry-chunk guard for `three`; toon material, gradient map and
  outline helpers; a theme-token hook; the scene (camera, lights, bookcase frame,
  placeholder cases); the WebGL check and error boundary; mounting it in `Shelf3D.jsx`.
- **Out:** real items and case shapes (#713), spines (#714), interaction and
  `OrbitControls` limits (#715).

## Solution

```mermaid
flowchart TD
    P[pages/Shelf3D.jsx, behind FlaggedRoute] --> W{hasWebGL?}
    W -- no --> E[EmptyState + link to /shelf/games?view=spines]
    W -- yes --> B[ShelfErrorBoundary]
    B -- render error --> E
    B --> C[Canvas: Scene]
    C --> T[useThemeTokens: getComputedStyle + MutationObserver on html data-theme]
    T --> M[toon materials + outline colours]
    C --> F[Bookcase frame: planks, sides, backplate]
    C --> X[placeholder cases, replaced by #713]
```

Files (all new unless noted):

| File | What |
|---|---|
| `frontend/package.json`, lockfile | `three@^0.187`, `@react-three/fiber@^9.8`, `@react-three/drei@^10.7` |
| `frontend/scripts/check-entry-chunk.mjs` (edit) + its test | also fail when the entry chunk contains three (a marker string that survives minification, e.g. `"WebGLRenderer"`); message names the lazy boundary |
| `frontend/src/lib/shelf3dTheme.js` | `readTokens(el)` → `{ bg, surface, sunken, line, text, accent, highlight, status: {…}, outline }`; `outline` = `--text` in light, `--sunken` in dark (pure, testable with a stub `getComputedStyle`) |
| `frontend/src/lib/useThemeTokens.js` | hook: `readTokens(document.documentElement)`, re-read on a `data-theme` mutation |
| `frontend/src/lib/webgl.js` | `hasWebGL()` (creates a canvas, tries `webgl2` then `webgl`) |
| `frontend/src/components/shelf3d/toon.js` | `gradientMap(steps = 3)` (`DataTexture`, `NearestFilter`, cached), `toonMaterial(color)`, `outlineMaterial(color)` (`BackSide`, `MeshBasicMaterial`) |
| `frontend/src/components/shelf3d/Outlined.jsx` | a mesh plus its inverted hull, scaled by a fixed world offset (~0.012) |
| `frontend/src/components/shelf3d/Bookcase.jsx` | frame from a `{ rows, bounds, planks }` prop shaped like #713's `layoutShelf` output; placeholder export gives twelve cases on two rows |
| `frontend/src/components/shelf3d/Scene.jsx` | `<Canvas>` (dpr `[1, 2]`, no shadows), one directional key light + ambient, fixed camera for now, background `--bg`, `Bookcase` |
| `frontend/src/components/shelf3d/ShelfErrorBoundary.jsx` | class boundary → `fallback` |
| `frontend/src/pages/Shelf3D.jsx` (edit, after #710 merges) | title and h1 stay; mounts the scene or the `EmptyState` fallback |

## Decisions and tradeoffs

- **Material and colours in one hook** (`useThemeTokens`), so #714 and #715 read the same
  tokens and re-render on a theme change, with no scene reload. Materials are memoised on
  the colour and disposed when it changes.
- **Inverted hull and `EdgesGeometry` crease lines, both**, as the brief specifies: the hull
  gives the silhouette, the edges the creases inside it.
- **Guard by marker string** in `check-entry-chunk.mjs`, as it does for tailwind-merge,
  rather than a size budget: the spike showed the risk is an eager import, not growth.
- **Fallback link** goes to `/shelf/games?view=spines`, per the story.
- **Design:** the brief's visual language and the spike prototype stand in for a mockup
  (my call); the PR carries dark and light screenshots and the chunk sizes.

## Sources

- Spike doc: versions (three 0.187.0, R3F 9.8.2, drei 10.7.9 resolved with React 19.2.8),
  ~255 KB gzip lazy chunk, jsdom has no WebGL or 2D context, `THREE.Clock` deprecation log.
- `frontend/scripts/check-entry-chunk.mjs` (marker pattern).
- `frontend/src/styles/tokens.css:39-122` (dark), `188-251` (light).
- `EmptyState` component in `frontend/src/components/` (find its props before use).

## Open questions

None.

## Smoke check

None (flagged route). E2E console checks: if any spec reads console errors on
`/shelf/3d`, allow the `THREE.Clock` deprecation warning by its exact text.

## Plan

### Phase A (starts now, off `main`; new files only)

#### Task 1: dependencies and the entry-chunk guard

- Install the three packages at the versions above (`npm install --save-exact` is not
  required; match the spike's carets). Extend `check-entry-chunk.mjs`'s markers or add a
  second marker list for three, with a unit test of `findMarkers` (look for its existing
  test file first).
- **Accept:** `npm run build && node scripts/check-entry-chunk.mjs` passes; a test proves a
  chunk containing the three marker fails.

#### Task 2: theme tokens, WebGL check, toon helpers (TDD)

- `shelf3dTheme.js`, `useThemeTokens.js`, `webgl.js`, `toon.js` with tests: tokens per
  theme from a stubbed style; the hook re-reads after `data-theme` flips; `hasWebGL()` is
  false in jsdom; `gradientMap(3)` has 3 texels and `NearestFilter`.

#### Task 3: scene components

- `Outlined.jsx`, `Bookcase.jsx`, `Scene.jsx`, `ShelfErrorBoundary.jsx`. Unit tests only for
  the boundary and the no-WebGL path (mock `../lib/webgl.js`); the canvas itself is
  checked in the browser.

### Phase B (after #710 merges; rebase on `main`)

#### Task 4: mount in `Shelf3D.jsx`

- `hasWebGL() ? <ShelfErrorBoundary fallback={…}><Scene /></ShelfErrorBoundary> : fallback`.
  Test: with WebGL absent the page shows the `EmptyState` and the spines link.
- Browser check: `npm run dev`, open `/shelf/3d?flags=shelf3d`, toggle the theme; capture
  dark and light screenshots; build and record the `Shelf3D` chunk's raw and gzip sizes
  for the PR.
- **Accept:** frame and placeholder cases render, outlines visible in both themes, the
  theme toggle recolours without a reload; `check-entry-chunk` green.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`,
`npm audit --omit=dev` (CI runs an audit; report any new advisory),
`npx playwright test e2e/smoke.spec.js`.

### Ship notes

No migration, no backend change, no changelog entry (dark). New runtime dependencies,
lazy-only.
