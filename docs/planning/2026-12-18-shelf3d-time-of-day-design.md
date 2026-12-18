---
type: design
status: approved
issue: 856
epic: 820
kind: ui
mode: auto
---

# 3D bedroom: time-of-day lighting (#856)

## Problem

The 3D bedroom's light is fixed per theme (dark = dusk, light = afternoon). Epic #820's D3 asks for
four presets chosen from the visitor's local hour, with a control to override. The phone go/no-go
(#853) came back go: about 60 fps, 1% low about 52 on Joey's high-end phone at the medium tier.
That run shows no ceiling, so the low tier's shadow settings stay as the fallback and nothing here
touches the quality tiers.

## Scope

In: four presets (morning, golden, dusk, night) that change only the sun's direction, colour and
intensity, the window sky, and the ambient (hemisphere light, environment intensity, background,
exposure); a Light control (Auto / Morning / Golden / Dusk / Night) persisted as
`shelf.public.room.light`; Auto from the visitor's local hour; a crossfade between presets, none
under reduced motion; `docs/design-system.md` amendment; changelog entry.

Out: any light added, removed or toggled (the count never changes, so no shader recompiles); the
lamp following the light (the lamp keeps its own switch); per-theme preset values; season-aware
sunset; the baked posters (they stay at each theme's current look); weather.

## Solution

```mermaid
flowchart LR
  pref["shelf.public.room.light"] --> hook["useRoomLight"]
  clock["local hour"] --> hook
  hook -->|"resolved preset"| scene["RoomScene light prop"]
  hook --> row["LightControl row"]
  scene --> tod["RoomTime (inside Canvas)"]
  tod -->|"per frame, uniforms only"| rig["sun, hemi, env, bg, exposure, sky, blinds"]
```

- `room/timeOfDay.js` (pure): `PRESETS`, `MIX`, `presetAt(hour)`, `lookFor(themeDef, preset)`
  (the theme's own colours pulled `MIX` toward the preset's, intensities multiplied), `lerpLook`.
- `RoomTime.jsx` (inside the Canvas, after `RoomMotion`): eases a current look toward the target
  (about 0.6 s, `invalidate()` while moving) and writes it onto the live objects found by name
  (`sun`, `hemi`, `sky`, `blinds`, `scene.environmentIntensity`, `scene.background`, tone-mapping
  exposure). Repaints the sky canvas only while the look is changing. With `still` (reduced
  motion or software GL) there is no easing. The sun's intensity keeps `windowAt(t)`'s breath.
  A theme flip rebuilds the shell and rig, and the per-frame write covers the rebuild.
- `useRoomLight.js`: stored choice (anything unrecognised is `auto`), the resolved preset, and
  Auto re-resolving on mount, when the tab becomes visible and at the next hour boundary.
- `LightControl.jsx`: the row under the stage.

## Decisions and tradeoffs (my call)

1. **Control lives in a row under the stage, not in the rail** (design B below). The rail does
   not exist on a phone or below 1024 px; the Lamp story set the precedent of shipping outside it.
   The issue's "rail control" wording is amended here. Cost: one 44 px row between the stage and
   its strip.
2. **Auto is the default**, so a first visit shows the visitor's hour, not the theme's old look.
   Theme still sets the palette (`MIX` 0.75), so dark at 14:00 is a bright lavender room, not
   daylight; the designer flagged this as the weakest read. Per-theme preset values would fix it
   and break "theme keeps the palette", so no.
3. **Fixed hours, no network**: 06:00-14:59 morning, 15:00-17:59 golden, 18:00-20:59 dusk,
   21:00-05:59 night.
4. **Imperative per-frame write on live objects**, as the prototype did, rather than rebuilding
   the rig through `THEMES`: a rebuild on each change would dispose the shadow map and shell.
5. **Crossfade 0.6 s**, snapped when reduced motion or software GL.
6. **Performance**: the shadow map re-renders only when the sun moves, and it is moving only
   while easing. The low tier's shadow settings are untouched. Chunk budget: about +2 kB gzip
   (prototype), three.js stays only in the Shelf3D chunk (the new files are imported only from
   inside it, `timeOfDay.js` included; `useRoomLight.js` and `LightControl.jsx` import no three.js).
7. **Not done**: the lamp's default does not follow the preset (known: light-theme night has the
   lamp off). A later story.

## Mockup and chosen file

`docs/planning/mockups/2026-12-18-shelf3d-time-of-day/` (out of git): `b-row-under-stage.html`
chosen (A, the stage button with a popover, covers the picture being judged; C, the rail plus a
sheet, is two presentations). Tuned preset values and screenshots of both themes x four presets at
phone and desktop widths: `TUNED.md`, `screenshots/`. Acceptance: the control matches
`b-row-under-stage.html` at 400 px and 1280 px in both themes; presets match the screenshots.

### Tuned presets (final; `MIX = 0.75`)

Copied verbatim from `TUNED.md`; `elev` is degrees below the horizon, `yaw` an offset from the
base heading (33.5 degrees, `SUN_DIR` in `room/lighting.js`).

```js
export const MIX = 0.75
export const PRESETS = {
  morning: { elev: 27, yaw: -4, sun: 0xffeccc, sunM: 0.95, hemiSky: 0xcfe6ff, hemiGround: 0xb9ad9c, hemiM: 1, env: 0.9, bg: 0xb8d4f5, exp: 1.02, sky: [0x9fd0ff, 0xffeccf], skyI: 1.1, blind: 0xfff2d8, blindI: 0.8 },
  golden: { elev: 12, yaw: 2, sun: 0xff8a24, sunM: 1.25, hemiSky: 0xffc888, hemiGround: 0xa8643c, hemiM: 0.85, env: 0.75, bg: 0xe8a870, exp: 1.02, sky: [0xffb860, 0xff7a30], skyI: 1.15, blind: 0xffb060, blindI: 0.9 },
  dusk: { elev: 4, yaw: 16, sun: 0xff4f78, sunM: 0.6, hemiSky: 0x8a5fc8, hemiGround: 0x5a2f60, hemiM: 0.55, env: 0.5, bg: 0x33245c, exp: 0.9, sky: [0x4a3f9a, 0xff6a70], skyI: 0.85, blind: 0xd0608a, blindI: 0.55 },
  night: { elev: 30, yaw: 4, sun: 0x9db4ff, sunM: 0.4, hemiSky: 0x3a4cb0, hemiGround: 0x1e1e50, hemiM: 0.34, env: 0.28, bg: 0x080b22, exp: 0.85, sky: [0x070b24, 0x18245e], skyI: 0.5, blind: 0x3a48b0, blindI: 0.3 },
}
```

### The control

`role="radiogroup"` named "Light", five `role="radio"` (Auto, Morning, Golden, Dusk, Night); one tab
stop (the checked one); arrows move and choose, Home/End jump, Space chooses. A line beside it
reads "Light: Auto (Golden)" or "Light: Dusk"; a polite live region repeats it when it changes
(including Auto moving to another preset). Options at least 44 px high, sharing the stage's width
on a phone. Checked = the Tabs look (weight 500 + 3 px accent bar), never colour alone; Lamp's
ink fill keeps meaning "switch on". Shown wherever the live canvas shows (not beside the poster),
in the whole room and zoomed views. Reuse the Tabs trigger look via a shared class string, not a copy.
Copy goes in `content/shelf3d.js` (`shelf3dLight`). Alt strings in that file that say "at dusk" and
"on a sunny afternoon" become theme-neutral for the live canvas as needed (posters keep theirs).

## Sources

`docs/planning/2026-12-10-shelf3d-interactivity-design.md` D3; spike findings
`2026-12-17-shelf3d-time-of-day-spike-findings.md`; prototype `853-time-of-day-prototype`
(`todPrototype.jsx`, throwaway; deleted after merge); `room/lighting.js`, `RoomMotion.jsx`,
`pages/Shelf3D.jsx` (lamp storage precedent).

## Open questions

None blocking. The Gemini plan gate and the #853 findings review are owed (logged in
`~/.claude/docs/planning/gemini-owed.md`).

## Smoke check

`/shelf/3d` returns 200; smoke 172/0 (no pinned output changes: the control only renders next to
the live canvas, and the poster is unchanged). CI's e2e uses the poster (software GL), so visual
baselines should not change; if they do, regenerate via the update-visual-baselines workflow.

## Plan

Two Sonnet implementers in parallel, disjoint files. No migration. Targeted tests only locally;
run eslint, `npm run typecheck` and the targeted vitest files before pushing; the full suite is CI's.

**Task 1: scene** (Model: Sonnet). Files: `components/shelf3d/room/timeOfDay.js`,
`room/timeOfDay.test.js`, `RoomTime.jsx`, `RoomTime.test.jsx`, `RoomScene.jsx` (new `light` prop,
default `null` = no preset: the theme's own look, so existing callers and tests are unchanged;
mounts `RoomTime` after `RoomMotion`), `RoomMotion.jsx` only if the sun intensity write needs
coordinating, `room/README.md`, `components/shelf3d/README.md`. Acceptance: pure functions tested
(`presetAt` boundaries 5,6,14,15,17,18,20,21,23,0; `lookFor` mixes colours and multiplies
intensities; `lerpLook` endpoints); `RoomTime` writes the look onto a fake scene, eases and calls
invalidate while moving, snaps with `still`, never adds or toggles a light (light count and
`visible` unchanged); `light=null` writes nothing. No stats, no `?tod` param, no overlay.

**Task 2: control** (Model: Sonnet). Files: `components/shelf3d/useRoomLight.js` (+test),
`LightControl.jsx` (+test), `content/shelf3d.js`, `components/ui/tabs.jsx` and a new
`ui/tabsClasses.js` (shared look), `pages/Shelf3D.jsx` (+ a new `Shelf3DLight.test.jsx`),
`components/shelf3d/ShelfStage.jsx` if the row or prop passes through it, `docs/design-system.md`
(amend "The room follows the theme" and the feature list), `frontend/changelog.md` (2026-12-18
entry, newest first), `components/shelf3d/README.md` (one paragraph; Task 1 owns the rest of that
file, so Task 2 appends under a "Light control" heading only). Passes the resolved preset to the
scene as `light`. Acceptance: storage round trip (`shelf.public.room.light`, junk = auto, throwing
storage still holds for the visit); Auto re-resolves on visibility and at the hour boundary (fake
timers); radiogroup keyboard behaviour; label line and live region text; the row is hidden with the
poster; matches the mockup at 400 and 1280 px in both themes (screenshot, compare).

**Review and ship.** Opus whole-branch review; bundle check (Shelf3D chunk gzip delta, three.js only
there: `scripts/check-entry-chunk.mjs`); PR; poll CI; merge; deploy watch.
