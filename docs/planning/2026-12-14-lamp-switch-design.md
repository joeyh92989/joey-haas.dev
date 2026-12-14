---
type: design
status: done
issue: 854
epic: 820
pr: 1122
kind: UI / UX (design settled in D1)
mode: auto
---

# 3D bedroom: lamp switch

## Problem

The bedroom lamp in `/shelf/3d` is decoration only. Epic #820's design
(`docs/planning/2026-12-10-shelf3d-interactivity-design.md`, D1, story 2) decided it switches the lamp — not the
site theme — from the canvas and from a control beside it.

## Scope

In: a lamp hit proxy that toggles (never zooms); a Lamp toggle button (`aria-pressed`) outside the zoom rail, on
every viewport where the live canvas shows; the lamp PointLight, shade glow and bulb switched by **intensity, never
`visible`** (visible recompiles shaders); the choice persisted as `shelf.public.room.lamp`; reduced motion and
software GL snap instead of fading; an e2e keyboard path; READMEs and a `frontend/changelog.md` entry.
Out: theme changes, sound, the CRT/N64 (#855), time-of-day (#856), the poster fallback (no toggle there).

## How it works today (verified)

- `lighting.js:112` names the PointLight `'lamp'`; `buildProps.js:506` names the lamp prop group `'lamp'` too, with
  children `shade` and `bulb` (`buildProps.js:549-560`, bulb material `toneMapped: false`, colour scaled by
  `theme.bulb`).
- `motion.js` `createLightMotion().apply` writes `lamp.intensity = theme.lampI * breath` and
  `shade.emissiveIntensity = theme.shade * breath` **every frame**, finding them with `scene.getObjectByName`, so
  after a theme flip re-adds `lighting.group`, `'lamp'` can resolve to the prop group.
- `useRoomTicker` ticks at 12 Hz and runs no timer at all under `still` (reduced motion or software GL); the canvas
  is `frameloop="demand"`.
- `readShelfPref(key, fallback)` returns the stored value only when `typeof` matches the fallback's.
- Hit-proxy clicks go `createProxyHandlers.onClick` → `clear()` → `onTarget(id)` (camera zoom, `?at=`).
- `Shelf3D.jsx:113` `zoomOff` (coarse pointer or < 1024 px) unmounts `RoomRail` and disables the proxies.

## Decisions (my call, auto; most from the Gemini plan gate)

- **Not a target.** `targets.js` / `targets.test.js` stay untouched; `lamp` is added to `hitProxies.js` only, as an
  *action* proxy. `createProxyHandlers` gains `onAction(id)`; an action id calls it instead of `onTarget`, does not
  deselect, and keeps the hover state (no `clear()`).
- **Not in the rail.** The rail is a "Zoom to a place" `<nav>` of `aria-current` buttons; a stateful switch does not
  belong there. A separate `LampToggle` (`aria-pressed`, label "Lamp", 44 px `min-h-11`) renders with the stage UI
  whenever the live canvas shows, on **all** viewports, so touch and narrow screens can switch it too (the proxy is
  desktop-only, like the rail). Its pressed style is distinct from `aria-current` and meets 4.5:1 in both themes.
- **State.** Stored as the string `'on'` / `'off'`: `readShelfPref('shelf.public.room.lamp', '')` mapped to
  `lampOverride: boolean | null`. `Shelf3D` reads the theme (`useThemeTokens()`) and derives
  `lampOn = lampOverride ?? theme === 'dark'`, so an unset preference follows live theme flips and a throwing storage
  still works for the session (`writeShelfPref`'s existing fallback).
- **Intensities.** A pure `lampLevels(theme, lampOn)` in `lighting.js` returns `{ lampI, shade, bulb }`:
  on = the theme's current values, except light-on, which gets its own tuned values (light has `lampI: 0` today);
  off = `LAMP_OFF` `{ lampI: 0, shade: 0.12, bulb: 0.1 }` in both themes (ruling during Task 1: "off" is today's
  light-theme lamp, so the light default stays pixel-identical and `props.test.js`'s pin holds; `apply`'s `lamp`
  defaults to `lampDefault(theme)`, 1 in dark and 0 in light). Values are tuned by screenshot on `high` and `low`
  (no bloom) tiers; the starting light-on guess is `{ lampI: 30, shade: 0.85, bulb: 1.4 }`.
- **One writer.** `createLightMotion().apply` takes a `lamp` scalar (0..1, the fade position) and writes all three
  from `lampLevels` blended by it, so the per-frame breath and the switch never fight. It finds the light by
  `o.isLight && o.name === 'lamp'` (the existing names stay: `room.test.js` and `props.test.js` pin them).
  `buildProps`/`RoomProps.setTheme` apply the bulb level on build and theme flip from the same helper.
- **Fade.** `RoomMotion`'s `useFrame` moves the scalar toward its goal by `delta / 0.25 s` and calls
  `state.invalidate()` only while it is still moving (the `RoomCamera` pattern); under `still` it snaps. A
  `useEffect` on `lampOn` calls `invalidate()` so a demand frame always paints the change.
- **No mockup loop:** D1 settled the behaviour; the visual is the existing lamp at two levels.

## Smoke check

None changes (no new route or public field).

## Plan

1. **Levels and motion.** `lampLevels` in `room/lighting.js`; `createLightMotion().apply(scene, theme, t, show,
   lamp)` writing lamp/shade/bulb from it, finding the light with `isLight`; `buildProps`/`RoomProps` bulb level from
   the helper. Tests (`lighting` and `motion.test.js`, real Three objects): levels per theme × on/off; `apply` with
   `lamp` 0 and 1 sets all three; after re-adding the lighting group the light (not the prop group) is written;
   `visible` stays true on lamp, shade and bulb.
2. **State, toggle, proxy.** `LampToggle.jsx` (+ test: `aria-pressed`, name, click toggles); `Shelf3D` state and
   persistence (+ tests: default follows theme and flips with it while unset, stored `'on'`/`'off'` wins, garbage and
   throwing storage fall back); `hitProxies.js` lamp action proxy and `onAction` in `createProxyHandlers` /
   `HitProxies.jsx` (+ `hitProxies.test.js`: pinned set updated, lamp click calls `onAction` not `onTarget`, no
   `clear()`); `RoomScene`/`RoomMotion` receive `lampOn`, fade/snap per Decisions (+ `RoomMotion.test.jsx`: steps
   when not still, snaps when still, invalidates on change). `content/shelf3d.js` hover label "Lamp".
3. **e2e, docs, changelog.** In `e2e/admin-site.spec.js`, a test named `3D shelf lamp toggle …` loading via the
   spec's `load(page, '')` (`?quality=low`): Tab to the Lamp button, Enter, `aria-pressed` flips, reload keeps it;
   repeat under `page.emulateMedia({ reducedMotion: 'reduce' })`. Update `components/shelf3d/README.md` and
   `room/README.md`; changelog bullet linking `/shelf/3d`. UI screenshots (dark/light × on/off) for the finish
   review, used to tune the light-on levels.

Accept (from `frontend/`): `npm run format:check`, `npm run lint`, `npm run typecheck`,
`VITE_DAILY_SALT=local npm run knip`, full `npm test`, `VITE_DAILY_SALT=local npm run build`,
`node scripts/check-entry-chunk.mjs`, then `npm run e2e:admin -- --grep "3D shelf"` (needs local Postgres);
`python3 scripts/docs-index.py check` at the root.

Ship notes: frontend only; no migration.

## Second opinion

Gemini plan gate, conversation b8a46d83-4b02-48df-b39b-22a40066419f. Verdict: fix first. Claims 1–5 and 8 were
checked against the code (paths above) before acceptance.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | `'lamp'` names collide; `RoomMotion` rewrites lamp intensity every frame | accepted: one writer, `isLight` lookup |
| 2 | Critical | `targets.js` is for camera zoom targets; proxy clicks zoom | accepted: action proxy, `onAction` |
| 3 | Critical | ticker is 12 Hz and absent under `still` | accepted: `useFrame` fade, snap under `still` |
| 4 | Critical | `readShelfPref` type-matches the fallback; `Shelf3D` lacks the theme | accepted: `'on'`/`'off'` strings, `lampOverride` |
| 5 | Important | bulb omitted; no light-on levels | accepted: `lampLevels` incl. bulb, tuned by screenshot |
| 6 | Important | e2e lives in `admin-site.spec.js`, needs `?quality=low` and explicit reduced motion | accepted |
| 7 | Important | planned tests would not catch the `visible` / reduced-motion bugs | accepted: real Three objects, still vs not |
| 8 | Important | no control below 1024 px or on touch | accepted: `LampToggle` on all viewports |
| 9 | Important | `aria-pressed` switch inside the zoom `<nav>` | accepted: toggle outside the rail (departs from D1's "rail button", recorded) |
| 10 | Minor | click clears hover; READMEs and content not listed | accepted |

Gate: final review (B-tier) · `gemini-4-neon-high` · verdict **fix first**. G1 was checked against `Shelf3D.jsx` before
acceptance; fixes in 0bfd5715.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | Zoomed desktop's Back bar (`left-3 top-3 z-10`) covers the toggle | accepted: while zoomed the toggle renders inside the Back bar (my call), one copy only; page test and e2e at `?at=n64` |
| 2 | Important | A theme flip while unset fades at the new theme's levels | accepted: the fade snaps on a theme change; only a toggle fades |
| 3 | Important | Unclamped `delta` skips or snaps the fade after a pause | accepted: step clamped to `min(delta, 0.05)` |
| 4 | Important | `RoomScene` `lampOn = false` default defeats the theme fallback; dead lamp proxy without `onLamp` | accepted |
| 5 | Important | Two Shelf3DLamp tests can't tell override from theme-following | accepted: rewritten to discriminate |
| 6 | Important | No test of RoomScene → RoomMotion/HitProxies wiring or HitProxies' ref stability | accepted |
| 7 | Important | `LAMP_LIGHT_ON` tuned on the low tier only | resolved: the Opus review shot `?quality=high` (bloom threshold 1.5; bulb ≈1.59 just crosses, halo matches dark-on) |
| 8 | Minor | e2e accepts either initial `aria-pressed` | accepted: dark load starts `true` |
| 9 | Minor | `onAction` not dispatched by id | accepted |
| 10 | Minor | RoomMotion rig lacks the prop group | accepted |

Not changed: the off bulb's `max(0.5, …)` clamp is the pre-existing look.

Opus whole-branch review (stands in for /code-review): approve, 6 Minor; #1, #3, #4 and #5 (changelog wording) fixed in
0bfd5715, #2 (peach washes lighter on high) and #6 (Shelf3D re-renders on a theme flip) noted.
