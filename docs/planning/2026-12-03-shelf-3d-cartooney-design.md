---
type: design
status: planned
kind: UI + 3D
mode: gated
---

# Design deck: Cartooney 3D Shelf (`/shelf/3d`)

## Problem

The public shelf (`/shelf/games`, `/shelf/comics`) currently offers two 2D layouts: numbered `RecordCard` grids (`Cards`) and vertical `SpineCard` rails (`Spines`). Both are flat and catalog-like. We want a dedicated, interactive 3D bookcase mode that gives the collection physical presence and playful personality while staying grounded in the site's palette, data model, and bundle constraints.

## Scope

In:
- A dedicated, lazy-loaded Three.js / React Three Fiber 3D bookcase view.
- A cel-shaded ("cartooney") visual language built on `tokens.css` (dark and light themes).
- Procedural spine textures, differentiated case proportions (Switch, disc, comic trade/omnibus), hover/select pull-out mechanics, and an accessible DOM inspection drawer + keyboard navigation fallback.
- Integration with `useSnapshotThenLive('items')` and `catalogueNumbers()`.

Out:
- Modifying the default `Cards` or `Spines` layouts on `/shelf/games` or `/shelf/comics`.
- Real-time physics simulation or realistic PBR materials (wood grain, glossy plastic, soft shadow maps).
- Admin edit controls inside the 3D scene (public showcase only; admin twins stay 2D).
- Backend API changes (unless a future phase adds a CORS-enabled cover proxy for 3D front-cover textures).

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Visual direction | **Cartooney / Cel-shaded zine** | Bold ink outlines, stepped toon shading, and chunky beveled proportions give the shelf unmistakable personality—especially when mixing games and comics—without relying on heavy PBR textures or soft drop shadows. |
| Placement & routing | **Dedicated lazy route `/shelf/3d`** (linked from `SpineTabs` or `SHELF_LINKS`, plus optional `?view=3d` entry) | Keeps `three`, `@react-three/fiber`, and `@react-three/drei` completely out of the main entry chunk (`scripts/check-entry-chunk.mjs`). |
| Palette source | **Live CSS custom properties from `tokens.css`** | Reading `--bg`, `--surface`, `--sunken`, `--line`, `--text`, `--accent`, `--highlight`, and `--status-*` via `getComputedStyle` keeps dark (graphite) and light (warm paper) themes in sync automatically. |
| Spine rendering | **Procedural Canvas2D textures (`THREE.CanvasTexture`)** | Avoids CORS tainting from hotlinked IGDB / Comic Vine cover URLs and guarantees crisp monospace catalogue numbers, titles, and `StatusMark` squares. |
| Cover art on inspection | **DOM side-drawer / card using `CoverImage`** | Hotlinked `cover_url` images render reliably in `<img>` tags without WebGL CORS failures, and give screen-reader and keyboard users full semantic markup. |

## Visual Language: Cel-Shaded Archive

The 3D scene translates the site's paper-and-graphite palette into a stylized comic-zine / indie-game aesthetic:

1. **Stepped Toon Shading (`MeshToonMaterial`)**
   - Uses a custom 2-to-3-step `DataTexture` gradient map (`NearestFilter`) so surfaces break into crisp flat bands rather than smooth gradients.
   - Directional key light + soft ambient fill create clear, graphic light/shadow planes with **zero WebGL shadow maps**.
2. **Bold Ink Outlines**
   - Every case, shelf plank, and prop carries a crisp dark ink outline (`--text` in light mode `#231f1a`, `--sunken` `#232322` or `#141413` in dark mode) using an inverted-hull outline pass (`THREE.BackSide` scaled slightly along normals) paired with `EdgesGeometry` accents on sharp corners.
   - Hovering or selecting a case switches its outline to `--accent` (`#a8321f` light / `#f7a391` dark) or `--highlight` (`#f3dc6b` / `#ffd84a`).
3. **Chunky, Readable Proportions**
   - **Switch / Cartridge cases**: Slimmer width, slightly taller silhouette, subtle top/bottom bevels, optional `--accent` spine band.
   - **Disc cases (PS / Xbox / Wii)**: Standard width and height with a slightly deeper spine.
   - **Comics (Trades / Omnibuses)**: Thicker, slightly varied heights and depths so a row of comics reads like real books rather than identical clones; a few titles can sit stacked horizontally as shelf accents.
   - **Bookcase frame**: Chunky `--sunken` planks with a `--surface` or `--bg` backplate, plus optional low-poly cel-shaded shelf props (e.g., a cartridge or bookend) at the end of incomplete rows.

## Scene & Component Architecture

### 1. Lazy-Loaded Bundle Boundary
- `App.jsx`: `const Shelf3D = lazy(() => import('./pages/Shelf3D.jsx'))`
- Dependencies (to be added when implementation begins): `three`, `@react-three/fiber` (v9, React 19 compatible), `@react-three/drei`.
- `WIDE_ROUTES` in `RootLayout.jsx`, `STATIC_PAGES` in `src/content/pages.js`, `publicRoutes` in `prerender-lib.mjs`, and `render.yaml` updated when the route ships.

### 2. Procedural Spine Texture Generator (`lib/spineTexture.js`)
- Renders onto an offscreen `<canvas>` (e.g., `128 × 512`px):
  - **Background**: `--surface` (or subtle platform tint derived from tokens).
  - **Top strip**: Catalogue number (`001`, `002`, …) in `JetBrains Mono`.
  - **Center**: Vertical title text (`Inter` / `Source Serif 4`), auto-scaled or wrapped cleanly so long titles stay legible.
  - **Bottom**: Release year + `StatusMark` square (`--status-active` green, `--status-finished` ink, `--status-backlog` / `--status-abandoned` muted).
- Caches textures by `${item.id}-${theme}` and disposes them cleanly on unmount or theme toggle.

### 3. Bookcase Layout Engine (`lib/shelf3dLayout.js`)
- Takes the filtered/sorted `items` array from `Games.jsx` / `Comics.jsx` (or combined).
- Computes `[x, y, z]` slot positions across shelves (e.g., 14–18 items per row depending on case thickness), stacking rows vertically with consistent plank spacing.
- Returns shelf plank bounding boxes and camera preset targets (`All`, `Games`, `Comics`, `Playing`, `Favorites`).

### 4. Interactive Mechanics
- **Orbit & Pan**: `OrbitControls` constrained to a front-facing hemisphere (`minAzimuthAngle`, `maxAzimuthAngle`, `minPolarAngle`, `maxPolarAngle`) so visitors never clip behind the bookcase.
- **Hover**: Pointer over a case pops it forward along `+Z` with a snappy spring curve and lights up its outline in `--accent`.
- **Click / Select**: Pulls the case further forward and rotates it ~35° toward the camera, while opening a clean **Inspection Drawer** beside (or below on mobile) the canvas.
  - The drawer displays `CoverImage`, title, catalogue number, `StatusMark` + status word, rating, year/creator, and a primary link to `itemPath(item)`.
  - Includes `Previous` / `Next` step buttons to flip through the shelf without re-clicking.
- **Filter & Search Sync**: A compact top bar (reusing `Input` and `FilterChips` / `ResultBar`) lets visitors search or filter; non-matching cases either dim/desaturate or recess slightly so matches pop forward.

## Accessibility & Performance

- **Keyboard & Screen-Reader Parity**: A WebGL `<canvas>` is opaque to assistive tech. Alongside the canvas, maintain an accessible item list / search combobox (or "List view" toggle / skip-to-list link) synced with the selected item so keyboard users can arrow/tab through every game and open its inspection card.
- **Reduced Motion**: Read `window.matchMedia('(prefers-reduced-motion: reduce)')`; when active, snap pull-out positions and camera presets immediately instead of animating.
- **Theme Switching**: Listen for `data-theme` attribute mutations on `<html>` (`MutationObserver`) to regenerate `CanvasTexture`s and update material/outline colors live without reloading the scene.
- **WebGL Fallback**: Wrap the canvas in an error boundary + WebGL support check; if WebGL is unavailable, fall back gracefully to `EmptyState` with a direct link to `/shelf/games?view=spines`.

## Open Questions (to resolve before coding)

1. **Scope of items**: Should `/shelf/3d` show **Games + Comics together** on one unified bookcase (with section presets), or start with **Games only**?
2. **Entry point**: Should it be a top-level tab in `SpineTabs` (`3D Shelf`), a third button in `LayoutToggle` (`Cards | Spines | 3D`), or a link in the shelf header?
3. **Front cover art in 3D**: Start with the **DOM Inspection Drawer** (zero CORS issues, fastest to ship), or also add a lightweight `/api/public/cover-proxy` endpoint later so pulled-out 3D cases show the actual cover art on their front face?
4. **Props & flair**: Keep the shelves strictly to cases + books, or include small cel-shaded shelf props (e.g., a handheld/cartridge, bookends, stacked trades) on empty shelf space?

## Implementation Milestones (when ready to build)

1. **Milestone 1 — Scene & Toon Material Spike**: Install `three`, `@react-three/fiber`, `@react-three/drei`; build the lazy `/shelf/3d` route, cel-shader material + inverted-hull outline helper, and static test cases.
2. **Milestone 2 — Data & Procedural Spines**: Wire `useSnapshotThenLive('items')`, `catalogueNumbers()`, and the Canvas2D spine texture generator with live `dark`/`light` theme sync.
3. **Milestone 3 — Interaction & Inspection Drawer**: Add hover/click pull-out animations, `OrbitControls` constraints, camera presets, and the accessible DOM inspection drawer (`CoverImage` + `itemPath`).
4. **Milestone 4 — Polish, Tests & Docs**: Add search/filter integration, `prefers-reduced-motion` handling, WebGL fallback, `docs/design-system.md` + `prerender-lib.mjs` + `render.yaml` updates, and `frontend/changelog.md` entry.
