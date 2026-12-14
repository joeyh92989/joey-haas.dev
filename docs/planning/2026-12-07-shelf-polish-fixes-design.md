---
type: design
status: done
kind: fix
mode: auto
---

# Shelf and admin polish fixes (#782, #786, #791, #792, #793)

## Problem

A Gemini review (2026-12-07) of the shelf cards waves and Lists admin filed
these; each issue holds the reproduction:

- **#782** FinishedBy's bar track is `bg-border` (`--line`): the `--chart`
  fill is ~1.4–1.7:1 against it, under 3:1, and off the design system's
  `BAR_TRACK` / `BAR_FILL`.
- **#786** `/shelf/games#overview` loaded directly (POP) never scrolls to
  `#overview`; on phones the charts disclosure stays collapsed on arrival.
- **#791** PickBar hand-draws "No. NNN" at 11px instead of
  `<CatalogueNumber>`; OnTheseLists links rely on colour only and are short on
  phones; FinishedBy row links lack the phone hit height; RoomStrip's Tour
  link is 27.8px wide; AdminList's "Back to lists" and "View" lack the phone
  hit height.
- **#792** WantList rows with no link still lift on hover, IGDB links have no
  external mark; Item.jsx keeps a `Lists` crumb to a 404 when the list walk
  fails.
- **#793** AdminLists/AdminList alerts carry no error styling; AdminList h2s
  use 600 on a 500-only serif; the empty entries list skips EmptyState;
  `shelfListClasses.js` uses off-scale 15px.

## Scope

In: the above. Files owned: `components/FinishedBy.jsx`, `pages/Games.jsx`,
`components/shelf3d/PickBar.jsx`, `components/shelf3d/RoomStrip.jsx`,
`components/OnTheseLists.jsx`, `components/WantList.jsx`, `pages/Item.jsx`,
`lib/shelfFrom.js` (only if needed), `pages/AdminLists.jsx`,
`pages/AdminList.jsx`, `components/shelfListClasses.js`, their tests,
`contrast.test.js`.

Out: Shelf3D.jsx and RoomWantList (other PRs in this batch); the changelog
(the 3D page PR carries the batch's bullet).

## Solution and decisions (my calls, auto mode)

1. **#782** Use `BAR_TRACK` / `BAR_FILL` from `overview-classes.js`; add
   FinishedBy to `contrast.test.js` if that test enumerates bar pairs.
2. **#786** Charts start open when the hash is `#overview`, and open when the
   hash changes to it. The scroll runs once the section mounts, on PUSH or on
   a POP with `scrollY === 0` (a fresh load), so Back/Forward restoration is
   untouched.
3. **#791** PickBar uses `<CatalogueNumber>` at `text-xs`; OnTheseLists uses
   the repo's list-link class (underlined) with the phone hit height;
   FinishedBy, RoomStrip Tour and AdminList links get
   `max-[700px]:inline-flex max-[700px]:min-h-11 max-[700px]:items-center`
   (Tour also `min-w-11`), the pattern AdminLists.jsx already uses.
4. **#792** WantList applies the lift/link classes only to link rows;
   external IGDB links get the repo's existing external mark. Item.jsx passes
   `walk.failed ? '' : from` to the trail, so the crumb falls back to Games.
5. **#793** Alerts use the existing admin error class/token; h2s drop to
   `font-medium`; the empty entries list is `<EmptyState>`; 15px snaps to
   `text-sm` (keeps density in list rows).

## Sources

Issues #782, #786, #791, #792, #793; `docs/design-system.md` (bars, type
scale, touch targets, EmptyState, admin errors); `frontend/CLAUDE.md`
(CatalogueNumber).

## Open questions

None blocking.

## Smoke check

No title, header or route change.

## Plan

Test first where vitest can show it; lint and touched tests green before
each commit.

1. **#782 FinishedBy bars.** Test: track/fill use the shared classes;
   contrast test covers the pair. AC: passes.
2. **#786 Overview hash.** Games.jsx. Tests: POP load with `#overview` and
   `scrollY 0` scrolls once mounted; POP with `scrollY > 0` does not; charts
   open on the hash. AC: pass.
3. **#791 type and targets.** PickBar, OnTheseLists, FinishedBy, RoomStrip,
   AdminList. Tests: CatalogueNumber rendered in PickBar; classes present.
4. **#792 rows and crumb.** WantList.jsx, Item.jsx. Tests: non-link row has
   no lift class; failed walk → crumb links to `/shelf/games`.
5. **#793 admin and list classes.** AdminLists.jsx, AdminList.jsx,
   shelfListClasses.js. Tests: alert has error class; empty entries render
   EmptyState.

Ship notes: no migration. Pages pinned by `e2e/visual.spec.js` (Games, game
page, admin) may need the CI-runner baseline regeneration.
