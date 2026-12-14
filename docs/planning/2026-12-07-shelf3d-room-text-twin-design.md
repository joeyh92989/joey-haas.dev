---
type: design
status: done
kind: ui
mode: gated
---

# 3D shelf: the room's text without the rail (#778)

## Problem

Whenever the room has no rail (a coarse pointer, or under 1024 px), the TV, the console and the
tally board cannot be opened, and their text has no twin. That text is "Now playing", "In the
console" and the figures. It lives only in `RoomRail` (`components/shelf3d/RoomRail.jsx`). This
breaks the design-system rule "The canvas is never the only way in" (docs/design-system.md, 3D
section).

## Decision (Joey, 2026-12-07): option A, text block only

- Without the rail, a short "In the room" block sits under the stage and carries the rail's
  three notes:
  - Now playing: the title
  - In the console: the title
  - the figures line (`figuresLine`)
- No new camera views on a phone. The close-ups of the TV, console and board would only show
  this text.
- Rejected, option B: stage buttons and portrait close-ups for each object. That is about three
  times the work for the same information.

## Spec

- **Where it shows.** Only when the rail is not mounted (`railed` false in `pages/Shelf3D.jsx`)
  and the room is on, the poster included (review finding, my call).
- **Where it sits.** Under the stage, after the strip (`RoomStrip`), so the strip stays where the
  stage's own box puts it ("the canvas arriving never moves it"). It shows whenever the room is
  on and the rail is not: a coarse pointer, under 1024 px, and beside the poster (no WebGL,
  software GL, a slow canvas, `?poster=1`), which has no live text of its own.
- **Markup.** A `section` named by a small `p` "In the room" through `aria-labelledby` (the rail's
  group-heading style, and like the rail not a heading), holding a `dl` or a list of three rows. Each row has a muted label and the value.
  - A row whose value is missing is left out (no game playing, no cartridge, figures not loaded).
  - If all three are missing, the block is not rendered.
- **Words.** Reuse `shelf3dRail` (`content/shelf3d.js`): `nowPlaying`, `inConsole` and
  `figuresLine`. A new key is needed only for the heading.
- **Data.** The same `playing`, `cartridge` and `figures` values the page passes to `RoomRail`,
  with no second source.
- **Tokens only.** Values use `text-sm`, not the rail's `text-xs`, for readability on a phone (the
  rail's notes sit in a 168 px column). It works in both themes.

## Tasks

1. `RoomFacts.jsx` (new) in `components/shelf3d/`, with a unit test covering: each row, the
   missing rows, and the empty case.
2. Mount it in `Shelf3D.jsx` when the rail is gone. Extend the page tests to cover:
   - at 900 px and on a phone, it shows;
   - at 1024 px and up, it does not.
3. Add an admin e2e test with "3D shelf" in its title: on a phone viewport, the block shows the
   figures line.
4. Docs:
   - The shelf3d README gets a row for the new component.
   - The 3D section of docs/design-system.md names this block as the twin without the rail.
   - A docs/learnings.md entry: a changelog bullet moves the Home visual baselines (PR #777).
5. No changelog bullet: it is a small fix to a launched page. A bullet would also move the Home
   baselines again.

## Smoke check

The title and heading are unchanged. After deploy, take a production screenshot at 390 px.

## Ship notes

There is no migration and no settings change.
