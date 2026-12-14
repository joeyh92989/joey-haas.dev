---
type: design
status: done
kind: fix
mode: auto
---

# 3D shelf page fixes (#781, #785, #787, #788 poster, #789, #791 room controls)

## Problem

A Gemini review of the launched 3D room (2026-12-07) filed bugs in the page
shell `frontend/src/pages/Shelf3D.jsx` and its overlays. Each issue holds the
reproduction and the evidence; summary:

- **#781** On `lg:` the Want list stage panel runs 52px past `#shelf3d-stage`
  over RoomStrip: the panel's `max-h` measures against a wrapper that also
  holds RoomStrip and RoomFacts, and RecordCard's `overflow-hidden` competes with
  `overflow-y-auto`.
- **#785** On phones, "Browse the shelf" leaves the Want list bottom sheet open
  over the bookcase and PickBar; closing it then sends focus to an unmounted
  `[data-want-tap]`.
- **#787** RoomSheet's "Open the game page" links to bare `/shelf/<slug>/`,
  dropping the shelf's filters and sort (`from=`), unlike Games.jsx.
- **#788 (poster half)** On a healthy WebGL2 device the page mounts RoomPoster
  behind the fading-in canvas: it downloads the fallback WebP and shows
  "3D is off on this device" until the canvas is ready.
- **#789** `?game=<slug>` for a game newer than the build snapshot is stripped
  from the URL before live items arrive.
- **#791 (room-controls part)** At 390px the `Cards` view link (39×44),
  and the `Search games` input (358×40) miss the 44px target.

## Scope

In: the items above. Files owned by this PR: `pages/Shelf3D.jsx`,
`components/shelf3d/RoomPanel.jsx`, `RoomStageUi.jsx`, `RoomSheet.jsx`,
`RoomPoster.jsx`, their tests, `frontend/changelog.md`.

Out (other PRs in this batch): the want box placement (#780), RoomWantList,
GPU disposal, postfx, the duplicate `next` fetch (#788's other half, in
`useSnapshotThenLive`), PickBar, RoomStrip's Tour link, FinishedBy, Games.jsx.

## Solution and decisions (my calls, auto mode)

1. **#781** Wrap the stage, its "Back to the room" overlay, the drawer and the
   want panel in their own `relative` box, so the panel's `lg:` max height and
   `bottom` bound are the stage's. Make the panel body the scroller so
   RecordCard's `overflow-hidden` no longer fights it.
2. **#785** Entering the `shelf` view closes the Want list (as picking a game
   already does). Closing the Want list returns focus to `[data-want-tap]` if it
   is mounted, else to `#shelf3d-stage`.
3. **#787** Shelf3D computes the shelf's list params once and passes
   `withFrom(itemPath(item), params)` (the helper Games.jsx uses) to RoomSheet.
4. **#788** While live WebGL starts, the backdrop is a plain token surface: no
   WebP request, no "3D is off" caption. RoomPoster with caption stays for
   real poster mode only.
5. **#789** The initial-game effect keeps waiting while only the snapshot is
   shown; it drops an unmatched `?game=` only once live items have settled or
   failed.
6. **#791** `Cards`/`3D` view links and the search input get
   `max-[700px]:min-h-11 max-[700px]:min-w-11` (input: min height).

```mermaid
flowchart LR
  W[Want sheet open] -->|Browse the shelf| S[view = shelf]
  S --> C[wantOpen = false]
  C --> F{data-want-tap mounted?}
  F -->|yes| T[focus tap]
  F -->|no| G[focus #shelf3d-stage]
```

## Sources

Issues #781, #785, #787, #788, #789, #791; `docs/design-system.md` (Escape
layering, touch targets); `frontend/CLAUDE.md`; `components/shelf3d/README.md`.

## Open questions

None blocking. Gemini's file and line references are checked against the code
before each change; any mismatch is reported in the PR.

## Smoke check

No title, header or route change; `scripts/smoke.sh` is unaffected.

## Plan

Each task: a failing test first where the behaviour is testable in vitest
(jsdom), then the fix; `npm run lint` and the touched test files pass before
its commit.

1. **#789 initial game waits for live items.** Shelf3D.jsx. Test: snapshot
   without the slug, live with it → URL keeps `game=` and the game is picked;
   live without it → param dropped. AC: both cases pass.
2. **#785 Browse closes the Want list.** RoomStageUi.jsx, Shelf3D.jsx. Test:
   open want sheet, click Browse → sheet gone; focus falls back to the stage
   when the tap is unmounted. AC: tests pass.
3. **#787 game link keeps `from`.** RoomSheet.jsx, Shelf3D.jsx. Test: with a
   filter in the URL, the link's href carries `from=` equal to Games.jsx's for
   the same params. AC: test passes.
4. **#781 Want panel bounded to the stage.** Shelf3D.jsx, RoomPanel.jsx. Test:
   class/structure test that the panel lives in the stage's wrapper and the
   scroller is the body; plus a browser check at 1440×900 with
   `?at=want` that the panel bottom ≤ the stage bottom (e2e spec if one exists
   for the room panel, else a new case). AC: measured overflow is 0.
5. **#788 no poster or caption during load.** Shelf3D.jsx, RoomPoster.jsx.
   Test: non-poster mode before canvas ready renders no
   "3D is off" text and no `room-*.webp` image. AC: test passes; poster mode
   unchanged.
6. **#791 44px controls.** Shelf3D.jsx. AC: classes present; browser
   measurement at 390×844 ≥ 44 for Cards, 3D and the search input.
7. **Changelog.** One bullet under `## 2026-12-07` in `frontend/changelog.md`
   (the heading exists, so Home's baseline date does not move). `npm run build`
   passes.

Ship notes: no migration, no backend change. Visual baselines that pin
`/shelf/3d` may need the CI-runner regeneration
(`update-visual-baselines.yml`).
