---
type: plan
status: done
kind: UI / UX (public page, snapshot data only)
mode: auto
---

# Year in Review highlight strip (#859)

Story 1 of epic #822. Design and decision D1:
[`2026-12-10-shelf-playful-design.md`](2026-12-10-shelf-playful-design.md).

## Problem

`/shelf/year/2026` shows counts but no highlights. It is December, so this ships first.

## Scope

**In:** a highlight strip on `YearInReview.jsx` computed in `lib/yearInReview.js` from the
build-time snapshot (`/snapshot/items.json`, `PublicItemOut`):
- **Top finishes:** the year's finished games ordered by rating desc, then favourite first,
  then finish date desc; show up to 3.
- **Favourite tags:** tags counted across the year's finishes (weight by occurrences),
  top 3-5, using the existing tag label helpers.
- **Biggest game:** max `time_to_beat_hours` among the year's finishes, labelled as an
  IGDB estimate ("about N hours to beat, by IGDB's estimate"), never "longest playthrough".
- **Takes:** a line per finish that has a `take`, only when any do (0 published today, so
  the block is absent).
- Days played stays the live figure the page already has.

**Out:** Taste Match, Library Cards, Daily (later stories); any backend change.

## Decisions (my call, auto mode)

- The strip is a section of the existing page, styled with existing design tokens and shelf
  components (`frontend/CLAUDE.md`); no new visual language, so no mockup round: the
  design doc already settled what it shows. Screenshot check at 375 and 1280 widths instead.
- A year with no finishes renders no strip (not an empty box).
- A finish with no rating sorts after rated ones; ties fall to title for determinism.

## Tasks

1. **Logic (TDD)** in `frontend/src/lib/yearInReview.js` + `yearInReview.test.js`:
   `yearHighlights(items, year)` returning `{topFinishes, favouriteTags, biggest, takes}`.
   Tests: ordering (rating, favourite, date, title), the no-takes case, no-finishes year,
   a finish with no time-to-beat, only that year's finishes count.
2. **Page** in `frontend/src/pages/YearInReview.jsx` (+ its CSS module or the stylesheet the
   page already uses) and `YearInReview.test.jsx`: render the strip; links go to each
   game's item page; accessible headings in order. Test the strip renders and is absent
   with no finishes.
3. **Changelog** bullet in `frontend/changelog.md` under `## 2026-12-11` (link
   `/shelf/year/2026`).
4. **Preflight:** `cd frontend && npm test`, lint, `VITE_DAILY_SALT=local npm run build`,
   `npm run e2e` for the year page and a11y, plus the real-data a11y run
   (`SNAPSHOT_API_URL=https://api.joey-haas.dev VITE_DAILY_SALT=local npm run build && npx playwright test e2e/a11y.spec.js --project=desktop`, learnings 2026-11-12).

## Ship notes

No migration, no backend. The changelog bullet moves the Home visual baselines (learnings
2026-12-07): after the PR is open, run the `update-visual-baselines.yml` workflow on the
branch so CI's runner regenerates them, and check any year-page baseline the same way.

## Smoke check

None new: `/shelf/year/2026`'s title is unchanged.
