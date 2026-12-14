---
type: design
status: done
pr: 777
kind: feature
mode: gated
---

# 3D shelf: launch the cozy room (#746, #774, #775)

## Problem

The cozy room (epic #708) is finished and runs for admins behind `shelf3dRoom: 'admin'`.
Three stories stand between it and everyone:

- **#774** At 768–1023 px with a fine pointer, no route reaches the room's targets (Want list, TV,
  console, tally board). `zoomOff` (`pages/Shelf3D.jsx:144`, up to 1023 px) removes the rail, hit
  proxies and `onTarget`, but `phone` (`RoomScene.jsx:82`, up to 767 px) keeps the stage buttons
  and the want button off.
- **#775** The baked poster (`public/shelf3d/room-{dark,light}.webp`, last baked in #753) predates
  the want box, and the poster is the fallback for every visitor without WebGL. Once the flag is
  on, the poster is public.
- **#746** Turn the flag on, rewrite the design-system 3D section, add the changelog bullet.

## Scope

In: the three stories above, in one PR. Rollback is one line (`shelf3dRoom: 'admin'`).

Out:
- **#720** (remove both flags, delete the old toon scene and the camera presets) waits a week of
  the room being live, about 2026-12-14.
- **#721** comics stays deferred.

## Decisions (my calls)

- **L1, #774:** pass `zoomOff` to `RoomScene` as its own `staged` prop. It gates only the stage
  buttons, the want button and `setStaged`. The camera stages and `useQuality` stay keyed to
  `phone`, so a desktop at 900 px keeps the landscape camera. This is the researcher's option B.
  Option A (widening `phone`) would give a 900 px desktop the portrait camera stages.
- **L2:** the camera preset buttons are already hidden whenever the room is on
  (`Shelf3D.jsx:551`). Deleting them belongs with the old scene in #720, not here.
- **L3, visual baselines:** `/shelf/3d` has no visual baseline (`e2e/visual.spec.js` routes). That
  acceptance item in #746 is met by the production screenshots at 1280 and 390 px in both themes
  after deploy.
- **L4, poster:** re-bake with the README recipe (`components/shelf3d/README.md`, poster section):
  Playwright against `npm run dev` with `?flags=shelf3dRoom&quality=high`, 1280×720, converted
  with `sharp` (`npm i --no-save`). The alt text gains the want box.
- **L5, changelog:** add one bullet under `## 2026-12-07` linking `/shelf/3d`.

## Tasks

1. **#774 stage controls whenever the rail is gone.** Files: `pages/Shelf3D.jsx`,
   `components/shelf3d/RoomScene.jsx`, `RoomStageUi.jsx` if needed, plus tests.
   - At 900 px with a fine pointer, the stage buttons and the want button show, and each target
     opens.
   - At 1024 px and up there is no change: the rail and hover are as before.
   - Phones are unchanged.
   - Tests: a unit test on the gate, and an admin e2e test titled with "3D shelf" at 900×800 that
     opens the Want list from the stage.
2. **#775 poster.** Files: `public/shelf3d/room-dark.webp`, `room-light.webp`,
   `content/shelf3d.js` (`posterAlt*`).
   - Both images show the want box and are 1280×720 WebP.
   - The alt text names the box.
3. **#746 launch.** Files: `lib/flags.js` (`shelf3dRoom: 'on'`), the flag tests
   (`Shelf3DRoom.test.jsx` "signed-out" case and its siblings), `docs/design-system.md`
   (3D section rewritten: objects keep their real colours, the room follows the theme, UI chrome
   uses tokens; the toon-scene text goes), `components/shelf3d/README.md`, `frontend/changelog.md`.
   - A signed-out visitor gets the room.
   - `npm test`, lint and build are green.
   - The smoke title is unchanged: `<title>3D shelf · My Shelf</title>`.

## Smoke check

`scripts/smoke.sh` already pins the title and `e2e/smoke.spec.js` the heading. Neither changes.
After deploy:
- production screenshots at 1280 and 390 px, dark and light;
- `render-logs.sh 30 error` exit 0.

## Ship notes

There is no migration and no secret or setting change. Rollback: a PR setting
`shelf3dRoom: 'admin'`.
