---
type: plan
status: done
pr: 1269
issue: 1264
epic: 708
kind: fix
mode: auto
---

# 3D shelf: hover label alternates between adjacent popped cases (#1264)

## Problem

Sweeping the pointer across neighbouring cases on `/shelf/3d` alternates the hover label A, B, A, B, and a
slow sweep sticks to the previous case for a few steps past the boundary.

## Cause (systematic debugging, confirmed)

Headless Chromium (SwiftShader), real snapshot (63 Switch, 14 Switch 2, 31 N64), `/shelf/3d?quality=low`,
3 px pointer steps, raycast hits logged per step. The hovered case's own mesh (`MovingCase`, its instance
hidden with a zero matrix) is hit-tested where it has slid and turned to, so it overlaps its neighbour on
screen and wins the ray. Hover then sticks to A until the pointer leaves A's moved mesh; B pops and its
mesh covers A's slot, so A wins again.

| Sweep (Switch run, 61 steps) | Label changes | A,B,A patterns |
|---|---|---|
| 60 ms per step | 43 | 27 |
| 350 ms per step | 14 | 0 (label sticks 3 to 6 steps, 9 to 18 px, past the boundary) |
| N64, 60 ms per step | 17 | 11 |
| 60 ms, hypothesis patch (hover picks from the case's home slot) | 14 | 0, clean monotone sequence |

A plain no-op raycast on the moving meshes with the instance still zeroed was worse (59 changes): the popped
case cannot be hit at all and flickers.

## Scope

In: hover and click hit-testing of a popped case, and the touch tap's hit test. Out: the pop pose (#1265 stays), select flight.

Touch is touched, on purpose: on a phone tap 1 pulls a case (a Switch slides and yaws, its cover over the right-hand
slots) and tap 2 on that visible cover must show it. The pulled case's moving meshes are now no-op for a ray, so
`pickAtPoint` (`useCaseTouch.js`) takes `pulledId` and tests that case's moving group (`userData.moving`) first with
the mesh's own `raycast`; a hit is that case. Otherwise it falls through to the shelf tree as before. Mouse
behaviour is unchanged. A search that dims a popped case re-poses its proxy (`place()`, run from the frame loop).

## Solution

My call: hit-test hover against the case's **home pose**, not its moving mesh. Alternative considered:
hysteresis (keep the old hover for N ms), rejected: it adds lag and still sticks. Keeping the instance
hit-testable (the investigator's patch) would show a ghost in the slot, so instead:

- `MovingCase` renders an invisible box proxy (`visible = false`, size of the case, home pose from
  `restPose(entry, { pop: 0, matched })`) beside the group, with `userData.caseId` and the same handlers.
- While the case is not selected, the moving group's meshes have a no-op `raycast`; the proxy answers
  hover, move, out and click. While it is selected, the proxy is a no-op and the moving meshes answer
  (the flown case stays clickable), so select behaviour is unchanged.

## Tasks

**Task 1 (Sonnet):** failing test first with a real `THREE.Raycaster`: two adjacent cases, the left one
hovered and popped; a ray through the right case's home footprint must resolve to the right case's id, and
a ray through the left case's home footprint must stay on the left. A selected case's moving meshes must
still be hit. Then the implementation in `RoomCases.jsx` (and a small helper in `room/caseShells.js` if
cleaner), README rows, `frontend/changelog.md` entry (2026-12-19). Acceptance: targeted vitest
(`RoomCases`, `caseShells`), eslint, `npm run typecheck`, knip green. After: rerun the scratchpad sweep
(`scratchpad/1264/sweep.mjs`, 60 ms) and record label changes and A,B,A count here.

## Ship notes

No migration. Smoke: `/shelf/3d` 200. Gemini plan gate: OWED (quota until 2026-12-21).

## Result (after the fix)

Same sweeps, 60 ms per step, headless Chromium: Switch 43 label changes / 27 A,B,A before, 14 / 0 after;
N64 17 / 11 before, 5 / 0 after. Sequences are monotone. A hovered case still pops, shows no ghost in its
slot, and a click still selects it. One catch found on the way: the proxy's world matrix must be refreshed
at creation (the canvas renders on demand), pinned by a test.
