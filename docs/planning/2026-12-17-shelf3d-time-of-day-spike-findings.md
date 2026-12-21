---
type: spike-findings
status: done
issue: 853
epic: 820
kind: spike
mode: auto
---

# Spike findings: time-of-day light for the 3D bedroom (#853)

**Go (provisional).** Joey's phone held about 60 fps with a 1% low of about 52 across the
presets, well over the 45 fps / 30 gate. It is a high-end phone, so this proves the lighting
on good hardware only. The Gemini second opinion on these findings is still owed before the
go is final.

## What was built

Branch `853-time-of-day-prototype` (commit `39d0b690`, pushed, never merged): a new
`components/shelf3d/todPrototype.jsx` plus 8 changed lines in `RoomScene.jsx`, all behind
`?tod=1` (without it nothing changes). Four presets (`?preset=morning|golden|dusk|night`)
change only the sun's direction, colour and intensity, the window sky (gradient texture,
blinds' glow) and the ambient (hemisphere light, environment intensity, background,
exposure), mixed 75% toward the preset from the site theme's own colours. No light is added,
removed or toggled, no material is replaced, so no shader recompiles. `?tod=1` pins the
medium tier and renders continuously (the live canvas draws on demand with a 12 fps idle
ticker, which would make any fps reading meaningless). The overlay shows the preset
switcher, fps (average over the last 10 s), 1% low, draw calls and triangles (the whole
frame, post-fx passes included), tier, pixel ratio and sample count, plus a "reset window"
button. The prototype's looks are untuned: the sun angles and colours are a first guess.

## Baseline

Current `Shelf3D` chunk (production build, `VITE_DAILY_SALT=local`, main at `d1200708`):
**1,112.82 kB raw, 317.19 kB gzip** (Vite's figure; 314,458 bytes at `gzip -9`).
With the prototype: 1,117.70 kB, 319.28 kB gzip (+4.9 kB raw, +2.1 kB gzip).

Desktop, headless Chromium on the Mac's GPU (ANGLE Metal, Apple M5 Pro), 1280x800,
medium tier, dpr 1, 10 s window per preset, display capped at 60 Hz:

| Preset | Theme | fps avg | 1% low | Draw calls | Triangles |
|---|---|---|---|---|---|
| morning | dark | 60.0 | 54.9 | 154 | 128,521 |
| golden hour | dark | 60.0 | 55.6 | 154 | 128,521 |
| dusk | dark | 60.0 | 55.6 | 154 | 128,521 |
| night | dark | 60.0 | 55.6 | 154 | 128,521 |
| morning | light | 60.0 | 56.5 | 154 | 128,521 |
| golden hour | light | 60.0 | 54.3 | 154 | 128,521 |
| dusk | light | 60.0 | 54.6 | 154 | 128,521 |
| night | light | 60.0 | 54.6 | 154 | 128,521 |

A phone-emulated page (iPhone 14 viewport, same GPU, dpr 1.5) read 148 calls and 127.5k
triangles, 59.9 fps, 1% low 52.9 to 54.6. Draw calls and triangles do not change between
presets (the same objects draw; only uniforms change). The fps is pinned at the display's
60 Hz, so the desktop shows "no load found", not a ceiling. Whether the moved sun costs
more on a phone (shadow map re-render each frame, 1024 px at medium) is the open question.

## Screenshots

Both themes x four presets, desktop and phone viewport, in `/Users/joey-haas/shelf3d-tod-853/`
(`<desktop|phone>-<dark|light>-<preset>.png`; outside the repo, not committed).

## Phone run (Joey)

Opened the LAN preview of branch `853-time-of-day-prototype` (`/shelf/3d?tod=1`) on the phone (same Wi-Fi), tap each preset, wait
about 12 s so the 10 s window fills, then read the overlay (tap "reset window" after a
switch). Test both themes if time allows (the site's theme switch is in the menu).

Run 2026-12-17 on Joey's own phone (high-end; model not recorded), medium tier. Joey reported
one figure for the run as a whole, not per preset or per theme:

| Presets | fps avg | 1% low | Draw calls | Triangles |
|---|---|---|---|---|
| all four | ~60 | ~52 | not read | not read |

Draw calls and triangles were not read off the phone. The scene is the same at every preset, so
the phone-viewport figures above (148 calls, 127.5k triangles) are the best estimate.

Gate (from the card): **go** if every preset averages at least 45 fps and no 1% low is under
30; **no-go** if any preset averages under 45.

## Recommendation

**Go** for the lighting story on the fps gate: about 60 fps average and a 52 fps 1% low on the
phone, against a gate of 45 and 30. Caveats for the story's plan:

- The run was on a high-end phone (display-capped at 60), so it shows no ceiling. A mid-range
  phone is untested; the story should keep the low quality tier's shadow settings as the
  fallback and re-measure if a slower device reports trouble.
- Sun angles and colours in the prototype are untuned first guesses; tuning belongs to the story.
- The prototype adds about 2 kB gzip to the Shelf3D chunk.
- The Gemini second opinion on these findings is owed (quota resets 2026-12-21) before the go is
  final.

## Second opinion

Gate: spike findings (catch-up 2026-12-21, Joey approved). Model: gemini-4-carbon-medium. Conversation: b9cff7dd-ca76-4008-a520-5df780881aa8 (one call covering #849 and #853). Verdict: rethink. No denied actions. The feature has shipped (#856, #1257), so the verdict arrives after the decision; each finding was checked against main and nothing was changed. Gemini could not read the spike's branch, the phone run or the screenshots.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | "Keep the low tier's shadow settings as the fallback" is empty: `low` has the same 1024 px shadow as `medium` (`useQuality.js` `TIERS`) | Critical (Gemini); Minor (verified: true, a performance fallback gap on a hobby scene) | noted |
| 2 | The experiment could not isolate the sun's shadow cost: `shadowMap.autoUpdate` is never turned off, and transition frames were discarded | Critical (Gemini); Minor (verified: no `autoUpdate` in `shelf3d`; the measurement caveat stands) | noted |
| 3 | The phone run gave one aggregate figure on an unrecorded 60 Hz device, with no shelf or show view | Critical (Gemini); Minor (cannot be re-checked; the spike states its own limits) | noted |
| 4 | The 75% theme mix leaves `fill`, `tv`, `lamp` and the post-FX grade theme-locked | Important (Gemini); Minor (the per-theme design of 2026-12-18 followed) | noted |
| 5 | Setting `shadowMap.autoUpdate = false` would skip shadow passes on idle ticks | Important (Gemini); Minor (verified: true; an optimisation to weigh) | noted |
| 6 | Measured triangles (about 128k) exceed the 110k budget | Important (Gemini); not verified | noted |
| 7 | The +2.1 kB gzip figure measured the prototype, not the shipped feature | Minor | noted |
| 8 | The static poster does not follow the Auto time of day | Minor | noted |

Bugs filed: none.
