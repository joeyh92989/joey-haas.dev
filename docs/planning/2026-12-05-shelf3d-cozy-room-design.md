---
type: design
status: done
pr: 748
kind: UI/UX
mode: gated
---

# 3D shelf: the cozy room

Epic #708. Replaces the cel-shaded bookcase at `/shelf/3d` with a lofi diorama of a
bedroom at dusk, with the game collection on a bookcase inside it. Folds in #722
(shelf props).

## Problem

Joey's feedback on the launched 3D shelf (2026-12-04):

1. "The cartooney style is not landing, it just looks boring and plain."
2. "The boxes should look more realistic to what they are."

The design loop then moved from a realistic bookcase (round 1, direction A of
`mockups/2026-12-04-shelf3d-realism/`) to a cozy room. Joey's reference was a lofi
wallpaper: a kid's bedroom at dusk, a CRT on a stand, a lamp, light through
blinds, a console on the floor. He asked for "something similar but with Nintendo
64 and a switch", and for the toys to be "more me": a LEGO Hoth scene with an AT-AT.

## Scope

**In**

- The room: walls, a window with blinds whose shadows fall across the scene, floor,
  rug, skirting, outlet, side table and lamp, beanbag, framed print, TV stand, CRT.
- The bookcase holding all games, with realistic cases: Switch (clear case, red
  spine), Switch 2 (red case, art across the spine) and N64 (cardboard box, black
  spine, red head band, vertical title).
- Props: N64 console with a cartridge and a wired controller, a Switch in its dock,
  the brick-built Hoth scene (AT-AT, snow baseplate, troopers, turret, snowspeeder)
  on the bookcase top, a build in progress on the rug (loose bricks, a half-built
  hull, a figure, an instruction booklet with no text).
- The CRT shows the Playing game's cover behind a CRT shader. Clicking it opens that game.
- Interaction: hover slides a case out and turns it, click opens the show view (a
  focus pull: the room blurs and dims behind the case) with the existing
  `InspectDrawer`. The camera is fixed, with a small pointer parallax on desktop only.
- Look: physically based materials, soft shadows, bokeh depth of field, bloom, grain,
  dust motes, an idle CRT flicker and a slow light "breath". Dark theme = dusk, light
  theme = sunny afternoon.
- Phone: a staged design (a room view, then a shelf view), tap to slide out, tap
  again or Show to open, a pick bar with Previous/Next, page scroll passes through.
- Quality tiers (high, medium, low), adaptive stepping, a `?hud=1` overlay, a poster
  fallback when WebGL is missing or too slow, and a still frame under reduced motion.
- AT-AT polish Joey asked for on top of the mockup: a larger walker and whiter,
  clearly readable snow.

**Out**

- Comics on the bookcase (#721 stays deferred).
- Any backend change. Covers keep coming straight from IGDB (CORS allowed).
- Free orbit or zoom (removed, at Joey's request).
- Real Nintendo, LEGO or Star Wars logos, wordmarks or box art. Silhouettes and
  colours carry the reference.
- Footage or recreations of any real game on the CRT.

## Mockup (the spec)

Chosen: **direction A, lofi diorama**,
[`mockups/2026-12-05-shelf3d-cozy-room/a.html`](mockups/2026-12-05-shelf3d-cozy-room/a.html)
(gitignored; local only). Shots in the same folder under `shots/`:
`a-1280-dark`, `a-1280-light`, `a-390-dark`, `a-390-light`, `a-390-shelf`,
`a-390-selected`, `a-390-show`, `a-hover`, `a-show`, `a-n64-closeup`,
`a-hoth-closeup`, `a-lego-closeup`, `a-390-poster`.

Rejected:

| Direction | Why not |
|---|---|
| Round 1 A, realistic bookcase (walnut, personality layers) | Superseded: Joey wanted a room with a mood, not a nicer bookcase |
| Round 2 B, pixel-art 3D (low-res render, palette, dither) | Spines too small to read; TV image goes muddy through the palette |
| Round 2 C, hand-drawn 2D pixel room | Not 3D; every prop is hand-drawn code; spine titles are flecks |
| X-wing / TIE / droid props | Replaced by the Hoth scene, Joey's favourite childhood set |
| Ball and coloured blocks | Copied from the reference, "not really me" |

Acceptance for the whole epic: **the built page matches `a.html` at 1280 and 390,
in both themes**, plus the AT-AT polish. The finish review compares screenshots.

## Solution

```mermaid
flowchart TD
  P[pages/Shelf3D.jsx] -->|flag shelf3dRoom| R[RoomScene.jsx: Canvas, renderer settings, tiers]
  P -->|flag off| OLD[Scene.jsx: current toon bookcase]
  R --> ROOM[room/*.js builders: pure functions returning Object3D]
  R --> CS[RoomCases.jsx: instanced case shells + spine atlas]
  R --> TV[CrtScreen.jsx: Playing cover + CRT shader]
  R --> FX[usePostFx.js: three jsm EffectComposer, Bokeh, Bloom, grain]
  R --> CAM[RoomCamera.jsx: fixed views, parallax, phone stages]
  CS --> SEL[SelectionContext: unchanged]
  SEL --> D[InspectDrawer: unchanged]
  SEL --> L[ShelfList: unchanged]
  R --> Q[useQuality.js: tier, adaptive step-down, HUD]
  P -->|no WebGL or tier below low| POSTER[poster image + list]
```

### Decisions and tradeoffs

1. **Port the mockup's builders as plain three.js, mount with `<primitive>`.** The
   room (about 1,300 lines in the mockup's `room.js` and `bricks.js`) is static
   geometry. Rewriting it as JSX would double the work and invite drift from the
   spec. The builders become pure functions in `components/shelf3d/room/`
   (`buildRoom(theme, tier)`, `buildN64()`, `buildHoth()`...), each returning a
   `Group` and a `dispose()`. They can be unit-tested for structure (mesh counts,
   bounds, no NaN). Interactive parts (cases, TV, camera) stay in R3F components so
   they share `SelectionContext`. *Tradeoff:* two styles in one module, so the
   README explains where the line is.
2. **No new dependency for post-processing.** `three/examples/jsm/postprocessing`
   (`EffectComposer`, `RenderPass`, `BokehPass`, `UnrealBloomPass`, `OutputPass`)
   ships with three 0.187, which is already pinned. `@react-three/postprocessing` would
   add a package and a second effect system. A small `usePostFx` hook takes over
   R3F's render loop (`useFrame(..., 1)`).
3. **Instanced cases with a spine atlas.** In round 2 this cut draw calls from 659
   to about 120 to 260, with four instanced shells and one instanced spine layer.
   Picking uses `instanceId`. The hovered or selected case is drawn as a separate
   mesh while it moves, so its cover face can load without touching the atlas.
4. **A new flag, `shelf3dRoom` (`'admin'`).** The live page stays on the current
   scene until the room is complete, matching how #708 shipped. #720 (removing
   `shelf3d`) can still land on its own date. Launch flips `shelf3dRoom` on, and a
   follow-up removes the old toon code (`Outlined.jsx`, `toon.js`, `caseFill.js`,
   `CameraControls.jsx`, `FitCamera.jsx`) and the flag.
5. **Camera presets go.** All / Playing / Favorites tweened an orbit camera. With a
   fixed camera, the Playing game is on the TV (click it) and favourites keep their
   foil dot. The toolbar keeps search and filters. The preset buttons are removed.
6. **Design-system rule change.** `docs/design-system.md` says the scene "defines
   no palette of its own". The room needs real object colours (walnut, a red
   Switch, grey plastic, snow). New rule: *objects keep their real colours; the room
   (walls, light, sky) follows the theme; UI chrome over the canvas uses tokens.*
   **Needs Joey's OK; it is part of approving this plan.**
7. **Search dimming is redone for the new materials.** The current shader fade
   mixes toward `--bg` in sRGB. In the room, unmatched cases get a per-instance
   attribute that darkens and desaturates them, pushes them back 0.12, and turns off
   picking. A per-instance colour is used in place of the four custom programs.
8. **Phone uses stages, not a shrunk room.** In any single portrait frame, a spine
   is about 3 px wide and can't be tapped. In the shelf view it is 12 to 20 px. This
   is the designer's call, checked in the round 2 shots.
9. **Quality tiers.**

   | Tier | Pixel ratio | Depth-of-field taps | MSAA | Bloom | Shadow map |
   |---|---|---|---|---|---|
   | high (desktop default) | up to 2 | 44 | 4x | full | 2048 |
   | medium (phone default) | 1.5 | 16 | 2x | half size | 1024 |
   | low | 1 | none | 2x | off | 1024 |
   | poster | n/a | n/a | n/a | n/a | n/a |

   The tier steps down one level after about 2 s under 45 fps. The shadow map
   redraws only when something moves. `?q=high|medium|low` pins a tier, `?hud=1`
   shows the overlay, and `?poster=1` forces the poster.

### Performance budget

Measured in software GL for round 3; real-GPU numbers come from task 6.

| | Draw calls | Triangles |
|---|---|---|
| Desktop room | ≤ 260 | ≤ 110k (round 3: 100k) |
| Phone room, medium | ≤ 240 | ≤ 110k |
| Phone shelf view | ≤ 130 | ≤ 45k |

- The `Shelf3D` chunk may grow, but `three` stays out of the entry chunk
  (`scripts/check-entry-chunk.mjs`).
- Baked poster images: under 250 KB each (webp).
- **The hard gate:** at least 45 fps on medium on Joey's phone, in the room view
  and the shelf view, measured with `?hud=1`.

## Accessibility

Unchanged in substance. `ShelfList` and `InspectDrawer` stay the canvas's twin:
search, filters and Previous/Next drive both. The TV's "open the Playing game"
link sits in the list header as plain text. The phone pick bar is real buttons.
Under reduced motion there is no idle animation and no parallax, slide-outs snap,
and the depth-of-field pull is a fade. The poster fallback keeps the list.

## Sources

- Reference image: `mockups/2026-12-05-shelf3d-cozy-room/ref/reference.png`.
- Mockup notes (cost, built vs faked, accessibility mapping):
  `mockups/2026-12-05-shelf3d-cozy-room/index.html`.
- Current module: `frontend/src/components/shelf3d/README.md`.
- Post-processing passes: `frontend/node_modules/three/examples/jsm/postprocessing/`
  (three 0.187.0).

## Open questions

1. The design-system rule change (decision 6): approved with this plan or not.
2. Real-phone frame rate is unmeasured. Task 6 measures it on Joey's phone with
   `?hud=1`. If medium can't hold 45 fps, the fallback is low as the phone default,
   then the poster.
3. N64 show view: IGDB covers are portrait, and the box front is landscape. The
   mockup puts the art over a blurred fill. It stays that way unless a landscape art
   source turns up.
4. The phone shelf view shows all three rows at once. Swiping between rows is not
   built and is left out unless the phone test says it's needed.

## Smoke check

No change. The title stays `<title>3D shelf · My Shelf</title>` (`scripts/smoke.sh`,
`e2e/smoke.spec.js`). The launch task re-checks both.

---

# Plan

Tracking: stories under epic #708, one per task below. #722 is closed into task 3.
Model: Sonnet for every task unless one says otherwise. Implementers run two at a
time on disjoint files. Each task leaves the old scene untouched until task 7.

### Task 1 (#747): Room renderer, shell and fixed camera (`shelf3dRoom` flag)

- **Files:**
  - `lib/flags.js`, `pages/Shelf3D.jsx` (branch on the flag)
  - New: `components/shelf3d/RoomScene.jsx`, `RoomCamera.jsx`,
    `room/buildShell.js`, `room/lighting.js`, `room/README.md`
- **What:**
  - Canvas with shadows, ACES tone mapping and a RoomEnvironment map.
  - Walls, the window with blinds and stripe shadows (shadow-casting bars), floor,
    rug, skirting and outlet.
  - The dusk and afternoon lighting rigs; a theme flip swaps them with no reload.
  - Fixed camera views from the mockup with pointer parallax (about 1.8°, desktop
    only, off under reduced motion). Camera presets are hidden while the flag is on.
- **Acceptance:**
  - With the flag, the empty room matches the mockup's walls, window and light at
    1280 and 390, both themes. Without it, nothing changes.
  - Unit tests: the builders return groups with the expected children, `dispose()`
    frees their geometries, and the flag routes correctly.

### Task 2 (#741): Bookcase and instanced realistic cases

- **Files:**
  - New: `room/buildBookcase.js`, `RoomCases.jsx`, `room/caseShells.js`,
    `room/spineAtlas.js`
  - Moved and reused: `lib/spineTexture.js` (new spine designs per platform)
- **What:**
  - The bookcase, with three rows.
  - Switch, Switch 2 and N64 shells, instanced.
  - Spine art: the mockup's labels, the foil dot for favourites, N64 box spines.
  - The Playing game on its easel.
  - Hover slide-out and turn (50% of depth; N64 40%), using the mockup's clipping
    trick.
  - Click opens the show view (case flies to centre, focus pull) and the existing
    drawer.
  - Search dimming (decision 7).
- **Acceptance:**
  - Matches `a-1280-dark`, `a-hover` and `a-show`.
  - All 109 games are present and pickable.
  - The list and drawer stay in sync both ways.
  - Draw calls stay within budget.
  - Existing `SelectionContext`, `ShelfList` and `InspectDrawer` tests still pass.
  - New tests for the atlas packing and for instance ↔ id mapping.

### Task 3 (#742): Room props (closes #722)

- **Files:** new `room/buildProps.js`, `room/buildN64.js`, `CrtScreen.jsx`
- **What:**
  - Side table and lamp (with its glow), beanbag, framed print (original abstract
    art), TV stand, CRT body.
  - The CRT screen: the Playing game's cover, scanlines, curvature and flicker.
    Clicking it selects that game.
  - The N64 with a cartridge (labelled with an N64 cover from the collection) and the
    controller with its cable.
  - The Switch in its dock.
- **Acceptance:**
  - Matches `a-1280-dark` and `a-n64-closeup`.
  - Props are not focusable or pickable, except the TV.
  - Flicker stops under reduced motion.

### Task 4 (#743): The Hoth brick scene and the rug build

- **Files:** new `room/bricks.js` (brick, plate and stud primitives, merged into one
  mesh with vertex colours), `room/buildHoth.js`, `room/buildRugBuild.js`
- **What:**
  - The mockup's AT-AT, baseplate, troopers, turret, snowspeeder on its stand, and
    the rug build with its booklet.
  - **Plus the polish:** a larger AT-AT (it reads clearly in the 1280 room view,
    about 1.5x the mockup) and whiter snow with visible stepped snowbanks in the
    dark theme.
- **Acceptance:**
  - Matches `a-hoth-closeup` and `a-lego-closeup` in layout, with the polish visible
    in a new 1280 dark shot.
  - The light theme doesn't blow out the snow.
  - No logos.
  - About one draw call per merged scene, and the triangle budget is held (cut
    baseplate studs first if needed).

### Task 5 (#744): Post-processing, motion and quality tiers

- **Files:** new `usePostFx.js`, `useQuality.js`, `QualityHud.jsx`; poster images in
  `public/shelf3d/`
- **What:**
  - The effect chain: bokeh depth of field (also used for the show view's focus
    pull), bloom, grain and the output pass.
  - Dust motes, CRT flicker and the light breath; a still frame under reduced motion.
  - The tier table, adaptive step-down, `?q=`, `?hud=1` and `?poster=1`.
  - The baked posters for dark and light, plus the poster fallback path.
- **Acceptance:**
  - Each tier renders.
  - Step-down is covered by a unit test with a faked clock.
  - No WebGL shows the poster and the list.
  - `three` stays out of the entry chunk.

### Task 6 (#745): Phone stages and touch

- **Files:** `RoomCamera.jsx` (stages), new `PickBar.jsx`, `pages/Shelf3D.jsx`
  (stage state)
- **What:**
  - The room view, and the shelf view (entered from "Browse the shelf" or a tap on
    the bookcase; left with "Back to the room").
  - Tap to slide out, a second tap or Show to open, a tap elsewhere to put back.
    Taps snap to the nearest case.
  - The pick bar's Previous/Next and sideways drag.
  - Vertical swipes scroll the page.
- **Acceptance:**
  - Matches `a-390-dark`, `a-390-shelf`, `a-390-selected` and `a-390-show`.
  - An e2e test (mobile emulation) runs the full tap flow and checks the page still
    scrolls.
  - **Joey measures ≥ 45 fps on medium on his phone** in both views with `?hud=1`.
    This needs a preview URL or LAN serving; the task asks first.

### Task 7 (#746): Launch

- **Files:**
  - `lib/flags.js` (`shelf3dRoom` on)
  - `docs/design-system.md` (the 3D shelf section rewritten, with the rule change)
  - `frontend/changelog.md` (a bullet under the ship date)
  - `components/shelf3d/README.md`
  - Visual baselines via `update-visual-baselines.yml`
- **What:** flip the flag on, and remove the camera preset buttons from the toolbar.
- **Acceptance:**
  - Production screenshots at 1280 and 390 in both themes match the mockup.
  - `smoke.sh` is green, with the title unchanged.
  - No new errors from `render-logs.sh`.
- **Follow-up (separate story, a week later, with #720):** delete the old toon
  scene files and both flags.

### Order

```mermaid
flowchart LR
  T1[1 shell + camera] --> T2[2 cases]
  T1 --> T3[3 props]
  T1 --> T4[4 Hoth]
  T2 --> T5[5 post-fx + tiers]
  T3 --> T5
  T4 --> T5
  T2 --> T6[6 phone]
  T5 --> T6
  T6 --> T7[7 launch]
```

Tasks 2 and 3 run as one pair, then 4 starts while 2 or 3 finishes. Each is one PR
behind the flag.

### Ship notes

- No migration and no backend change.
- Every PR merges behind `shelf3dRoom` (`'admin'`).
- Rollback after launch: flip `shelf3dRoom` back to `'admin'`, a one-line PR. The
  old scene stays in the tree until the follow-up deletes it.
