---
type: design
status: done
kind: feature
mode: auto
---

# Bookcase layout engine and case shapes (#713)

Epic: #708. Brief: [`2026-12-03-shelf-3d-cartooney-design.md`](2026-12-03-shelf-3d-cartooney-design.md)
("Chunky, readable proportions", "Bookcase layout engine"). Spike:
[`2026-12-03-shelf-3d-spike.md`](2026-12-03-shelf-3d-spike.md).

## Problem

The 3D view needs every visible game in a slot on the bookcase, in a case whose shape
reads as its format, with rows that fill by thickness and grow with the list.

## Scope

- **In:** `frontend/src/lib/shelf3dLayout.js` (pure) and its tests; a `Cases` scene
  component placing the real games from `useGamesShelf` as plain toon boxes.
- **Out:** spine artwork (#714), hover/select (#715), the scene frame and materials (#712).

## Solution

```mermaid
flowchart LR
    V[useGamesShelf visible] --> L[layoutShelf visible]
    L --> S[slots: id, position, size, shape, row]
    L --> P[planks: position, size]
    L --> C[cameras: all, playing, favorites]
    S --> X[Cases.jsx toon boxes]
```

Units: **1 world unit = 10 cm**. The bookcase is centred on x = 0, the front plane at
z = 0, rows stacked from the top down so the first items sit at eye level.

| Shape | Chosen for | Thickness (x) | Height (y) | Depth (z) |
|---|---|---|---|---|
| `switch` | `platform` starts with "Nintendo Switch" (Switch, Switch 2) | 0.11 | 1.72 | 1.05 |
| `n64` | `platform === 'Nintendo 64'` (cardboard box, spine out) | 0.34 | 1.28 | 1.85 |
| `disc` | `disc_format` set, or a PlayStation/Xbox/Wii/GameCube platform | 0.15 | 1.70 | 1.35 |
| `default` | anything else, including no platform | 0.15 | 1.70 | 1.35 |

```js
layoutShelf(items, { aspect = 4 / 3, rowWidth, gap = 0.012 } = {}) → {
  slots: [{ id, index, row, shape, size: [x, y, z], position: [x, y, z] }],
  planks: [{ row, position, size }],
  rows,            // count, ≥ 1 even when empty (the frame still draws one shelf)
  bounds: { width, height },
  cameras: { all, playing, favorites }, // { position: [x,y,z], target: [x,y,z] }
}
shapeFor(item) → 'switch' | 'n64' | 'disc' | 'default'
```

- Rows fill left to right in list order until the next case would pass `rowWidth`; then a
  new row. Cases stand on their plank (`y = plankTop + height / 2`). Backs align at
  `z = -1.9` (the backplate sits at -1.95), so a case's front face is at
  `-1.9 + depth`: the deep N64 boxes jut forward, which reads well.
- Row pitch = tallest shape in the whole layout (1.72) + plank thickness 0.08 + clearance
  0.18.
- `cameras.all` frames `bounds`; `playing` and `favorites` frame the slots with
  `status === 'active'` (the real status name, shown as "Playing") / `favorite` (falling
  back to `all` when none match).
- Width from aspect (changed in review: a fixed 2.6 gave a 2.6 x 17.8 column in a 4:3
  canvas): without `rowWidth`, the width is the one in 2.6..12 (0.1 steps) whose framed
  width (+0.2 for the sides) over height is closest to `aspect`; short lists stay at 2.6
  on one row. `Shelf3D` measures the canvas wrapper (`useElementAspect`, bucketed to 0.1,
  `aspect-[3/4]` below `md`, `4/3` from `md`, `max-h-[75vh]`) and passes it in. Today's
  109 games: 3 rows of about 7.4 units at 4/3, 4 rows at 3/4.
- Phase A decisions: y = 0 is the underside of the lowest plank; row 0 is the top row;
  plank top of row r is `(rows - 1 - r) * pitch + 0.08`. Rows are left-aligned from
  `x = -rowWidth / 2`, so `bounds.width = rowWidth` and `bounds.height = rows * pitch`
  (pitch 1.98). Planks are `[rowWidth, 0.08, 2.0]` at `z = -0.9` (back at -1.9, flush
  with the case backs, 0.04 clear of the backplate's front face). Cases sit 0.03 above
  their plank (the outline hull is 0.028), the inset #712 uses. `Bookcase` adds the
  ceiling (0.08, top at `bounds.height`), sides and backplate. Cameras use the scene's
  24 degree field of view (`CAMERA_FOV`, shared with `Scene`), the given `aspect`, the
  eye rise `FitCamera` uses, a 1.1 margin with 0.3 padding and a 2.4 minimum framed
  height, looking from `[cx, cy + 0.6, -0.9 + distance]` at `[cx, cy, -0.9]`; they are for later
  stories (#715), while the scene's `FitCamera` frames the whole case with `frameOf`.
- 109 games with today's mix (77 Switch at ~0.12, 31 N64 at ~0.35) is about 9 rows.

## Decisions and tradeoffs

- **Shape by platform first** (my call): live data (2026-12-04) has 109 games:
  63 Switch, 14 Switch 2, 31 N64, 1 with no platform; `physical_format` is `game_card` or
  null; `disc_format` is always null. An N64 big box is the format most of them are on
  the shelf in, and it varies the silhouette.
- **Pure function, no three import**: testable in jsdom and reusable by #715 and #718.
- **Backs aligned** rather than fronts: the deeper N64 boxes jut forward, like a real shelf.
- **Design:** the brief and the spike prototype stand in for a mockup (my call); the PR
  carries a screenshot.

## Sources

- Live `/api/public/items`, 2026-12-04 (platform and format counts above).
- `frontend/src/lib/useGamesShelf.js` (#711) for `visible`; `frontend/src/lib/catalogue.js`.
- Brief, "Chunky, Readable Proportions" and "Bookcase Layout Engine".

## Open questions

None.

## Smoke check

None (flagged route).

## Plan

### Phase A (starts now, off `main`)

#### Task 1: `shelf3dLayout.js` (TDD)

- **Files:** `frontend/src/lib/shelf3dLayout.js`, `frontend/src/lib/shelf3dLayout.test.js`.
- Tests: empty list (no slots, one plank, cameras defined); one item; a full row then the
  wrap; a mixed Switch/N64/default row (widths add up, no overlap, all within
  `rowWidth`); `shapeFor` for each platform rule; 109 items in today's mix (77 Switch,
  31 N64, 1 none) give 9 ± 1 rows and every slot inside `bounds`; `playing`/`favorites`
  cameras fall back to `all` when nothing matches; positions are deterministic.
- **Accept:** tests green; no import of `three`.

### Phase B (after #711 and #712 merge; rebase on `main`)

#### Task 2: `Cases` in the scene

- **Files:** `frontend/src/components/shelf3d/Cases.jsx` (+ test of the pure mapping if
  any), and the one-line mount in the scene component #712 adds; replace #712's
  placeholder cases.
- Reads `visible` from `useGamesShelf()`, runs `layoutShelf`, renders one box per slot with
  #712's toon material and outline helpers; planks from `planks`.
- **Accept:** `/shelf/3d?flags=shelf3d` in `npm run dev` shows the real games in rows
  (screenshot in the PR); unit tests and build green.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`.

### Ship notes

No migration, no backend change, no changelog entry (dark).
