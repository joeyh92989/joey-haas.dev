---
type: design
status: done
kind: fix
mode: auto
---

# 3D shelf internals fixes (#780, #783, #784, #788 fetch, #790, #792 room rows)

## Problem

A Gemini review of the launched 3D room (2026-12-07) filed bugs in the room's
scene code and want list. Each issue holds the reproduction; summary:

- **#780** At desktop widths the floor want box sits in front of the
  bottom-right Nintendo Switch 2 bookcase section, hiding spines and a picked
  case.
- **#783** `RoomMotion.jsx` and `CrtScreen.jsx` create GPU objects in
  `useState` and dispose them in a `useEffect` cleanup, so StrictMode's
  setup → cleanup → setup renders disposed objects.
- **#784** RoomWantList's window capture-phase Escape listener closes the want
  list before an open dialog or the masthead More menu gets the key.
- **#788 (fetch half)** RoomWantProvider and RoomStrip each call
  `useSnapshotThenLive('next')`, so `/api/public/next` is fetched twice (same
  on `/shelf/games`).
- **#790** `buildPostFx.setSize` divides by width/height with no zero guard
  (Infinity uniforms, 0×0 targets); with `?hud=1`, QualityHud covers "Back to
  the room" / "Browse the shelf".
- **#792 (room part)** RoomWantList rows with neither `item_id` nor
  `igdb_url` are plain `<div>`s that still highlight on hover; external IGDB
  links have no ↗ mark; the empty list is a raw `<p>` instead of EmptyState.

## Scope

In: the above. Files owned: `components/shelf3d/room/buildWantBox.js`,
`room/targets.js`, `RoomProps.jsx` (want box placement only), `RoomMotion.jsx`,
`CrtScreen.jsx`, `room/buildPostFx.js`, `usePostFx.js`, `QualityHud.jsx`,
`RoomWantList.jsx`, `lib/useSnapshotThenLive.js`, their tests.

Out: Shelf3D.jsx and its overlays (PR "3D page"), PickBar/RoomStrip/WantList
(PR "shelf polish").

## Solution and decisions (my calls, auto mode)

1. **#780** Move the want box out of every bookcase section's camera frame
   and the picked-case flight path, keeping it on the floor and visible in the
   room view. If no spot works, hide it while the camera is on a bookcase
   section or a pick. Chosen by checking each `sectionTarget` frustum in
   code, then confirming with a screenshot. A pure-geometry test pins it: the
   box's bounds are outside every section frustum.
2. **#783** Create and dispose the motes and the CRT screen in the same effect,
   kept in state set from the effect (the `RoomProps.jsx` pattern named in
   `components/shelf3d/README.md`). `useFrame` and JSX skip a null instance.
3. **#784** Escape is handled in the bubble phase on window and ignored when
   `event.defaultPrevented`, or when an open `dialog` or an expanded masthead
   disclosure exists. One press closes one layer.
4. **#788** `useSnapshotThenLive` shares one in-flight live request per name
   (a module-level map cleared when the request settles), as `readSnapshot`
   already shares snapshot reads. Both callers stay; one request goes out.
5. **#790** `setSize` returns early on any `<= 0` width, height or dpr, and the
   initial composer sizes use `Math.max(1, …)`. QualityHud moves to the
   stage's bottom-left, `pointer-events-none`, clear of the top buttons.
6. **#792** Hover styling only on link rows; external IGDB links get a
   visually marked ↗ with an accessible "(opens IGDB)"-style label matching
   the repo's existing external-link pattern; the empty list uses
   `<EmptyState>`.

## Sources

Issues #780, #783, #784, #788, #790, #792; `components/shelf3d/README.md`
(StrictMode-safe GPU pattern); `docs/design-system.md` (Escape layering,
EmptyState); `lib/snapshot.js` (`readSnapshot` caching).

## Open questions

None blocking.

## Smoke check

No title, header or route change.

## Plan

Each task: a failing test first where vitest can show it, then the fix; lint
and the touched tests pass before the commit.

1. **#790 setSize guard + HUD position.** buildPostFx.js, usePostFx.js,
   QualityHud.jsx. Test: `setSize({width:0,height:0,dpr:1})` leaves texel
   finite. AC: passes.
2. **#783 GPU lifetimes.** RoomMotion.jsx, CrtScreen.jsx. Test: under
   StrictMode, render → the instance used after remount is not disposed (spy
   on `dispose`). AC: passes.
3. **#788 shared in-flight live fetch.** useSnapshotThenLive.js. Test: two
   hooks with `'next'` mounted together → one fetch. AC: passes; existing
   hook tests green.
4. **#784 Escape layering.** RoomWantList.jsx. Test: with an open `<dialog>`
   or a handler that `preventDefault`s, Escape leaves the want list open;
   alone, Escape closes it. AC: passes.
5. **#792 room rows.** RoomWantList.jsx. Tests: non-link row has no hover
   class; IGDB link has the external mark; empty list renders EmptyState.
6. **#780 want box clear of sections.** buildWantBox.js / targets.js /
   RoomProps.jsx. Test: geometry check against each section target. AC: test
   passes and a 1440×900 screenshot of `?at=platform-nintendo-switch-2` shows
   no box in frame (attached in the PR).

Ship notes: no migration. 3D visual baselines may need the CI-runner
regeneration.
