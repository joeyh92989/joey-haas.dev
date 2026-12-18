---
type: spike-card
status: planned
issue: 853
epic: 820
kind: spike
mode: auto
---

# Spike card: time-of-day light for the 3D bedroom, measured on a phone (#853)

## Question

Does the room hold at least 45 fps on Joey's phone, on the medium tier, when the sun moves
between four presets (morning, golden hour, dusk, night)? D3 of
`2026-12-10-shelf3d-interactivity-design.md` ships the lighting story only if it does.

## Approach

1. A throwaway branch `853-time-of-day-prototype` (never merged), behind `?tod=1`, so the
   page is unchanged without it. Three lives in `components/shelf3d/` after the #1092
   decomposition: the rig in `room/lighting.js`, the window sky in `room/buildShell.js`,
   the tier and stats in `useQuality.js`.
2. Presets change only the sun's direction, colour and intensity, the window sky and the
   ambient. The light count and every light's `visible` stay fixed, so no shader recompiles
   (three skips invisible lights when counting; intensity, colour and position changes do not).
3. `?tod=1` pins the medium tier and renders continuously. The canvas draws on demand and
   its idle ticker is about 12 fps whatever the GPU can do, so only continuous rendering
   measures load. An overlay on the page shows fps (rolling average and 1% low over about
   10 s), draw calls and triangles from `renderer.info`, the tier, and a four-button
   preset switcher, so the numbers read straight off the phone.
4. The build is served on the LAN from the Mac (`vite preview --host`) from a production
   build, using the public snapshot, with no env or secret change. Joey opens it on his
   phone and records each preset's numbers.
5. Screenshots of both themes x four presets (headless Chromium, desktop) and a desktop
   baseline per preset; the current `Shelf3D` chunk size (gzip).

## What answers it

- A table on the phone: preset x fps average, 1% low, draw calls, triangles, at medium.
- **Go** if every preset averages at least 45 fps on the phone (and no preset's 1% low is
  below 30). **No-go** if any preset averages under 45. Between those: Joey's call.
- A desktop baseline and the chunk size, so a later story can see what the lighting costs.
- Caveat: a phone caps at its display rate (60 or 120 Hz); a result near 60 means "no
  load found", not a measured ceiling.

## Timebox

About 2 hours of build and measurement. Out of scope: the rail control, persistence,
the design-system amendment, any story code.

## Second opinion

Owed (Gemini quota resets 2026-12-21); logged in `~/.claude/docs/planning/gemini-owed.md`.
