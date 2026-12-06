# shelf3d/room

The cozy room's static parts (epic #708, plan `docs/planning/2026-12-05-shelf3d-cozy-room-design.md`),
ported from the mockup's `shared/room.js`. Heavy: import only from the lazy
`pages/Shelf3D.jsx`, through `RoomScene.jsx`.

## The split

- **Plain-three builders** live here. Each is a pure function that returns
  `{ group, dispose }`: a `THREE.Group` and a function that calls `dispose()`
  on every geometry, material, texture and instanced mesh the builder created. `RoomScene` mounts the
  group with `<primitive object={group} />` and calls `dispose()` on unmount
  or when the inputs change. They need no React, so tests build them directly.
- **Interactive parts** (cameras, cases, the TV: later stories) stay in R3F
  components next to `RoomScene.jsx`, because they share `SelectionContext`.

| File | What |
|---|---|
| `buildShell.js` | `buildShell(theme)`: floor, walls, skirting, outlet, rug, and the window (frame, sill, sky, blinds as one `InstancedMesh`, and `stripeBars`, an invisible instanced mesh that casts the sun's stripes). Empty `bookcase` and `tvStand` groups mark where later stories add those. Exports `RX`, `BOOKCASE_AT`, `TV_STAND_AT`. |
| `lighting.js` | `THEMES` (dark = dusk, light = afternoon; colours, intensities, `bg`, `exposure`, `env`), `themeFor(name)` and `buildLighting(theme)`: hemisphere light, the sun (the only shadow caster), the window fill, the lamp and the TV glow. |
| `buildBookcase.js` | `planBookcase(items)` (pure numbers: three rows, the width that fits every game, each case's place, the Playing game on the easel; the shelf width sets `bookcaseZ`) and `buildBookcase(plan)` (planks, sides, top, plinth, back, easel; the group the cases are added to). `kindOf`, `sizeOf`. The empty `bookcase` mount in `buildShell` is unused now. |
| `caseShells.js` | `buildCaseRig({ plan, numbers })` (the wall's API, #758: `beginWallPage`, `paintWallCover`, `setWall`, `stepWall`, `setWallDim`; a case's pose blends from its shelf slot to its ledge slot by `wallMix` over 0.62 s with a stagger, a cut under reduced motion, and `home` is never rewritten; two wall cover meshes alternate per page): one `InstancedMesh` per kind (Switch clear, Switch 2 red, N64 box, disc keep case), one for all spines from a single atlas and one for the covers on exposed faces; instance to game id both ways (`idAt`, `instanceOf`); `setMatched` (per-instance `aDim`: dark, desaturated, pushed back); `createMovingCase`; `restPose`, `hoverTarget`, `showDistance`. |
| `coverWall.js` | The cover wall's numbers (#758), pure: `layoutWall({ games, aspect, page, rowsPer })` (3 ledges, up to 33 covers a page, the wall frame and `halfW`, each cover's slot and size from the case's own size), `wallBasis`/`wallPoint` (the wall's plane in world space), `stepFocus` (arrows, paging), `tagBoxes`, `isWideCover`/`WIDE_PX` (100 px, where the word and number show), `placeCard` (the hover card's place beside a projected cover). |
| `tagAtlas.js` | The tag and sticker atlases (#758): `STATUS_SHAPES` (the five marks), `tagFields`, `cardLines`, `spokenLine`, `buildTagAtlas` (one tile per game), `buildStickerAtlas` (heart, ribbon, title card) and the Canvas2D drawers. |
| `spineAtlas.js` | `packRects` (rows, tallest first, stable), `atlasUvs`, `buildAtlas` (Canvas2D tiles; the art is `lib/roomCaseArt.js`). |
| `bricks.js` | The brick kit (#743): `createKit()` writes bricks, plates, tiles, slopes, studs and figures into one geometry with vertex colours; `brickMaterial(track, theme)` is the glossy ABS look (low roughness, clearcoat, and in dusk a faint emissive scaled by vertex colour so snow glows and grey bricks do not); `inert()` makes a group unpickable. Studs are plain, with no logo. |
| `buildHoth.js` | `buildHoth({ theme, bookcase })`: the Hoth scene on the bookcase top, one merged mesh. AT-AT at 1.5x the mockup (`SCALE`), snow baseplate with stepped banks (bricks, tiles, slopes), ice, two troopers, a dish turret, a snowspeeder on a clear stand. Snow is whiter at dusk and pulled down in the light theme (`SNOW`). `bookcase = { z, topY, width }` `RoomBricks` fills it from `planBookcase(items)` (z, top, width, easel); `BOOKCASE` is the 109-game default for tests. The scene shifts left rather than touch the easel. |
| `buildRugBuild.js` | `buildRugBuild({ theme })`: the build in progress on the rug near the N64 (a half-built hull, a finished panel, loose bricks, one figure; one merged mesh) and the instruction booklet (one mesh, painted step drawings, no text). Positions are the mockup's. |
| `buildPostFx.js` | `buildPostFx({ renderer, scene, camera, tier, theme, size })` (#744): the effect chain as plain three, `{ composer, passes, render, setSize, setTheme, dispose, targetCount }`. A scene pass into one MSAA target with a depth texture, a depth-of-field `ShaderPass` (`TAPS` from the tier), `UnrealBloomPass` (absent on low), the grain and vignette grade, `OutputPass`. `render(delta, { amount, dist, seed })` sets the focus pull (focus, range, show, dim) and the grain seed. Exports `ROOM_FOCUS` (36, the camera distance) and `GRADES`. It switches the renderer's `info.autoReset` off and restores it on dispose, so draw calls count every pass. |
| `motion.js` | `createMotes()` (150 additive dust points, positions a pure function of the clock, unpickable), `breathAt`, `windowAt`, `tvFlickerAt` (all exactly 1 at t = 0) and `createLightMotion()`: writes the lamp, shade emissive, sun and TV light intensities from a theme and the clock, looking the lights up by name (the rig is rebuilt on a theme flip). |
| `sections.js` | `bookcaseSections(plan)` (#757): the bookcase's sections from the cases on it. Runs of 6 or more of one platform are sections (`platform-nintendo-64`), shorter neighbours pool into `mixed`, a pool under 6 joins its neighbour, and more than 5 sections or half the shelf mixed falls back to the shelves (`shelf-top`, `shelf-middle`, `shelf-bottom`). A platform section also counts that platform's games off the planks (the easel). Each has `id`, `label`, `count`, `ids`, per-shelf `spans` and the world z extent. `platformFirst(items)` is the room's bookcase order: grouped by platform, biggest first, the page's sort within each, so the runs exist whatever the sort (the cards view and the flat scene keep their order). `wholeBookcase(plan)` is the extent of the whole case. |
| `targets.js` | The camera's targets (#757), pure numbers: `VIEWS` (`room`, the live whole-room view, and the phone's `hero`), `PROP_VIEWS` (`tv`, `n64`, `dock`, `rug`, `board`, from the mockup's framing table), `hothView(plan)`, `sectionTarget(section, plan, aspect)` (the bookcase's front, centred on the section's z extent and shelves, wide and tall enough to hold it), `targetView(id, { plan, sections, aspect })` and `cameraGoal(...)`, which gives the camera `{ key, view }`: the phone's shelf view, else the target's view, else the room. A new `key` is an eased 0.85 s move. A target that needs the plan is the room until the plan exists. `cameraGoal` takes a `wall` layout and, for a games target (a section or all), gives the `wall` view with the key `wall:<target>@<halfW>`, so a page turn is not a new move. The tally board is the last prop (`board`, #759: `PROP_VIEWS.board` from the mockup's framing table, `PROP_IDS`). |
| `hitProxies.js` | The whole-room view's clickable places (#757): `proxyEntries(plan, sections)` (a box per prop, the snow scene, and each span of each section), `buildHitProxies` (invisible meshes: `visible = false`, so never drawn, but three's raycaster does not read `visible`; a test casts a ray through them), `buildBrackets` (the hover cue: one `LineSegments` of corner brackets, drawn without depth, hidden when idle) and `createProxyHandlers` (the nearest proxy takes the event, so the cases behind are never hovered or picked; hover shows the cue, the label and the cursor; a click calls `onTarget` and a drag does nothing). Draw calls and triangles stay as they were; only the cue adds one line mesh while it shows. |
| `buildTallyBoard.js` | `buildTallyBoard()` (#759): the tally board on the right wall (`TALLY_BOARD`: x 10.97, y 3.4, z 12.5, 2.6 wide, 1.9 tall): a wood frame box and a plane in front of it with the canvas texture (`paintTallyFace`: OWNED, FINISHED, THIS YEAR and their figures, dashes before the stats arrive). Returns `{ group, paint(figures, theme), paints(), dispose }`; `paint` returns true and redraws only when a number or the theme changed, and does nothing the second time. The wood and chalkboard keep their colours across themes (an object does), the afternoon face is a shade lifted. Two draw calls, 14 triangles, no pick target; the hit proxy `board` in `hitProxies.js` (`PROP_BOXES.board`) is. |
| `tracker.js` | `createTracker()` for the dispose bookkeeping (geometries, materials, textures, instanced meshes), `makeCanvas` (returns a null context where there is no 2D canvas, as in jsdom), seeded `noiseCanvas`. |

A theme flip rebuilds the shell and the rig (the window's sky and blinds
depend on the theme) and disposes the old ones; `RoomScene` also resets the
scene's environment intensity, background and tone-mapping exposure.

## Props (#742)

The room's decorative props, ported from the mockup's `room.js`. Each builder
merges its geometry per material into a few meshes with vertex colours (a
`createKit` in `buildProps.js`), so the whole set is about 30 draw calls and
17k triangles. Every mesh has a no-op `raycast`, so none is a pick target and
none takes focus; the CRT's screen, which is, lives in `../CrtScreen.jsx`.

| File | What |
|---|---|
| `buildProps.js` | `buildProps(theme)`: TV stand with four loose cases on its shelf, the CRT body (the screen is `CrtScreen`'s), side table, lamp (an emissive shade and a bulb), beanbag, two framed prints with original abstract art, the outlet's plugs and the cables, and one merged mesh of contact shadows. Returns `{ group, setTheme, dispose }`; `setTheme` retunes the shade, bulb and shadows with no rebuild. Also exports `createKit` (the merge-per-material helper the other builders use), `xf`/`xfs` (transforms), `crtScreenPose()` (where the glass sits) and `STAND`. |
| `buildN64.js` | `buildN64()`: console (rear hump, cartridge slot, power and reset sliders, expansion lid, four ports), the cartridge (11.6 x 7.5 x 1.8 cm: one arc across the top, a recessed label well in a front plate, grip ridges on the upper sides front and back, a narrower tongue with the connector edge; under 500 triangles, a test counts them), the three-prong controller and its cable into port one. `setLabel(image)` paints a cover on the label: a portrait cover is drawn whole over a blurred, darkened copy of itself. No logos. |
| `buildSwitchDock.js` | `buildSwitchDock()`: the Switch in its dock, with red and blue Joy-Con. |

`RoomProps.jsx` mounts all three, retunes them on a theme flip, and gives the
cartridge the cover of `cartridgeGame(items)`: the N64 game with the latest `last_played_on` / `playing_since`, else Body Harvest (`shelf3dCartridgeFallback` in `content/shelf3d.js`), else Banjo-Kazooie or the first N64 game with a cover. Leave out of this story: the Hoth scene
and the rug bricks (#743), and the plant.

## Units

1 unit = 1 decimetre (10 cm), as in the mockup. The floor is y = 0, the back wall
z = 0 (the window and the TV stand are on it), the right wall x = `RX` (11; the
bookcase stands against it, facing -x). The camera looks from the -x, +z side.

## Shadows

The mockup's `PCFSoftShadowMap` no longer exists in three 0.187 (it falls back to
`PCFShadowMap` with a console warning), so `RoomScene` asks for `PCFShadowMap`
(`shadows="percentage"`); `sun.shadow.radius` softens the stripe edges.

## Bricks: cost and rules

About 25k triangles for Hoth and 7k for the rug build (the mockup added about 35k). Three draw
calls: Hoth, the rug bricks, the booklet. If the budget ever needs cutting, cut the baseplate's
studs first (`'low'` studs on the plate in `snowBase`). Nothing here is pickable (`raycast` is a
no-op) and nothing animates. No LEGO or Star Wars logos, wordmarks or box art: keep it that way.
