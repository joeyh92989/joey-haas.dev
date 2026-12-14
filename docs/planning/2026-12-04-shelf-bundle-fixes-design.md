---
type: design
status: done
kind: fix
mode: auto
---

# Shelf sort select name and the NowPlaying bundle leak, 2026-12-04

## Problem

Two P2 findings from the 2026-12-03 Gemini review, both under the standing epic #366:

- **#699**: the sort `<select>` in `SortControl` has neither `id` nor `name`, so Chrome's
  Issues panel reports a form field without an identifier on every shelf page.
- **#706**: `NowPlaying.jsx` imports `btn` from the admin `closetClasses.js` for its admin-only
  wrap-up button, so every public visit to `/shelf/games` downloads the `closetClasses` chunk.

## Scope

**In:** #699, #706.

**Out:** #703 (the games shelf fold and the uppercase heading), held until the 3D shelf's #711
(the games shelf hook, which rewrites `Games.jsx`) merges. #700 #701 #702 #704 #705 ship in the
parallel PR `700-detail-journal-polish`.

## Solution

- `SortControl.jsx`: give the `<select>` a `name="sort"` and a `useId()` `id`. If the control
  already has a visible label, tie it with `htmlFor`; if not, leave the accessible name as it is
  today (do not change what a screen reader announces without reason).
- `NowPlaying.jsx`: drop the `closetClasses` import. Style the wrap-up button with the shared
  public helpers, `buttonVariants({ variant: 'outline', size: 'sm' })` from
  `ui/button-variants.js` plus the phone target (`max-[700px]:min-h-11`), keeping
  `now-playing-wrap` and `NOW_PLAYING_WRAP`. Use the variant closest to what `btn('plain','sm')`
  draws today; read both before choosing.
- A guard test that the public `NowPlaying` module does not import `closetClasses` (a source
  check in the style of `designConsistency.test.js`, or the build's chunk graph if that is
  already tested somewhere). Show it failing with the import put back.

## Decisions and tradeoffs (my calls, auto mode)

- **No changelog entry.** Neither change is visible to a visitor; the visible fixes' entry is in
  the parallel PR, which would otherwise conflict on `frontend/changelog.md`.
- **No visual baselines change.** The wrap-up button renders only for the admin, and the select's
  attributes do not draw. If `e2e/visual.spec.js` goes red anyway, that is a finding, not a
  regenerate-and-move-on.
- **Overlap with the 3D shelf session:** #711 extracts the games pipeline from `Games.jsx`; this PR
  touches neither `Games.jsx` nor the pipeline.

## Sources

- Issues #699, #706 (evidence and cause lines).
- `docs/design-system.md` (button variants, phone target).
- `docs/learnings.md` 2026-11-18: a guard test must be shown failing with the guard removed.

## Smoke check

None pinned: no title, header or route changes.

# Plan

## Task 1: #699 sort select identity

- Files: `frontend/src/components/SortControl.jsx`, its test file.
- Acceptance: the rendered `<select>` has `name="sort"` and a non-empty unique `id`; two
  `SortControl`s on one page get different ids; existing tests pass unchanged.

## Task 2: #706 NowPlaying off the admin chunk

- Files: `frontend/src/components/NowPlaying.jsx`, a new or existing guard test.
- Acceptance: `NowPlaying.jsx` imports nothing from `closetClasses.js`; the wrap-up button keeps
  its label, handler and a 44px phone height; the guard test fails when the import is restored;
  after `VITE_DAILY_SALT=local npm run build`, the chunk(s) `/shelf/games` loads do not import a
  `closetClasses-*` chunk (check the built entry/route chunk's imports).

## Ship notes

No migration. No backend change. Frontend only.
