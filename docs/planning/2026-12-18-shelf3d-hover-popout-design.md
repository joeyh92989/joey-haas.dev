---
type: plan
status: done
issue: 1248
epic: 708
kind: fix
mode: auto
pr: 1265
---

# 3D shelf: thin cases barely pop out on hover (#1248)

## Problem

Joey reports (2026-12-17) that on `/shelf/3d` only N64 cases pop out on hover; Switch and Switch 2
cases do not (select works).

## Investigation (systematic debugging, one pass)

Headless Chromium with software GL, the real snapshot (63 Switch, 14 Switch 2, 31 N64), dev server
and production build. **No functional failure reproduced; root cause is perceptual and
unconfirmed.**

- Every kind is hovered and slides the full 0.45 units (z 1.6 to 2.05 for Switch, 1.2 to 1.65 for
  N64). Raycasts hit every case of every kind; the clip cannot hide a case; `createCaseHandlers`
  and `hitProxies` have no failing path; `hoverTarget` and `restPose` are kind-blind.
- Cause most likely perceptual: every kind slides the same 4.5 cm with no turn (`hoverTarget`,
  `restPose` in `room/caseShells.js`). A Switch case is 1.1 cm thick, so its spine barely changes
  on screen and its cover face stays hidden behind neighbours; the fat N64 box reads clearly.
  The first draft of #776 (`ef304978`) had a per-kind slide and turn, then made it uniform.
- Not tested: a real GPU, Safari. If Joey's device shows a real fault, the issue stays open.
- Side finding, filed as #1264: the hover label alternates between adjacent popped cases.

## Scope

In: thin kinds get a visible hover; N64 unchanged. Out: select flight, touch behaviour, the
label alternation (#1264).

## Solution

My call (auto): choose between a yaw turn about the case's left edge (`entry.pivotX`) and a larger
slide for the thin kinds by measured screen displacement. Method: the implementer measures, in the
headless browser at 1280x800, the hovered case's changed-pixel footprint (or projected corner
displacement) before and after for a Switch, a Switch 2 and an N64 case, in the whole room and in a
section view, and picks the variant that reads clearly without a thin case passing through its right
neighbour (the existing clip) or leaving the frame. `hoverTarget(pop, kind)` returns `{ slide, turn }`
per kind; `restPose` applies `turn` as a yaw about the case's left edge. Reduced motion still snaps.
The select flight starts from the hovered pose, so `out`/`turn` must blend continuously.

Numbers measured go in the table below.

Measured at 1280x800, `?quality=high`, whole room only (the section views were not measured), headless Chromium (SwiftShader), a middle case of each
kind. Projected corner displacement is the mean over the box's 8 corners between the rest pose and the
hovered pose, in screen px; "new area" is the hovered bounding box not covered by the rest bounding box;
width is the projected box width (the cover face turning into view widens it).

| Kind | Before: mean corner shift / new area / width | After: mean corner shift / new area / width | Variant |
|---|---|---|---|
| switch | 4.5 px / 158 px² / 24.6 px | 10.3 px / 1201 px² / 39.0 px | slide 0.6, yaw -0.49 rad (28°) about the left edge |
| switch2 | 6.4 px / 241 px² / 23.9 px | 11.9 px / 1249 px² / 38.5 px | same |
| n64 | 8.3 px / 672 px² / 45.3 px | unchanged | slide 0.45, no turn |

Alternative tried: a plain slide of 1.2 units (12 cm), no turn: mean shift 16.8 / 18.8 px, new area about
1200 px², width unchanged (25 px). The new area is the same as the turn's, but the case only moves along
its spine, leaving the cover hidden, and it pokes 12 cm out of the shelf. **Chosen: the turn** (about 7.6x today's new area on a Switch, 1.8x the N64's 672 px², and the cover shows). A
screenshot of both hovered cases showed the turned case clear of its right neighbour (the clip) and unbroken.

## Known limits

- The front of a deeper-set case swings left past its left neighbour, up to about 0.035 units at full
  hover, for 1 in 13 cases. Not clipped.
- Hover may stick on the discarded back of the turned case (the hit area behind the yawed shell). It may
  relate to #1264.

## Tasks

**Task 1 (Sonnet):** `room/caseShells.js` (`hoverTarget`, `restPose`, comments), `room/caseShells.test.js`
(replace the "every kind slides the same / no turn" tests with per-kind pose tests: N64 unchanged,
thin kinds displaced or turned as chosen; written first, seen failing), `room/README.md`,
`components/shelf3d/README.md` row, `RoomCases.jsx` only if hover must pass the kind, and the
changelog entry in `frontend/changelog.md` (2026-12-18 heading, one bullet). Acceptance: targeted
vitest (`caseShells`, `RoomCases`), eslint, `npm run typecheck` green; before/after measurements
filled in above.

## Ship notes

No migration. PR body says `Refs #1248`, not `Closes`: the issue stays open until Joey confirms on
the browser and device he saw it on; after merge a comment on #1248 asks him which that was.
Smoke: `/shelf/3d` 200; e2e uses the poster, so visual baselines should not change.

Gemini plan gate: OWED (quota until 2026-12-21).
