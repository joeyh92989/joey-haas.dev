---
type: plan
status: done
kind: fix
mode: auto
---

# Public pages import only public class modules, 2026-12-11

## Problem

#877: public pages and shared components import class strings from mixed admin class modules
(`adminPageClasses.js`, `adminFormClasses.js`, `comicAdminClasses.js`, `intakeClasses.js`), so a
visitor downloads admin chunks. `check-entry-chunk.mjs` guards only six public route chunks
against three admin modules, and cannot see an eager page's leak at all: Rollup folds a module
the entry and a lazy page both import into the entry chunk, so no chunk of that name exists.

Found by grep and a source import graph from `App.jsx`: `Stats` (changelog and site-stats
strings), `Item` (playthroughs, `LOAD_STATE`), `Now` (eager, `NOW_RSS`), `ComicVolume`,
`SingleBookCard` (via Item), `LoadState` and `AgainTag` (eager-adjacent), `PlaythroughTable`
(via Item), `PickList` (via Next) and `ConfidenceBadge` (via IntakeDemo, `CONF`).

## Scope

In: move the strings public code uses into public modules, values unchanged; extend the guard.
Out: any visual change, the admin look, `wrapUpClasses.js` (shared with Next, not admin-only).

## Solution

Move, with the same values, and import directly from the new place everywhere:

- `sharedClasses.js`: `LOAD_STATE`, `NOW_RSS`, `AGAIN_TAG` (eager files use them).
- `statsClasses.js` (new): `SITE_STATS`, `SITE_STATS_STATUS`, `CHANGELOG_LIST`, `CHANGES_FEED`.
- `pickListClasses.js` (new): `PICKS_H`, `PICKLIST`, `PICKLIST_COVER`, `PICKLIST_TEXT`.
- `detail-classes.js`: `ITEM_PLAYTHROUGHS`, `PLAYTHROUGHS_WRAP`, `PLAYTHROUGHS_TABLE`,
  `PLAYTHROUGHS_NOTE`, plus `SECTION_BOX` and `SECTION_HEAD` (the admin module imports them).
- `comicClasses.js`: `COMIC_VOLUME`, `EDITION_NEIGHBOUR_HOVER`, `SINGLE_BOOK*`.
- `intakeDemoClasses.js`: `CONF`, `CONF_STATE`.

Guard (`scripts/check-entry-chunk.mjs`): `PUBLIC_CHUNKS` covers every lazy public page of
`App.jsx`; `EAGER_PAGES` names the pages in the entry chunk, and the entry chunk is checked too;
`ADMIN_CLASS_CHUNKS` lists every admin-only class module. The script's test fails when `App.jsx`
gains a public page that is not listed, and walks the source import graph from `App.jsx`, the
eager pages and every public page, which catches the eager leak the chunk graph cannot.

## Tasks

1. Move the constants and re-point imports (admin files too), fix the one test that imported `CONF`.
2. Extend the script, its list constants and its test; update `frontend/CLAUDE.md`.
3. Prove the guard fails on a reintroduced leak (a lazy page and an eager page), then restore.
4. Lint, prettier, full `npm test`, build, `check-entry-chunk`.

## Ship notes

No migration. No changelog entry: nothing a visitor sees changes (class values are identical).
No smoke check: no titles, headers or routes change.
