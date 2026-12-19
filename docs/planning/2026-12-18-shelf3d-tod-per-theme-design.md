---
type: plan
status: active
issue: 1257
epic: 820
kind: ui
mode: auto
---

# 3D bedroom: per-theme time-of-day presets (#1257)

## Problem

PR #1256 (#856) built four time-of-day presets that multiply the site theme's palette (`lookFor` in
`room/timeOfDay.js`, `MIX` 0.75). In the dark theme the base colours and intensities are dim and
violet, so dark morning reads as a pale lavender room, not daylight (the designer's "weakest read").
Three smaller loose ends from #856:

1. The lamp does not follow the preset (light-theme night has the lamp off).
2. The Light row stays visible after a WebGL context loss, when the canvas it controls is gone.
3. The live region next to the caption: it should announce a change once, and not duplicate the
   visible caption for screen readers.

## Scope

In: per-theme preset values (light keeps today's tuned look; dark gets its own morning and golden,
and dusk and night checked); the lamp's default follows the preset until the visitor switches it;
the Light row hides when the context is lost; the live region fixed. Out: new lights, tiers, the
posters, season or weather, touching `MIX` for the light theme.

## Design (sdlc-design, light) - my call

Direction chosen without a mockup round: the existing control and row do not change look, so the
check is the rendered room. The implementer takes before and after screenshots of dark x four
presets at 1280x800 and 400 px (headless Chromium, software GL, `/shelf/3d?quality=high`, mocked API,
snapshot data; scripts from earlier runs are in the session scratchpad) and judges them against:
dark morning must read as daylight (a clearly warm-white, sky-lit room, not violet), golden as
orange, dusk as rose and violet, night as deep blue, each still readable as "the dark theme" by
keeping a lower exposure than the light theme's same preset.

- **Per-theme values.** `PRESETS[name]` becomes `{ light: {...}, dark: {...} }` (light = today's
  values unchanged, so the light look and its tests do not move); `lookFor(themeDef, preset, theme)`
  picks one; dark presets may use a higher `MIX` (a `mix` field, default `MIX`) and intensity
  multipliers that lift the dark theme's low base values. Alternative considered and rejected: a
  single global `MIX` increase, which would change the light theme's look.
- **Lamp.** The lamp's default (until the visitor switches it, stored `shelf.public.room.lamp`)
  follows the preset instead of the theme: on for golden, dusk and night, off for morning. An
  explicit stored choice still wins. In the current code the default is `theme === 'dark'`
  (`pages/Shelf3D.jsx`). A pure helper `lampDefault(preset)` in `lightPresets.js` (three-free).
- **Context loss.** When the canvas reports a lost context (`RoomScene`/`ShelfErrorBoundary` path;
  the implementer finds how the page already learns this), the Light row is not rendered, same as
  the lamp control.
- **Live region.** Announces only on a change after mount, one polite message equal to the line
  shown; the visible caption stays non-live.

## Tasks

**Task 1 (Sonnet):** `room/timeOfDay.js` + test (per-theme values, light unchanged by a snapshot
test of today's numbers, dark morning's mixed colours measurably warmer/brighter than before:
assert luminance and that blue-over-red dominance of the lavender is gone), `RoomTime.jsx` (pass the
theme), `RoomScene.jsx` if the theme must pass, `room/README.md`, `docs/design-system.md` if it
describes presets. Acceptance: tests, plus screenshots recorded in the plan.

**Task 2 (Sonnet, after Task 1):** `lightPresets.js` (+test) `lampDefault`, `pages/Shelf3D.jsx`
(+ `Shelf3DLight.test.jsx` or the lamp test), `LightControl.jsx` (+test), context-loss hiding,
`content/shelf3d.js` only if wording changes, `components/shelf3d/README.md`,
`frontend/changelog.md` (2026-12-18 or newest heading, one bullet). Each fix gets a failing test
first.

Both: eslint, `npm run typecheck`, `VITE_DAILY_SALT=local npx knip`, targeted vitest,
`python3 scripts/docs-index.py check` before pushing; full suite is CI's.

## Ship notes

No migration. Smoke check: `/shelf/3d` 200, smoke 167/0. CI's e2e uses the poster, so visual
baselines should not change; if they do, regenerate via the update-visual-baselines workflow.

Gemini plan gate: OWED (quota until 2026-12-21).

## Screenshots and numbers

(filled in by Task 1)
