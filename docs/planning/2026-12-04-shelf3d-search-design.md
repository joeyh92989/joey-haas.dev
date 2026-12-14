---
type: design
status: done
kind: feature
mode: auto
---

# Search and filter on the bookcase (#718)

Epic: #708. Brief: [`2026-12-03-shelf-3d-cartooney-design.md`](2026-12-03-shelf-3d-cartooney-design.md)
("Filter & Search Sync").

## Problem

Visitors should be able to search and filter the bookcase the way they do the games
shelf, with non-matching cases dimmed in place rather than the shelf reflowing.

## Scope

- **In:** the toolbar above the canvas (the games shelf's own `ShelfToolbar` and
  `ResultBar`), a shelf order that does not change with filters, the matched state on
  each case (dim and recess), the accessible list showing matches only.
- **Out:** filters the games shelf does not have; a URL for filters (the games shelf keeps
  only `?q=` in the URL, read-only, and `?view=`; the 3D view matches that).

## Solution

```mermaid
flowchart LR
    H[useGamesShelf] --> O[shelfOrder: items sorted by sort, unfiltered]
    H --> V[visible: search + filters + sort]
    O --> L[layoutShelf order, aspect]
    V --> M[matched: Set of ids]
    L --> C[Case slot, matched]
    M --> C
    M --> A[ShelfList: matches only]
    V --> R[ResultBar count = matched.size]
```

- `useGamesShelf` gains `ordered`: all games sorted by the current sort (and seed), with
  no search or filter applied. `visible` stays as it is, so `/shelf/games` is unchanged.
- The page lays out `ordered` (memo key: ids in order + aspect), so a search never moves
  a case. `matched = new Set(visible.map(id))`.
- `Case` takes `matched` (boolean). Unmatched: z −0.25 (recessed), fill and spine
  desaturated toward `--bg` by 70 %, ink at 40 % opacity, not hoverable or selectable
  (pointer events ignored). With no filter active (`filtered === false`), every case is
  matched. Under reduced motion the recess snaps.
- Selection: if the selected game stops matching, the selection clears.
- The toolbar: `ShelfToolbar` and `ResultBar` as `Games.jsx` renders them (search field,
  status, tag and platform chips, Want toggle, sort, clear-all), minus the size and dim
  controls that only apply to the 2D grids. `ResultBar`'s count is `visible.length`,
  equal to the lit cases.
- `ShelfList` (#716) receives `visible`, so it lists matches only.

## Decisions and tradeoffs

- **`ordered` in the hook** (my call): the sort is shared with the games shelf, and the
  order must survive filtering; computing it once in the hook keeps the two views
  consistent. Cost: one more sorted copy of ~109 items per render.
- **Filters stay out of the URL** (my call): the story says "the same URL parameters as
  `/shelf/games`", and that page keeps only `?q=`. Moving between the views keeps `?q=`
  and resets the rest, like today.
- **Unmatched cases are not interactive**: hovering a dimmed case would contradict the
  filter.

## Sources

- `frontend/src/pages/Games.jsx:265-300` (`ResultBar`, `ShelfToolbar` usage),
  `frontend/src/components/ShelfToolbar.jsx`, `ResultBar.jsx`, `FilterChips.jsx`.
- `frontend/src/lib/useGamesShelf.js` (#711).
- #713's review: lay out an unfiltered, sorted list; `visible` as a match set.

## Open questions

None.

## Smoke check

None (flagged route).

## Plan

### Phase A (starts now)

#### Task 1: `ordered` in `useGamesShelf` (TDD)

- **Files:** `frontend/src/lib/useGamesShelf.js`, `useGamesShelf.test.jsx`.
- Tests: `ordered` has every game whatever the filters and query; it follows `sort` and
  `seed`; `visible` is unchanged; `Games.test.jsx` passes unedited.

#### Task 2: matched state helpers (TDD)

- **Files:** `frontend/src/lib/shelf3dMatch.js` (+ test): `matchSet(visible, filtered)` →
  `null` (all match) or a `Set`; `isMatched(set, id)`; `dimColor(hex, bgHex, amount)`.

### Phase B (after #713, #715 and #716 merge; rebase on `main`)

#### Task 3: toolbar, dimming and the list

- `Shelf3D.jsx`: toolbar above the canvas; lay out `ordered`; pass `matched` to each
  `Case`; `ShelfList` gets `visible`; clear the selection when it stops matching.
- `Case.jsx`: the matched/unmatched look and recess; no pointer events when unmatched.
- Admin e2e (`e2e/admin-site.spec.js`): search for one game, `ResultBar` shows 1, the
  list shows only it; clearing restores the count.
- Browser check: a search with a few matches, dark and light screenshots.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`,
`npm run e2e:admin -- e2e/admin-site.spec.js`.

### Ship notes

No migration, no backend change, no changelog entry (dark).
