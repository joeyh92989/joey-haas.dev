---
type: plan
status: done
issue: 1257
epic: 820
kind: ui
mode: auto
pr: 1267 --event com.github.pull_request.review.submitted.v1,com.github.pull_request.state.changed.v1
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
  (`pages/Shelf3D.jsx`). A pure helper `lampOnFor(preset)` in `lightPresets.js` (three-free).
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

**Task 2 (Sonnet, after Task 1):** `lightPresets.js` (+test) `lampOnFor`, `pages/Shelf3D.jsx`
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

Variant: per-theme sets, `PRESETS[name] = { light, dark }`, `lookFor(themeDef, entry, theme)`. Light
is today's values (pinned by a snapshot test of all four presets). `RoomScene` needed no change:
`RoomTime` already receives `theme`. Screenshots stay out of git (session scratchpad,
`.../scratchpad/tod/{before,after}_<theme>_<preset>_<width>.png`).

One finding that changes the plan's premise: the lavender is not only the dim intensities. The dark
theme's `fill` point light (blue, 9) and the TV glow (blue, 34) are not written by any preset, so
they tinted every wall blue under any preset. Dark presets therefore also set the window `fill`
light (colour `fill`, scale `fillM`) and scale the TV (`tvM`). These are existing lights, so no light
is added and nothing recompiles; light sets omit the fields and get the theme's own values (an exact
no-op). `RoomTime` writes the two lights each frame like the others, and `ownLook` and `lerpLook`
carry them.

Final dark values (all colours pulled `mix` of the way; intensities multiply the dark theme's):

| | mix | sun / sunM | hemiSky / hemiM | env | exp | skyI | blindI | fill / fillM | tvM |
|---|---|---|---|---|---|---|---|---|---|
| morning | 1 | 0xffe8c0 / 1.1 | 0xffe9cc / 1.7 | 1.5 | 1.0 | 0.85 | 0.55 | 0xffe6c4 / 0.8 | 0.45 |
| golden | 1 | 0xff8a24 / 1.5 | 0xffa860 / 1.6 | 0.5 | 1.05 | 1.3 | 1 | 0xff8a40 / 0.8 | 0.5 |
| dusk | 1 | 0xff4f78 / 1.1 | 0xa064c8 / 0.9 | 0.8 | 1 | 1 | 0.9 | 0xff5a8a / 0.8 | 0.7 |
| night | 1 | 0x6f8cff / 0.5 | 0x1f40f0 / 0.45 | 0.35 | 0.8 | 0.6 | 0.45 | 0x2040ff / 0.7 | 0.6 |

(Sun angle, yaw, ground, bg, sky gradient and blind colour are as in the light set, except the
morning sky and bg, golden ground and bg tuned in the file.) Source of truth: `PRESETS` in
`room/timeOfDay.js`.

Mean colour of the canvas (headless Chromium, SwiftShader, `?quality=high`, snapshot items; `lum` is
Rec. 709 on 0-255 sRGB, `hue` in degrees; the mean includes the lit lamp and TV, so it understates
the wall colour):

| shot | before lum / hue | after lum / hue |
|---|---|---|
| dark morning 1280 | 112.9 / 261 (lavender) | 138.5 / 281 (low sat 0.15, was 0.26) |
| dark golden 1280 | 118.1 / 306 | 120.1 / 358 (orange-rose, was pink-violet) |
| dark dusk 1280 | 73.8 / 271 | 88.6 / 288 |
| dark night 1280 | 59.1 / 262 | 55.4 / 262 |
| dark morning 400 | 110.2 / 238 | 128.8 / 243 |
| dark golden 400 | 116.3 / 275 | 118.1 / 349 |
| dark dusk 400 | 77.0 / 252 | 91.7 / 266 |
| dark night 400 | 61.3 / 236 | 59.9 / 235 |
| light morning 1280 | 146.6 / 302 | 146.5 / 302 (unchanged, within noise) |
| light golden 1280 (after only) | n/a | 150.0 / 6 |

Judgement (looked at the PNGs): dark morning now reads as a daylit, warm-white room (window bright,
the TV and shelf lit neutral, no violet wash); the side wall stays blue-violet because the wall
material is, in both themes (light morning shows the same wall), so the mean hue stays bluish while
saturation halves. Golden is clearly orange (stripes, window, shelf); the shaded wall is still
purple. Dusk reads rose and violet. Night reads deep blue with the lamp and TV as the warm and cool
accents (its mean is nearly the old one: the lamp and TV dominate it, the room around them is bluer
and the exposure lower). Every dark preset is darker than light's by `exp` and `hemiI * exp`
(tested); dark morning 138 against light morning 147 in the screenshots. The 400 px canvas is a short
strip (about 96 px high) in this layout, so the 400 px numbers are a thin crop and carry less weight
than the 1280 px ones.

## Task 2 done

- `lampOnFor(preset)` in `lightPresets.js` (off for morning, on otherwise) replaces `theme === 'dark'` in `pages/Shelf3D.jsx`; with `?light=theme` (no preset) the lamp still follows the theme. A stored on/off wins; the toggle flips the effective value. `RoomScene`'s own `tokens.theme` fallback only applies when `lampOn` is absent, which the page never does.
- Context loss: `RoomScene` gets an `onLost` prop (called from its `webglcontextlost` listener, through `ShelfStage`); the page keeps `lost` and drops the Light row, as the lamp toggle already vanished with the scene's reload line.
- Live region: the defect was two sources of the same text. The visible caption was read in browse mode and the sr-only live region carried the same line from the first render. Now the caption is `aria-hidden`, the live region starts empty and is set only when the line changes after mount (ref-compared, StrictMode-safe).
