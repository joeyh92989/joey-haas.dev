# shelf3d

The 3D shelf's rendering foundation (epic #708, story #712). Everything here
is heavy (three.js, react-three-fiber) and must be imported only from the lazy
`pages/Shelf3D.jsx`; `scripts/check-entry-chunk.mjs` fails the build if three
reaches the entry chunk.

## Files

| File | What |
|---|---|
| `Scene.jsx` | The `<Canvas>` (`flat`, so no tone mapping): one key light plus ambient, no shadows, `--bg` behind it. Takes `layout`, `items` (all games, #718), `numbers`, `matched` (passed through `Bookcase` to `Cases`); fills its parent, which sets the canvas shape (`Shelf3D` measures it and passes `aspect` to `layoutShelf`). |
| `RoomScene.jsx` | The cozy-room canvas (`shelf3dRoom` flag, #747), swapped in for `Scene.jsx` by `pages/Shelf3D.jsx`: shadows, ACES tone mapping, a PMREM `RoomEnvironment`, dpr up to 2, the same lost-context line and `role="img"` wrapper. Takes `items`, `numbers`, `matched`, `quality` (`parseQuality` of the page's query) and `onPoster`, and mounts `RoomCases`, `RoomProps`, `RoomMotion` and the effect chain (`RoomFx` = `usePostFx`); `layout` and `preset` are unused. The tier from `useQuality` sets the canvas's dpr cap and the sun's shadow map size. A theme flip rebuilds the shell and lighting from `room/` and disposes the old. |
| `RoomBricks.jsx` | Takes `items`, plans the bookcase with `planBookcase` for its numbers, and adds the Hoth scene and the rug build (`room/buildHoth.js`, `room/buildRugBuild.js`, #743) to the scene and disposes them on unmount or a theme flip; renders nothing, asks for a frame after mounting. |
| `RoomCamera.jsx` | The room's fixed camera: the mockup's desktop `room` view and portrait `hero` view (chosen by the canvas aspect), about 1.8 degrees of eased pointer parallax on fine pointers (off under reduced motion). No orbit or zoom controls: the wheel and vertical swipes belong to the page (the stage is `touch-action: pan-y pinch-zoom`); the shelf view's sideways drag is `useCaseTouch`'s. With a `stage` (`useStage`) on a phone it also has the shelf view (#745): an eased move (0.85 s, one `invalidate()` frame at a time, a cut under reduced motion) to a close view of the bookcase's front at `stage.panRef`. It runs before the cases' frames (priority -1) and writes `stage.cameraRef.current.moving` (a move under way; never under reduced motion), which a pick waits for. Not used by `Scene`. |
| `useStage.js`, `room/stages.js` | The stage controller, and the phone's two stages (#745), where a coarse pointer or a stage under 768 px gets a room view (the portrait `hero`) and a shelf view (spines 12 to 20 px wide). `createStage()` (with `cameraRef`: whether a camera move is under way) is one stable controller per canvas (refs the camera and touch read each frame; `view` and `touch` are the only React state). It also holds the desktop zoom target (#757): `setTarget(id)`, which the page owns (the URL's `at=`) and `RoomScene` passes in; it is inert on a staged canvas, and `RoomCamera` starts an eased move (0.85 s, a cut under reduced motion, `halfW` interpolated geometrically) whenever its goal changes. `sectionsRef` holds `bookcaseSections(plan)`. `room/stages.js` is pure: `shelfView`, `clampPan`, `panAfterDrag`, `stepCamera` (the eased move, a cut when reduced), `tapAction` (the tap state machine), `nearestCase` and `stepId` (Previous/Next over the matched games, wrapping). |
| `RoomRail.jsx`, `HitProxies.jsx` | The desktop zoom (#757). `RoomRail` is a `nav` beside the stage (a coarse pointer or under 768 px has none): a Games group (All games, then one entry per bookcase section with its count) and a room group (Whole room, TV, N64, Tally board; the dock, snow scene and rug are gone; `extraRoomEntries` takes the Want list), 168 px wide, real buttons with `aria-current` on the camera's target. It repeats in text what the scene shows as pictures: "Now playing: ..." on TV, "In the console: ..." on N64 (`cartridgeGame`) and "109 owned, 58 of them finished, 9 this year" on Tally board (#759, `figuresLine(figures)`, no note until the stats arrive). "All games" zooms to the whole bookcase. `HitProxies` mounts the invisible hit boxes of `room/hitProxies.js` (the TV, the console, the tally board only) in the whole-room view only (no target, no case shown, not staged): hover sets the pointer cursor and shows the name above the pointer (a DOM label written from the event, no React render; there are no corner brackets), a click zooms there and does not deselect. The bookcase has no proxies: its cases take their own hover and click (`RoomCases`), so they slide under the pointer in the whole room too, and a click on one there goes to that case's section (`sectionForClick`, `onTarget`), not to the game; the easel's case selects directly. Zoomed into a section, cases hover, select and open the drawer as before. |
| `useCaseTouch.js` | Touch on the cases: native listeners on the canvas for touch and pen only. Tap 1 pulls a case (the hover state), tap 2 on it or the bar's Show selects it, a tap elsewhere puts it back, a tap on the bookcase in the room view steps up to the shelf. A tap that misses every case takes the nearest within 7% of the stage's width in screen space (`pickAtPoint`). A sideways drag in the shelf view pans, clamped to the bookcase; vertical swipes belong to the page (`touch-action: pan-y`; nothing here reads them or calls `preventDefault`). `createCaseHandlers` ignores a finger's hover and click. |
| `RoomStageUi.jsx`, `PickBar.jsx` | The "Browse the shelf" / "Back to the room" button and the pick bar (a labelled region: number and title, Previous, Next, Show), real `Button`s with 44 px targets, over the canvas on a staged stage. The bar shows only after a touch. A case stays pulled after the drawer closes, on purpose: the bar comes back, so Next steps on from it; a tap elsewhere or Escape puts it back. A search that dims the pulled case puts it back. Escape puts back a pulled case and closes the show view. While the sheet is open on a staged canvas `RoomStageUi` sets `stage.sheetRef` (`setSheet`), and `room/stages.js` `sheetView(view)` widens the frame by `SHEET_WIDEN` (1.18) so the case rests above the bottom sheet. |
| `RoomCases.jsx` | The room's bookcase and every game's case (#741). Builds `room/buildBookcase.js` at once and the instanced cases (`room/caseShells.js`) after the fonts load. Hover (R3F over/out by `instanceId`, through `SelectionContext`) slides the case straight out 4.5 cm (`HOVER_SLIDE` 0.45 units), spine square to the viewer and with no turn, on a `lib/spring.js` spring of about 0.2 s (snaps under reduced motion), and shows a name above the pointer (the game's title; in the whole room the section, "Nintendo 64 · 31"); while it moves it is its own `MovingCase` meshes, with the cover loaded by `useCoverTexture` and a cut where it would pass through its right-hand neighbour. Select is a 0.7 s flight: the case comes all the way out of its slot over the first 42% (`OUT_PART`, smoothstep), then turns its cover to the camera and flies to the show pose (`flightPhases`), while `FocusPull` reports its flight and distance for the post chain's focus pull (the room blurs and dims behind it; `usePostFx`); hover pulls nothing while a case is selected. A pick waits for the camera: while the camera is moving to the case's section (`stage.cameraRef`, `holdFly`), a case not yet out is held by `MovingCase`; `cameraGoal({ sheet })` widens the phone's frame while its bottom sheet is open. `MovingCase` holds `fly` at 0 (`caseGoals({ held })`), then comes out and flies; in the whole room the camera does not move, so the case flies from where it is. The show pose is `showFrame`: about 60% of the stage's height, centred in the part left of the sheet panel (`SHEET_PANEL_PX`, 332 px: `w-80` plus its inset) on a wide stage. `KeyLight` follows the flight with E10's key light (`buildKeyLight`, always in the scene at intensity 0). Unmatched games are dimmed, pushed back `RECESS_Z` and not pickable (a click on one deselects). The Playing game stands on the easel with its cover loaded at once. The canvas renders on demand (`frameloop="demand"`): springs, atlas draws, cover loads, search dimming and selection changes call `invalidate()`, and nothing does at rest (idle main-thread time over 4 s: about 1 ms). `createCaseHandlers` serves the instanced shells and a moving case's group (`userData.caseId`). |
| `room/` | Plain-three builders for the room (`buildShell`, `buildLighting`, and the props: `buildProps`, `buildN64`, `buildSwitchDock`); see `room/README.md`. |
| `RoomStrip.jsx` | The strip under the stage (#759, room mode only, every width, outside the canvas box so the canvas arriving never moves it): the cards page's links line (Tonight, Daily, Overview) and its catalogue freshness line, with the same copy, classes and `useSnapshotThenLive('next' / 'status')` reads, and the same stale rule (`isStale` in `lib/shelfFigures.js`). Overview goes to `/shelf/games#overview` (`shelf3dRail.overviewTo`; `Games.jsx` scrolls to the hash on arrival). Takes `{ items }` (the Daily link needs a pool). |
| `RoomProps.jsx` | Mounts the room's props (#742) in `RoomScene`: the builders from `room/` (built once, disposed with the component, StrictMode-safe; a theme flip only retunes the lamp glow and contact shadows), the N64 cartridge's label from the first N64 game with a cover, `CrtScreen`, and the tally board (#759: `room/buildTallyBoard.js`, built with the rest; `figures` from `shelfFigures` is painted on its face, and it repaints only when a number or the theme changes, `paint` skips an unchanged call). Takes `{ theme, items, numbers, matched, figures }`. |
| `CrtScreen.jsx` | The CRT's screen, the only pick target among the props: a curved plane with the CRT shader (barrel bulge, scanlines, phosphor mask, fringing, rolling bar, flicker) showing the Playing game's cover (`status` `active`) on an original "now playing" layout, or colour bars when nothing is played. Click selects that game (the drawer opens), pointer cursor on hover. Flicker stops under reduced motion (`tickCrt`); its frames come from the room's one ticker (`useRoomTicker`, via `RoomMotion`). A Playing game that a search hides keeps its picture but takes no click or cursor (`matched`), and while idle or hidden the screen has no pointer handlers, so a click on it still deselects. The CRT has no keyboard path on purpose: the list (`ShelfList`) already reaches every game, the Playing one included. Takes `{ items, numbers, covers }`. |
| `usePostFx.js` | `usePostFx({ tier, theme, focus, reduced, onFrame })` (#744): takes over R3F's render with `useFrame(..., 1)` and draws every frame through `room/buildPostFx.js`. Rebuilds the chain (disposing the old) when the tier changes, disposes on unmount, resizes with the canvas and its dpr, retunes on a theme flip. Never asks for a frame; the grain seed (`grainSeed`) changes only when a frame draws, and is 0 under reduced motion. Reports `{ now, chained, calls, triangles, targets, pixelRatio }` after each frame. |
| `useQuality.js` | The tiers (`TIERS`: high, medium, low, with the plan's pixel ratio, blur taps, MSAA, bloom size and shadow size), `parseQuality` (`?quality=`, `?hud=1`, `?poster=1`), `initialTier` (pinned, else low on a software renderer, medium on a phone, high), `createFrameMonitor` (the step-down rule) and `useQuality`. See "Quality tiers" below. |
| `RoomMotion.jsx` | The idle motion on one clock: dust motes, the lamp and window light breath, the TV light flicker (`room/motion.js`), and the one ticker (`useRoomTicker.js`, 12 Hz) that is the room's whole idle frame rate. With `still` (reduced motion or a software renderer) there is no ticker and the clock reads 0: a still frame. |
| `QualityHud.jsx` | The `?hud=1` overlay: fps (while frames are drawn), draw calls, triangles, render targets, tier and pixel ratio, in plain DOM with the site's tokens. Polls twice a second; no timer and no markup without the flag. |
| `RoomPoster.jsx` | The baked still of the room (`public/shelf3d/room-dark.webp`, `room-light.webp`, 1280 wide) with the page's list beside it, for no WebGL, a canvas below the lowest tier, or `?poster=1`. Imports no three. |
| `FitCamera.jsx` | Fits the camera to the frame (`frameOf(layout)`), eye slightly above its centre, and points the controls at it. Refits when the frame or the canvas's aspect bucket (0.1) changes, so a small resize keeps the visitor's orbit. |
| `Bookcase.jsx` | Frame (planks, ceiling, sides, backplate) from a `layoutShelf` layout, plus `<Cases>`. Exports `frameOf(layout)`. |
| `Cases.jsx` | Maps the layout's slots to `<Case>`, keyed by game id. Takes `matched` (`matchSet`: a Set of lit ids, or null for all) and hands each case the boolean `isMatched(matched, id)`, so a search re-renders only the cases that flip. |
| `Case.jsx` | One game's case: an `Outlined` box at its slot with a six-face fill from `caseFill.js` (plain toon colour by shape, the spine texture on +z, the +x face takes the cover once it loads, #717). Memoised. Props `{ slot, item, number, spine, tokens, reduced, hovered, selected, matched, covers }`. Unmatched (#718): the fill and spine mix 70% toward `--bg` (`caseFill`'s `fade`), the outline 60%, the spring goal sits `RECESS_Z` (0.25) back, and the group has no pointer handlers, so it can be neither hovered nor selected (hover clears if it stops matching under the pointer). Its group follows `caseTarget` (hover pulls z +0.35; selected z +1.85, enough for the turned back corner to clear its neighbours, and turns 35 degrees so the +x face faces the camera; hover pulls nothing while another case is selected) through a spring stepped in `useFrame` (`lib/spring.js`; snaps under reduced motion, sleeps at rest), and the outline takes the ink / accent / highlight token. Pointer events sit on the group: over/out hover, click or tap selects (a drag, `e.delta > 4`, does not). |
| `SelectionContext.jsx` | `SelectionProvider` with two contexts: a stable actions one (`useShelfSelectionActions()`) and a state one (`useShelfSelectionState()`), or both through `useShelfSelection()`; hovered and selected case ids, shared with the DOM drawer and list (#716) and search (#718). Escape on the window steps back (`escapeStep`): a shown case and its drawer, then the zoom target (`zoomed` and `onZoomOut` props), then a pulled case; not when already handled or typed in a text field. `Shelf3D` provides it; `Scene`'s `onPointerMissed` deselects. |
| `CameraControls.jsx` | drei `OrbitControls` (front hemisphere, `maxDistance` = fit distance x 1.2, pan clamped to the bookcase bounds, damping off under reduced motion) and the preset tween: the page's All / Playing / Favorites buttons pass `preset` `{ name, n }`; the camera and target ease to `layout.cameras[name]`, or jump under reduced motion. Touching the controls cancels a tween. |
| `Outlined.jsx` | A box: toon fill, inverted hull (silhouette outline, `OUTLINE_OFFSET` 0.028) and `EdgesGeometry` crease lines. Keep neighbours at least that far apart, except cases on one shelf: their gap (0.012) is under the hull, so neighbouring hulls overlap into one shared ink line by design, and #715's pull-out moves the whole case with its hull. The hull and crease lines are not raycast targets (`raycast` is a no-op): only the fill is hit. Takes `color` or a `fill` material (or six); ink, crease material and edge geometry are shared across boxes. Dark planks and sides use `--surface` (light keeps `--sunken`) so the ink shows against them. |
| `caseFill.js` | `useCaseFill(color, spine, cover, faceAspect, fade)`: three slots, [+x cover face, four plain faces, +z spine]; the cover and spine slots get their own toon material once their texture exists (the cover fitted by `coverFit`, letterboxed in the case colour); disposes its materials, never the textures. With `fade` `{ bg, amount }` (an unmatched case) the plain colour is `dimColor`ed (still shared per colour) and the spine and cover materials mix toward `bg` in the shader after their map, so cover and spine caches are untouched. |
| `coverLoader.js` | `loadCover(url)` (`TextureLoader`, `crossOrigin` anonymous, sRGB; rejects on failure) and `disposeCover`; the injected halves of `lib/coverCache.js` (`get`, `peek`, `clear`), which `Cases` creates once per scene and clears on unmount. |
| `useCoverTexture.js` | `useCoverTexture(item, { active, delayMs, cache })`: the cover texture while the case is selected (0 ms) or hovered (150 ms), else null; a failed or missing cover stays null, quietly. It returns a texture only while `cache.peek(id)` still holds it, so an evicted (disposed) one is never reused. |
| `useSpineTextures.js` | Draws each case's spine once per theme after `document.fonts.ready` (`lib/spineTexture.js`, `lib/spineText.js`) and caches it (`lib/spineCache.js`); disposes the old theme's textures on a theme change and all on unmount. `Cases` passes it `CanvasTexture` (sRGB, anisotropy 4) as `make`. |
| `toon.js` | `gradientMap(steps)` (cached, nearest-filtered; three steps are 64, 153, 255), `toonMaterial(color)`, `outlineMaterial(color)`, `edgeMaterial(color)`. |
| `ShelfList.jsx` | The accessible list (#716): a `role=listbox` of the visible games, focus stays on it and `aria-activedescendant` names the selected option (id `shelf3d-option-<id>`). Arrows/Home/End select (the 3D case follows), Enter calls `onOpen`, click selects. Options are named "No. 007, Title, Status". Props `{ items, numbers (Map), selectedId, onSelect, onOpen }`; `Shelf3D` passes the games the search and filters leave in (#718). |
| `RoomSheet.jsx`, `RoomPanel.jsx`, `room/sheetFacts.js` | The picked game's mini record sheet (#765), a labelled `region` (`aria-labelledby` the h2, id `shelf3d-drawer-title`), not a dialog: no focus trap, no cover. `RoomPanel` is the shared frame (a `RecordCard`: strip, 3 px accent edge, 1 px outline), props `{ labelledBy, number, strip, placement, className, children }`; `placement` `stage` is a 320 px panel on the stage's right from lg up and a fixed bottom sheet below (max 64dvh, scrolls inside, safe-area padding), `inline` is a plain block (the old two-column page). The Want list will use the same frame. `RoomSheet` fills it: the strip (No., `StatusMark` and word, the heart), the title, "Released Sep 30, 1998 · studio" ("Coming …" for a future date, via `releaseFact`), the rating large or "Not played yet" / "Not rated yet" with the take beside it, at most three facts (`sheetFacts`: My copy; Play style when set; one of Finished with "N times", Playing since, Last played), then Open the game page, Previous, Next (disabled at the ends) and Close. Escape (stopped there, so the window's Escape does not also zoom out) or Close calls `onClose` then `returnFocus`. Props `{ item, number, prevId, nextId, onSelect, onClose, returnFocus, focusOnMount, placement }`; `Shelf3D` wires them and turns `focusOnMount` off. Escape layers: the sheet, then the view, then nothing (`escapeStep`). |
| `ShelfErrorBoundary.jsx` | Shows `fallback` when the scene throws. A lost context (`webglcontextlost`) is not a render error; `Scene` handles it by showing a reload line. |

Related: `lib/webgl.js` (`hasWebGL()`: WebGL 2 only, releases its probe context; `isSoftwareGL()` / `isSoftwareRenderer(context)`: a CPU rasteriser), `lib/shelf3dTheme.js` (`readTokens`),
`lib/useThemeTokens.js`.

## Units and coordinates

1 world unit = 10 cm. The bookcase is centred on x = 0, y runs up from the
lowest plank, case backs sit at z = -1.9 and the backplate at z = -1.95, and
`FitCamera` places the camera in front of the frame, looking at its centre from slightly above. Cases rest 0.03 above their plank so outlines clear it; the backplate is 0.02 thick, 0.04 behind the case backs. A game case is about 0.15 x 1.70 x 1.35.

## The layout prop

`layout` is the output of `lib/shelf3dLayout.js`'s `layoutShelf(visibleGames)`:
`{ slots, planks, rows, bounds: { width, height }, cameras }`. `Bookcase` renders
`planks`, adds the ceiling, sides and backplate from `bounds`, and draws `slots`.
Planks, ceiling and sides use `--sunken`, the backplate `--surface`. Cases sit
0.03 above their plank and their backs 0.04 in front of the backplate, so outline
hulls (0.028) never poke through; `layoutShelf` bakes both insets into the slots.

## Theme tokens

`useThemeTokens()` calls `readTokens(document.documentElement)`, which reads
the site's CSS custom properties (`--bg`, `--surface`, `--sunken`, `--line`,
`--text`, `--accent`, `--highlight`, `--status-*`) with `getComputedStyle`, and
re-reads on a `data-theme` change on `<html>` (set by `RootLayout`). `outline`
is `--text` on light and `--sunken` on dark. `Scene` passes the tokens down as
props, so a theme flip recolours materials with no scene reload.

## Testing

jsdom has no WebGL and no 2D canvas context, so the canvas itself is checked in
a browser (`npm run dev`, then `/shelf/3d?flags=shelf3d`). Unit tests cover the
pure parts: `readTokens`, the hook, `hasWebGL` (mock `getContext`), the toon
helpers, `frameOf` and `layoutShelf`, the error boundary, and the page's no-WebGL
fallback (mock `../lib/webgl.js`).

## Effects, motion and quality tiers (#744)

Every room frame is drawn by `usePostFx`, in linear light, into one MSAA half-float
target with a depth texture: then depth of field (a spiral blur read from the depth
texture, tuned per tier), bloom (the lamp, the CRT and snow glow; off on low), a grade
pass (vignette, tint, grain) and `OutputPass`, which applies ACES tone mapping and the
sRGB transfer exactly once. Nothing before it tone maps. No new dependency: the passes are
`three/examples/jsm/postprocessing`. The scene pass and the depth-of-field pass are our own
(`room/buildPostFx.js`), not `RenderPass` and `BokehPass`: `BokehPass` re-renders the whole scene for its
depth, which would double the draw calls, and has no tap count to tier.

**Show view.** Selecting a case flies it to the middle; `RoomCases`' `FocusPull` writes the
flight (0 to 1) and the case's distance to a shared ref, and the depth-of-field pass moves its focus
there, blurs the room and dims what is behind the case (0.45 dark, 0.6 light). The dim runs on every tier, so
low keeps it with no blur. Under reduced motion the flight snaps, so the pull cuts straight to the end state.

**The canvas still renders on demand.** One ticker (`useRoomTicker`, 12 Hz) is the whole idle
frame rate: dust, the breath and the flicker are functions of the clock that the frames it asks for
sample. It stops while the tab is hidden, while the canvas is offscreen, under reduced motion and on a
software rasteriser (where one frame costs a third of a core-second), and starts no other interval. Do not add a
continuous loop; an always-on one timed out the axe e2e. The grain's seed changes only when a frame
draws, so an idle canvas never changes.

### Quality tiers

| Tier | Pixel ratio | Blur taps | MSAA | Bloom | Shadow map |
|---|---|---|---|---|---|
| high (desktop default) | up to 2 | 44 | 4x | full | 2048 |
| medium (phone: coarse pointer or under 768 px) | 1.5 | 16 | 2x | half | 1024 |
| low (a software renderer forced with `?quality=`) | 1 | none (dim only) | 2x | off | 1024 |

`?quality=high|medium|low` pins a tier, turns the step-down off and brings the live room back on a software renderer. (`?q=` is the shelf's search box and is not read.) `?hud=1` shows the overlay,
`?poster=1` forces the poster.

**Step-down.** `createFrameMonitor` counts only the gap after a frame that asked for another (an animation
is running), so an idle room, and the 83 ms of the ticker, are never read as a slow GPU. Those gaps add up
across hovers and flights; after 2 s of them under 45 fps the tier drops one, after a 1.5 s warm-up (shader
compiles) that restarts on each drop. Gaps over 0.5 s (a hidden tab, a stall) are ignored. On low, under 12 fps
sends the page to the poster (not 45: a still image for a room that still runs at 30 fps is no gain). A pinned
tier never steps. A display throttled to about 30 Hz (no frame gap under 28 ms) is not judged. Chained means a callback asked for another frame (`internal.frames > 1` in R3F 9: 1 is the frame's own request).
The unit test fakes the clock.

### The poster

A software renderer (`isSoftwareGL()`, probed once per page load) gets the poster and the list up front, with no canvas built: in CI's SwiftShader a frame costs 0.65 to 1 core-second, which timed the keyboard e2e out. `?quality=` overrides it for screenshots.

`public/shelf3d/room-dark.webp` and `room-light.webp` are 1280 x 720 screenshots of the real canvas at the
high tier, all games in place, under 250 KB each. Re-bake them when the room changes (a headless Playwright screenshot of
`#shelf3d-stage` with `?flags=shelf3dRoom&quality=high`, converted with `sharp` installed by
`npm i --no-save sharp`).

## Tally board, strip and empty state (#759)

- **Figures.** `lib/shelfFigures.js` `shelfFigures(stats)` is the one function for the cards page's three tiles (`Games.jsx`), the tally board and the rail's note: owned, finished (`by_status.finished`), finished this year, the share, and the year from `ownerYear()` (Denver), the same source the cards page labels its third tile with. `Shelf3D.jsx` gives it `useGamesShelf().stats` (the same snapshot-then-live read) and passes the result to `RoomScene` and `RoomRail`.
- **Board.** `room/buildTallyBoard.js`: a wooden frame box and a plane with the painted chalkboard face, on the right wall (x 10.97, y 3.4, z 12.5, 2.6 by 1.9). Two draw calls and 14 triangles (measured at +3 calls with its shadow, +14 triangles, on 109 games at 1280 high). Readable from the whole-room view (the mockup's size). Zoom view, hit box and the rail entry are in `room/targets.js` and `room/hitProxies.js`. On the board zoom the stage has an "Open the overview" link beside Back to the room (the N64 has no stage action; this is the first one).
- **Strip and empty state.** `RoomStrip` (above) sits under the stage. When search or filters match nothing, `Shelf3D.jsx` overlays the stage with `EmptyState` (`No games match these filters.` / `No games match "query".`, from `content/spine.js`) and a `Clear filters` button that calls the same `clearAll` as the result bar (resets and focuses the search). The list below keeps its own empty state.
