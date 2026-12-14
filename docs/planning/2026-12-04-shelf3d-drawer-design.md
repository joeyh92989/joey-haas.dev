---
type: design
status: done
kind: feature
mode: auto
---

# Inspection drawer and accessible list (#716)

Epic: #708. Brief: [`2026-12-03-shelf-3d-cartooney-design.md`](2026-12-03-shelf-3d-cartooney-design.md)
("Click / Select", "Keyboard & Screen-Reader Parity").

## Problem

A canvas is opaque to assistive tech and keyboards. The selected game needs a DOM drawer,
and every game must be reachable without the canvas.

## Scope

- **In:** `InspectDrawer` (the selected game's card, Previous/Next, close), `ShelfList` (an
  accessible list of the visible games, synced with the selection), a skip link, focus
  handling, the page layout around the canvas, axe in the admin e2e.
- **Out:** covers on the 3D case (#717), search UI (#718).

## Solution

```mermaid
flowchart LR
    S[SelectionContext #715] <--> Scene[3D cases]
    S <--> L[ShelfList: listbox of visible games]
    S --> D[InspectDrawer: selected game]
    D -- Previous/Next --> S
    K[Skip link: Skip to the list] --> L
```

- **Page layout** (`Shelf3D.jsx`): a two-column grid on `md` and up: canvas left, a side
  column right holding the drawer (when a game is selected) above the list; on a phone,
  one column: canvas, drawer, list. The skip link ("Skip to the list of games") sits
  before the canvas and is visible on focus, using the site's existing skip-link pattern
  (`RootLayout.jsx`).
- **`ShelfList`** (`components/shelf3d/ShelfList.jsx`): `role="listbox"` with
  `aria-activedescendant`, one `role="option"` per visible game (catalogue number, title,
  status word), `aria-selected` on the selection. Up/Down/Home/End move the active
  option and select it (the 3D case follows); Enter opens the drawer and moves focus into
  it. A click selects. The active option scrolls into view.
- **`InspectDrawer`** (`components/shelf3d/InspectDrawer.jsx`): a `region` labelled by
  the title: `CoverImage`, title, `No. 007`, `StatusMark` with the status word, `Rating`,
  year and creator, a primary link to `itemPath(item)` ("Open the game page"), Previous
  and Next buttons over the visible list (disabled at the ends), and a Close button. Not modal (the scene stays usable), so no
  focus trap: focus moves to the drawer heading on open and back to where it came from
  (the list option, or the canvas wrapper) on close; Escape closes it.
- **Tap targets** ≥ 44 px on a phone for list options and drawer buttons.

## Decisions and tradeoffs

- **Listbox over a list of buttons** (my call): one tab stop, arrow keys as the story asks,
  and the selection maps to `aria-selected`.
- **Drawer is a region, not a dialog** (my call): it sits beside the scene and does not
  block it; a modal would fight the orbiting canvas.
- **Presentational first**: drawer and list take props (`items`, `numbers`, `selectedId`,
  `onSelect`, `onClose`), so Phase A builds them before #715's context merges; Phase B
  wires them to `useShelfSelection()`.
- **Design:** the brief's drawer contents and the site's existing card parts
  (`CoverImage`, `StatusMark`, `Rating`, `RecordCard` styles) stand in for a mockup (my
  call); the PR carries desktop and phone screenshots, drawer open and closed.

## Sources

- `frontend/src/components/CoverImage.jsx`, `StatusMark.jsx`, `Rating.jsx`,
  `RecordCard.jsx`; `frontend/src/lib/spinePaths.js:45` (`itemPath`).
- `frontend/src/layouts/RootLayout.jsx` (skip link).
- `frontend/e2e/admin-site.spec.js` (the `/shelf/3d` admin test from #710) and the repo's
  axe helper for e2e (`e2e/a11y.spec.js`).
- WAI-ARIA Authoring Practices, listbox pattern.

## Open questions

None.

## Smoke check

None (flagged route).

## Plan

### Phase A (starts now; new files only)

#### Task 1: `ShelfList` (TDD)

- Props `{ items, numbers, selectedId, onSelect, onOpen }`. Tests: renders an option per
  item with number and title; `aria-selected` on the selection; ArrowDown/Up/Home/End call
  `onSelect` with the right id (clamped at the ends); Enter calls `onOpen`; click selects;
  axe (`lib/axe.test-util.js`) clean.

#### Task 2: `InspectDrawer` (TDD)

- Props `{ item, number, prevId, nextId, onSelect, onClose, returnFocus }`. Tests: shows
  every field (and hides rating/year/creator when absent); the link goes to
  `itemPath(item)`; Previous/Next call `onSelect` and are disabled at the ends; Escape and
  Close call `onClose`; focus lands on the heading on mount; axe clean.

### Phase B (after #715 merges; rebase on `main`)

#### Task 3: page layout and wiring

- `Shelf3D.jsx`: grid layout, skip link, `ShelfList` and `InspectDrawer` on
  `useShelfSelection()`; Previous/Next over `visible`; focus return on close.
- Admin e2e (`e2e/admin-site.spec.js`): select a game from the list with the keyboard,
  drawer shows its title, Next moves it, Escape closes and focus returns; axe on
  `/shelf/3d` with the drawer open and closed (copy how `a11y.spec.js` runs axe).
- Browser check: desktop and 390 px phone screenshots, drawer open and closed, both themes.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`,
`npm run e2e:admin -- e2e/admin-site.spec.js` (local Postgres).

### Ship notes

No migration, no backend change, no changelog entry (dark).
