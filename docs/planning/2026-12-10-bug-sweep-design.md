---
type: design
status: done
pr: 802
kind: ui-ux / fix
mode: auto
---

# Bug sweep, 2026-12-10 (#703, #794, #795, #796)

The four open stories under `Epic: Bugs and backlog` (#366), shipped as one PR to keep
deploys (and Render pipeline minutes) down.

## Problem

| Issue | What is wrong |
|---|---|
| #703 | `/shelf/games` at 1440×900: chrome above the grid pushes `ShelfControls` to the fold and the whole `PosterGrid` below it; `NowPlaying`'s `<h2>` renders uppercase (`STAT_HEAD`), breaking the sentence-case heading rule. |
| #794 | `/shelf/3d` has no `SpineHeader` (owner byline + shelf tabs) unlike every other shelf page; `RoomFacts` shows Now playing, In the console and the Tally board as plain text, with no way to open them where the 3D objects are not clickable. |
| #795 | `ActivityPanel` on a one-day game prints the same date at both ends of the axis and says "between X and X" to screen readers; `RecordHeader` leaves a ~70px empty band between the lede and the rating when there is no take. |
| #796 | `check-entry-chunk.mjs` `PUBLIC_CHUNKS` omits `Lists` and `ShelfList`; `get_public_list` runs two empty-set queries for a list with no public entries. |

## Scope

In: the four issues as filed. Out: anything else on those pages; #720 (flag removal, due ~2026-12-14),
#721 (deferred).

## Solution and decisions (all "my call", auto mode)

- **#703**: `NowPlaying` heading takes sentence case: drop `uppercase` for that heading (use the
  section-heading class the overview headings use, or `STAT_HEAD` without `uppercase`; no global change to
  `STAT_HEAD` unless every use is a heading). Tighten the vertical rhythm above the grid on desktop so the
  first `PosterGrid` row starts above 900px at 1440×900 with a single now-playing game: reduce margins
  between figures / now-playing / shelf links / search / result bar, and keep the single-item now-playing cover
  compact. Measured with Playwright on a local build with the snapshot; the target is the first card's top
  edge `< 900` at 1440×900.
- **#794**: render `<SpineHeader />` above `PageHeader` in `Shelf3D.jsx`, as `Lists.jsx` does. If the room's
  canvas sizes itself from the viewport, check it still fits and the tab bar does not overlap. `RoomFacts`
  links Now playing and In the console to `itemPath(game)` (with the shelf's `withFrom` params, as the
  sheet's open link does) and adds an "Overview" link to `shelf3dRail.overviewTo` beside the tally figures.
  Links get `max-[700px]:min-h-11` targets (44px rule). `RoomFacts` takes the game objects it needs to build
  the path; copy for the new link lives in `content/shelf3d.js`.
- **#795**: when the panel covers one day (`first === lastDay`), render one date on the axis and the
  screen-reader line `Played on <date>.`; otherwise unchanged. `RecordHeader`: the right column becomes one
  flex column (heading then rating) beside the cover on desktop, so no row stretches to the cover's height
  between them; phone layout unchanged.
- **Mockups:** none. These are corrections to existing components to rules already in
  `docs/design-system.md` and `docs/voice.md`; there is no new direction to choose. The finish review compares
  before/after screenshots at 1440×900 and 390×844 in both themes instead.
- **#796**: add `'Lists'` and `'ShelfList'` to `PUBLIC_CHUNKS`; `get_public_list` returns
  `entries=[]` before `_run_dates` / `_last_played` when there are none, with a test that the two helpers are
  not called.

## Smoke check

`smoke.sh` pins page titles and routes; nothing here changes either. Visual baselines move for Games, the
3D shelf, a game page, and Home (new changelog date): regenerate on the CI runner
(`update-visual-baselines.yml --ref 366-bug-sweep-dec`), open the PNGs, then push an empty commit.

## Sources

- Issues #703, #794, #795, #796; `docs/design-system.md:48-58,174,567`; `docs/voice.md:71`
- `docs/learnings.md`: 2026-12-07 (changelog moves Home baselines; baseline bot commit needs an empty commit),
  2026-12-04 (phone targets on row items; open regenerated baselines)

## Plan

Each task: lint (`npm run lint`), `npm run format:check`, targeted `npm test`, and the build
(`VITE_DAILY_SALT=local npm run build`, which also runs `check-entry-chunk.mjs`). Backend: `ruff check` and
targeted pytest.

1. **#796** — `frontend/scripts/check-entry-chunk.mjs`, `backend/public.py`, a backend test.
   AC: both chunks listed and the build's check passes; empty-list test proves the helpers are not called
   (shown failing first).
2. **#795** — `frontend/src/components/ActivityPanel.jsx`, `RecordHeader.jsx`, their tests.
   AC: one-day panel shows one date and says `Played on <date>.`; multi-day unchanged; no gap between lede and
   rating without a take at 1440×900; phone unchanged.
3. **#794** — `frontend/src/pages/Shelf3D.jsx`, `components/shelf3d/RoomFacts.jsx`, `content/shelf3d.js`,
   tests. AC: SpineHeader present on `/shelf/3d`; three facts link (two games, overview); 44px phone targets;
   room still fits.
4. **#703** — `frontend/src/pages/Games.jsx`, `components/NowPlaying.jsx`, `overview-classes.js` as needed,
   tests. AC: heading computed `text-transform` is not uppercase; first card top `< 900` at 1440×900 on the
   snapshot data.
5. **Changelog** — one `## 2026-12-10` bullet covering the shelf-facing fixes.

Tasks 1–2 and 3 run as two parallel agents (disjoint files); 4 and 5 follow. Ship notes: no migration, no
env change. Backend change is a read path only.
