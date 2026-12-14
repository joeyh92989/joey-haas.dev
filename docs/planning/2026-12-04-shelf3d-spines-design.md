---
type: design
status: done
kind: feature
mode: auto
---

# Procedural spine textures with theme sync (#714)

Epic: #708. Brief: [`2026-12-03-shelf-3d-cartooney-design.md`](2026-12-03-shelf-3d-cartooney-design.md)
("Procedural Spine Texture Generator"). Spike: [`2026-12-03-shelf-3d-spike.md`](2026-12-03-shelf-3d-spike.md).

## Problem

Each case on the bookcase needs a readable spine (catalogue number, title, year, status)
drawn in the site's palette, that follows the theme and does not leak GPU memory.

## Scope

- **In:** `lib/spineText.js` (pure fitting), `lib/spineTexture.js` (Canvas2D drawing with an
  injected context), `components/shelf3d/useSpineTextures.js` (cache, theme, fonts,
  disposal), and putting the texture on each case's spine face.
- **Out:** front covers (#717); hover/select (#715).

## Solution

```mermaid
flowchart LR
    T[useThemeTokens] --> K{cache key id + theme}
    F[document.fonts.ready] --> D
    K -- miss --> D[drawSpine ctx, item, number, tokens]
    D --> X[CanvasTexture]
    K -- hit --> X
    T -- theme changed --> Z[dispose all, rebuild]
    X --> C[case spine face material]
```

- Canvas 128 × 512 px, portrait, the spine's long side vertical.
- Background `--surface`; a 1 px `--line` border.
- Top strip: catalogue number zero-padded to 3 (`001`) in `--font-mono` (JetBrains Mono),
  `--text`.
- Centre: the title, rotated 90° (reads bottom to top, like an English-language spine),
  in `--font-display` (Source Serif 4). `fitTitle(title, { measure, maxWidth, maxLines: 2,
  sizes: [40 … 18] })` → `{ lines, size }`: the largest size at which the title fits on
  up to two lines broken only at spaces; at the smallest size a word too long for the
  line is ellipsised at the end of the last line, never broken mid-word.
- Bottom: the year (`--font-mono`, `--muted` if the token exists, else `--text`) and a
  status square: filled `--status-active` for `active`, `--text` for `finished`,
  outlined `--line` for the rest, matching `StatusMark`'s rule.
- Textures: `colorSpace = SRGBColorSpace`, `anisotropy` 4, `generateMipmaps` on.
- Cache: a `Map` keyed `${id}:${theme}`; on a theme change every texture of the old theme
  is disposed and the map cleared; on unmount all are disposed. Drawing starts after
  `document.fonts.ready` (plus `document.fonts.load` for the two fonts at the sizes used).

## Decisions and tradeoffs

- **Pure fitting with injected `measure`** (spike: jsdom has no 2D context), and
  `drawSpine(ctx, …)` takes the context, so tests pass a recording fake.
- **Dispose on theme change, not keep both themes** (my call): a theme toggle is rare and
  109 textures at 128 × 512 rebuild in well under a frame budget per batch; keeping both
  would double GPU memory for no visible gain.
- **Rotated title** rather than stacked letters: reads like a real spine and fits more.
- **Design:** the brief stands in for a mockup (my call); the PR carries dark and light
  screenshots.

## Sources

- `frontend/src/styles/tokens.css:178-183` (fonts), `39-122` and `188-251` (colours).
- `frontend/src/components/StatusMark.jsx` (fill rule).
- `frontend/src/lib/useThemeTokens.js`, `lib/shelf3dTheme.js` (#712), `lib/catalogue.js`.

## Open questions

None.

## Smoke check

None (flagged route).

## Plan

### Phase A (starts now; new files only)

#### Task 1: `spineText.js` (TDD)

- `fitTitle` and `padNumber`. Tests with a fake `measure` (`text.length * size * 0.5`):
  short title at the largest size on one line; long title wraps to two lines at a space;
  very long title shrinks; a single word longer than the line at the smallest size is
  ellipsised whole-word-safe; never a line wider than `maxWidth`; empty title.

#### Task 2: `spineTexture.js` (TDD)

- `drawSpine(ctx, { item, number, tokens, fonts })` with a recording fake ctx: background
  fill with `surface`; the number text `"007"`; title lines drawn rotated; the status
  square filled for `active`/`finished`, stroked otherwise; year drawn when present and
  skipped when null.

#### Task 3: `useSpineTextures` cache (TDD)

- `components/shelf3d/useSpineTextures.js` built on a plain `createSpineCache({ make,
  dispose })` (pure, tested): get by id+theme reuses; switching theme disposes all old
  entries; ten theme toggles leave the live count equal to the item count; `clear()`
  disposes all.

### Phase B (after #712 and #713 merge; rebase on `main`)

#### Task 4: spines on the cases

- Give each case box a multi-material (the spine is the `+z` face, toward the camera: in
  #713's layout x is thickness and z is depth; the other faces the plain toon
  material), the spine face a toon material with
  `map` = the spine texture. Set `material.needsUpdate = true` when a map is first
  assigned (the spike's blank-face bug).
- Browser check in `npm run dev` at `/shelf/3d?flags=shelf3d`: dark and light screenshots,
  toggle the theme ten times and confirm `renderer.info.memory.textures` returns to the
  same count (log it in the PR).

Note from #713's review: `Outlined` (from #712) only takes `color`. Add a `fill` prop (a
material or six-material array) so `Case` can pass the spine material for `+z`, leaving
`+x` for #717's cover. Share the ink and edge materials per token and the hull and edge
geometry per shape (four shapes) inside `Outlined`, since per-case fill materials make
the per-case copies of the rest pointless (#713 measured 348 draw calls, ~327 materials).

#### Task 5: dark-theme frame contrast

- #712 shipped with dark planks and ink both `--sunken`, so the frame reads as one dark
  mass and the case outlines show only against the backplate. Try `--line` or `--surface`
  for the dark planks and sides (keep the light theme as it is), and pick whichever gives
  visible ink separation with the spines on. Before/after dark screenshots in the PR.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`.

### Ship notes

No migration, no backend change, no changelog entry (dark).
