---
type: design
status: done
pr: 728
kind: feature
mode: auto
---

# Extract the games shelf pipeline into a hook (#711)

Epic: #708 (3D shelf). Spike: [`2026-12-03-shelf-3d-spike.md`](2026-12-03-shelf-3d-spike.md).

## Problem

The games shelf's data read, filter, search, sort and catalogue numbering are inline in
`frontend/src/pages/Games.jsx` (lines 137–289). The 3D view (#713, #718) needs the same
visible list and the same catalogue numbers. Copying the chain would let the two views
drift (the admin twin `AdminCollection.jsx:800-818` is already a copy).

## Scope

- **In:** a `useGamesShelf` hook in `frontend/src/lib/useGamesShelf.js` and its tests;
  `Games.jsx` rewritten to call it with identical output.
- **Out:** any change to what the shelf shows; `Comics.jsx`; `AdminCollection.jsx` (its
  copy stays, a later chore if wanted); the `view` (layout) URL param, size and dim
  prefs, `chartsOpen`, `narrow`, `isStale` and `GamesFigures`, which belong to the page.

## Solution

```mermaid
flowchart LR
    S[useSnapshotThenLive items + stats] --> T[type === game]
    T --> N[catalogueNumbers: all games]
    T --> Q[searchItems q] --> F[filterItems] --> G[filterByTags] --> O[sortItems sort, seed]
    O --> V[visible]
    T --> C[chip groups + counts]
```

`useGamesShelf()` returns:

| Key | From Games.jsx today |
|---|---|
| `itemsRead`, `statsRead`, `failed`, `liveItems`, `retry`, `stats` | 137–149 |
| `items` (all games), `numbers` (`Map` id → number, over all games) | 142, 232 |
| `query`, `setQuery` (seeded from and re-synced to `?q=`, never written back) | 155–176 |
| `filters`, `setFilters`, `sort`, `setSort`, `seed`, `setSeed` | 150, 177–178 |
| `groups` (status, tag chips, platform) and `toggles` (the Want toggle, with its count) | 230–262 |
| `visible`, `filtered`, `pagingKey` | 263–277 |
| `reset()` (filters and query back to defaults) | 284–287 |

The page keeps `clearAll`, now `reset()` then focusing its own `searchField` ref.

## Decisions and tradeoffs

- **Hook lives in `lib/`** as `useGamesShelf.js`, matching `useSnapshotThenLive.js` and
  `useLiveRead.js`; there is no `src/hooks`.
- **Chip groups go in the hook** (my call). #718 needs the same chips on the bookcase; the
  groups also depend on `filters` (selected state), which the hook owns. The labels they
  carry (`moreLabel`) come along as today; the page passes nothing in.
- **The hook computes derived values unconditionally**, before the page's loading early
  return (rules of hooks). With no items yet, everything is empty, which costs nothing.
- **`?q=` stays read-only** and `?view=` stays in the page: the 3D route does not use the
  Cards/Spines switch.
- **No change to lib helpers** (`shelf.js`, `tags.js`, `catalogue.js`): `Comics.jsx`
  shares `catalogueNumbers` and the tag helpers.

## Sources

- `frontend/src/pages/Games.jsx:137-289` (pipeline), `200-228` (loading return).
- `frontend/src/lib/shelf.js`, `lib/tags.js`, `lib/catalogue.js` (composed helpers).
- `frontend/src/lib/useSnapshotThenLive.test.jsx`, `useLiveRead.test.jsx` (hook test pattern);
  `useHashFocus.test.jsx` (`MemoryRouter` with `initialEntries`).

## Open questions

None.

## Smoke check

None changes: no title, header or route.

## Plan

### Task 1: `useGamesShelf` with tests (TDD)

- **Files:** create `frontend/src/lib/useGamesShelf.js`, `frontend/src/lib/useGamesShelf.test.jsx`.
- Move lines 137–149, 150, 155–158, 171–178, 230–287 (minus the focus call) of
  `Games.jsx` into the hook as written, keeping the same constants (`NO_ITEMS`,
  `NO_GAME_FILTER`, `TAG_LIMITS`, group labels): move them, do not duplicate them.
- Tests (`renderHook` with a `MemoryRouter` wrapper; mock `readSnapshot` and stub `fetch`
  as `useSnapshotThenLive.test.jsx` does):
  - only `type === 'game'` items are returned;
  - numbers cover all games by `created_at` and do not change when a search, filter or
    sort narrows `visible`;
  - search (`?q=` seeds `query`; `setQuery` narrows; accent-folded match);
  - a status filter and a tag filter narrow `visible`, and `filtered` turns true;
  - each sort value and direction; `random` is stable for a given `seed`;
  - `pagingKey` changes with filters, query, sort and seed;
  - `reset()` restores defaults.
- **Accept:** new tests pass; `Games.jsx` untouched in this task still passes.

### Task 2: `Games.jsx` uses the hook

- **Files:** `frontend/src/pages/Games.jsx`.
- Replace the moved code with one `useGamesShelf()` call and destructuring; keep `view`,
  prefs, `narrow`, `chartsOpen`, `mountedAt`, `searchField` and the render as they are.
  `clearAll` = `reset()` + `searchField.current?.focus()`.
- **Accept:** `Games.test.jsx` passes with **no edits to it**; `git diff` of the file shows
  only removals and the hook call; the rendered page is unchanged
  (`e2e/shelf-chrome.spec.js`, `e2e/shelf-lists.spec.js`, `e2e/followups-598.spec.js`
  and `e2e/visual.spec.js` pass after a fresh build).

### Task 3: checks

- From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
  `VITE_DAILY_SALT=local npm run build`, then the four e2e specs above.

### Ship notes

No migration, no backend change, no changelog entry (no visible change), no new route.
