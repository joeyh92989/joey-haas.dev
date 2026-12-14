---
type: design
status: done
kind: fix + UI/UX
mode: auto
---

# Detail page, month journal and projects polish, 2026-12-04

## Problem

Five findings from the 2026-12-03 Gemini review, all under the standing epic #366:

- **#700 (P1)**: on a game's page the description's `More` button shows even when nothing is
  clamped (clicking it changes the label and nothing else), and on a phone it is 36.6 × 22px.
- **#702 (P1)**: on a phone, breadcrumb links (16px tall), the month index cells (29.8px wide)
  and its step link (23px), the journal's played-row links (26px) and the `/projects` card
  title links (28px) are under the 44px touch target.
- **#704**: "More from this shelf" puts 8 cards in a 10-column compact grid: two empty columns,
  and titles clipped mid-word.
- **#701**: the month journal has no `ShelfTrail`/byline, renders `Finished` as legacy wordless
  cover tiles in a 10-column grid, and writes its own empty paragraph instead of `EmptyState`.
- **#705**: the "This site" project card has no strip descriptor and no screenshot date, and the
  caption's "the shelf has today's figures" is hard-coded for every card.

## Scope

**In:** #700, #701, #702, #704, #705.

**Out:** #703 (games shelf fold, uppercase `NOW PLAYING`), held until the 3D shelf's #711 merges,
because it changes `Games.jsx`, which #711 rewrites. #699 and #706 ship in the parallel PR
`699-shelf-bundle-fixes`. Anything under `shelf-3d`.

## Solution

| Issue | Change | Files |
|---|---|---|
| #700 | Measure the clamped paragraph (`scrollHeight > clientHeight`, on layout and on resize via `ResizeObserver`); render `More` only when it overflows or is expanded. Add the phone target to the button. | `pages/Item.jsx` (+ a small hook if it reads cleaner) |
| #704 | Render "More from this shelf" as unnumbered `RecordCard`s (the `PosterCard` path without a number that wraps titles) in a grid whose columns suit up to 8 items: no permanent empty columns at 1440, titles wrap instead of clipping. | `pages/Item.jsx`, the grid/size classes it uses |
| #701 | `ShelfTrail` above the header (as other shelf sub-pages do, no doubled trail); `EmptyState` for an empty month, words in `content/`; `Finished` as `RecordCard`s with a `StatusMark` and its word, in a grid that does not leave nine empty columns for one game; drop `CoverKey` there if nothing on the page still needs it. | `pages/MonthInReview.jsx`, `content/` copy file it uses |
| #702 | Phone target (`max-[700px]:inline-flex max-[700px]:min-h-11 max-[700px]:items-center`, or the repo's existing constant) on breadcrumb links, the month step links, the diary row links and the `/projects` title link; the month index becomes a 6 × 2 grid under 700px so each cell is at least 44 × 44. | `components/Breadcrumb.jsx`, `components/MonthIndex.jsx`, `components/detail-classes.js`, `components/prose-classes.js` (`TITLE_LINK`) or `pages/Projects.jsx` |
| #705 | "This site" gets `tagline: 'A portfolio and blog that ships by pull request'` and `hero.captured: '2026-12-01'` (its screenshot came in the same commit as the shelf's, #691). The caption's tail moves into data: `hero.note`, the shelf's `'the shelf has today’s figures.'`, this site's `'the home page has today’s ship date and game.'`; `Projects.jsx` renders `Screenshot from <date>; <note>`. | `content/projects.js`, `pages/Projects.jsx` |

Check `TITLE_LINK`'s other users before changing it; if it is shared with pages outside this
scope, add the phone target only where the issue measured it.

## Decisions and tradeoffs (my calls, auto mode)

- **No mockup round.** Each issue names the target from `docs/design-system.md` (`RecordCard`,
  `StatusMark`, `EmptyState`, `ShelfTrail`, 44px phone targets). The finish review takes
  screenshots at 390 and 1440 instead.
- **Copy for #705** was drafted by the `writer` agent against `docs/voice.md`.
- **One changelog entry** in this PR for the visible fixes; the parallel PR has none.
- **Visual baselines:** `/projects` and the shelf item page are pinned in `e2e/visual.spec.js`.
  Regenerate on the CI runner (`update-visual-baselines.yml --ref 700-detail-journal-polish`, then
  an empty commit), never on the Mac (learnings, 2026-12-01). The changelog's new date moves
  Home's baseline too.

## Sources

- Issues #700 #701 #702 #704 #705 (evidence, measured sizes, cause lines).
- `docs/design-system.md`: shelf byline/trail (55-57), `EmptyState` (77), `RecordCard` (86),
  `StatusMark` (88), card titles wrap (101), projects record cards (205-209).
- `frontend/CLAUDE.md`: phone targets.
- `docs/learnings.md` 2026-12-01 (visual baselines on the runner).

## Smoke check

`scripts/smoke.sh` pins page titles; no title changes here.

# Plan

Model: Sonnet for all tasks.

## Task 1: #700 More only when clamped, phone-sized

- Files: `frontend/src/pages/Item.jsx`, its tests.
- Acceptance: a description that fits renders no `More`; one that overflows renders it, and
  expanding then shows `Less`; the button is at least 44px tall under 700px; a unit test covers
  both cases (mock the element sizes).

## Task 2: #704 More from this shelf

- Files: `frontend/src/pages/Item.jsx`, grid/card classes it uses.
- Acceptance: 8 related items at 1440 fill their rows with no trailing empty track; no title in
  the section is clipped with an ellipsis; at 390 the cards stay legible.

## Task 3: #701 month journal

- Files: `frontend/src/pages/MonthInReview.jsx`, its content file, tests.
- Acceptance: the page shows the shelf byline/trail once; an empty month renders `EmptyState`
  (and `designConsistency.test.js` passes); `Finished` entries are `RecordCard`s with a
  `StatusMark` word; one finished game does not sit beside nine empty columns at 1440.

## Task 4: #702 phone touch targets

- Files: `Breadcrumb.jsx`, `MonthIndex.jsx`, `detail-classes.js`, `prose-classes.js` /
  `Projects.jsx`.
- Acceptance: at 390 × 844 each link the issue lists measures at least 44px tall, and each
  month index cell at least 44 × 44; desktop layout unchanged.

## Task 5: #705 This site card

- Files: `frontend/src/content/projects.js`, `frontend/src/pages/Projects.jsx`, tests.
- Acceptance: both cards show a strip descriptor and a dated caption; the caption's tail comes
  from each project's `hero.note`; the shelf card's text is unchanged.

## Task 6: changelog, baselines

- Files: `frontend/changelog.md`, `frontend/e2e/__screenshots__` (via the CI workflow).
- Acceptance: one `## 2026-12-04` bullet for the visible fixes; visual baselines regenerated on
  the runner; `frontend`, `e2e` and `e2e-admin` green.

## Ship notes

No migration. No backend change. Frontend only.
