---
type: spike-card
status: done
issue: 1295
epic: 820
kind: spike
mode: auto
---

# Spike card: queue and comics props in the 3D bedroom (#1295)

## Question

What do a "This week" stack and a comic stack cost in `/shelf/3d`, and how do they fit the
room: data, keyboard, phone, poster fallback, and #858?

## Approach

1. Throwaway code on this worktree, never committed: two code-built floor stacks behind
   `?props=queue,comics`, with a camera view, hit box and rail entry each, so one production
   build is measured with and without them.
2. Exact figures: draw calls and triangles from `renderer.info`, and the `Shelf3D` chunk
   size against a build of `origin/main`.
3. Frame time: drive the canvas one frame at a time and force the GPU to finish with a
   one-pixel read, so the figure is not capped at the display rate. Repeated runs, with the
   order of variants rotated, on the Mac's GPU and on software GL. Load is noted per run.
4. Screenshots of each prop, desktop and phone viewport, both themes.
5. Read the code for focus order, `RoomRail`, `RoomFacts`, the poster and the data sources.

## What answers it

- A budget for the two props in draw calls, triangles and bytes.
- A decision per acceptance criterion on #1295, and stories in dependency order.
- A desktop GPU and software GL cannot show a phone's frame rate. That stays a check for the
  build story, on Joey's phone with `?hud=1` against the 45 fps gate.

## Timebox

2 hours.
