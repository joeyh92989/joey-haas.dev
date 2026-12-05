# shelf3d

The 3D shelf's rendering foundation (epic #708, story #712). Everything here
is heavy (three.js, react-three-fiber) and must be imported only from the lazy
`pages/Shelf3D.jsx`; `scripts/check-entry-chunk.mjs` fails the build if three
reaches the entry chunk.

## Files

| File | What |
|---|---|
| `Scene.jsx` | The `<Canvas>` (`flat`, so no tone mapping): one key light plus ambient, no shadows, `--bg` behind it. Takes `layout`, `items` (all games, #718), `numbers`, `matched` (passed through `Bookcase` to `Cases`); fills its parent, which sets the canvas shape (`Shelf3D` measures it and passes `aspect` to `layoutShelf`). |
| `RoomScene.jsx` | The cozy-room canvas (`shelf3dRoom` flag, #747), swapped in for `Scene.jsx` by `pages/Shelf3D.jsx`: shadows, ACES tone mapping, a PMREM `RoomEnvironment`, dpr up to 2, the same lost-context line and `role="img"` wrapper. Takes `items`, `numbers` and `matched` and mounts `RoomCases` and `RoomProps`; `layout` and `preset` are unused. A theme flip rebuilds the shell and lighting from `room/` and disposes the old. |
| `RoomBricks.jsx` | Takes `items`, plans the bookcase with `planBookcase` for its numbers, and adds the Hoth scene and the rug build (`room/buildHoth.js`, `room/buildRugBuild.js`, #743) to the scene and disposes them on unmount or a theme flip; renders nothing, asks for a frame after mounting. |
| `RoomCamera.jsx` | The room's fixed camera: the mockup's desktop `room` view and portrait `hero` view (chosen by the canvas aspect), about 1.8 degrees of eased pointer parallax on fine pointers (off under reduced motion). No controls: nothing captures touch or wheel. Not used by `Scene`. |
| `RoomCases.jsx` | The room's bookcase and every game's case (#741). Builds `room/buildBookcase.js` at once and the instanced cases (`room/caseShells.js`) after the fonts load. Hover (R3F over/out by `instanceId`, through `SelectionContext`) slides the case out 50% of its depth (N64 40%) and turns it 30 degrees (26) on a `lib/spring.js` spring (snaps under reduced motion); while it moves it is its own `MovingCase` meshes, with the cover loaded by `useCoverTexture` and a cut where it would pass through its right-hand neighbour. Select flies it to the middle of the frame, cover to camera, behind a plain dim `Veil` (the focus pull is story 5); hover pulls nothing while a case is selected. Unmatched games are dimmed, pushed back `RECESS_Z` and not pickable (a click on one deselects). The Playing game stands on the easel with its cover loaded at once. The canvas renders on demand (`frameloop="demand"`): springs, atlas draws, cover loads, search dimming and selection changes call `invalidate()`, and nothing does at rest (idle main-thread time over 4 s: about 1 ms). `createCaseHandlers` serves the instanced shells and a moving case's group (`userData.caseId`). `?hud=1` logs draw calls in dev. |
| `room/` | Plain-three builders for the room (`buildShell`, `buildLighting`, and the props: `buildProps`, `buildN64`, `buildSwitchDock`); see `room/README.md`. |
| `RoomProps.jsx` | Mounts the room's props (#742) in `RoomScene`: the builders from `room/` (built once, disposed with the component, StrictMode-safe; a theme flip only retunes the lamp glow and contact shadows), the N64 cartridge's label from the first N64 game with a cover, and `CrtScreen`. Takes `{ theme, items, numbers }`. |
| `CrtScreen.jsx` | The CRT's screen, the only pick target among the props: a curved plane with the CRT shader (barrel bulge, scanlines, phosphor mask, fringing, rolling bar, flicker) showing the Playing game's cover (`status` `active`) on an original "now playing" layout, or colour bars when nothing is played. Click selects that game (the drawer opens), pointer cursor on hover. Flicker stops under reduced motion (`tickCrt`). A Playing game that a search hides keeps its picture but takes no click or cursor (`matched`), and while idle or hidden the screen has no pointer handlers, so a click on it still deselects. The CRT has no keyboard path on purpose: the list (`ShelfList`) already reaches every game, the Playing one included. Takes `{ items, numbers, covers }`. |
| `FitCamera.jsx` | Fits the camera to the frame (`frameOf(layout)`), eye slightly above its centre, and points the controls at it. Refits when the frame or the canvas's aspect bucket (0.1) changes, so a small resize keeps the visitor's orbit. |
| `Bookcase.jsx` | Frame (planks, ceiling, sides, backplate) from a `layoutShelf` layout, plus `<Cases>`. Exports `frameOf(layout)`. |
| `Cases.jsx` | Maps the layout's slots to `<Case>`, keyed by game id. Takes `matched` (`matchSet`: a Set of lit ids, or null for all) and hands each case the boolean `isMatched(matched, id)`, so a search re-renders only the cases that flip. |
| `Case.jsx` | One game's case: an `Outlined` box at its slot with a six-face fill from `caseFill.js` (plain toon colour by shape, the spine texture on +z, the +x face takes the cover once it loads, #717). Memoised. Props `{ slot, item, number, spine, tokens, reduced, hovered, selected, matched, covers }`. Unmatched (#718): the fill and spine mix 70% toward `--bg` (`caseFill`'s `fade`), the outline 60%, the spring goal sits `RECESS_Z` (0.25) back, and the group has no pointer handlers, so it can be neither hovered nor selected (hover clears if it stops matching under the pointer). Its group follows `caseTarget` (hover pulls z +0.35; selected z +1.85, enough for the turned back corner to clear its neighbours, and turns 35 degrees so the +x face faces the camera; hover pulls nothing while another case is selected) through a spring stepped in `useFrame` (`lib/spring.js`; snaps under reduced motion, sleeps at rest), and the outline takes the ink / accent / highlight token. Pointer events sit on the group: over/out hover, click or tap selects (a drag, `e.delta > 4`, does not). |
| `SelectionContext.jsx` | `SelectionProvider` with two contexts: a stable actions one (`useShelfSelectionActions()`) and a state one (`useShelfSelectionState()`), or both through `useShelfSelection()`; hovered and selected case ids, shared with the DOM drawer and list (#716) and search (#718). Escape on the window deselects, unless already handled or typed in a text field. `Shelf3D` provides it; `Scene`'s `onPointerMissed` deselects. |
| `CameraControls.jsx` | drei `OrbitControls` (front hemisphere, `maxDistance` = fit distance x 1.2, pan clamped to the bookcase bounds, damping off under reduced motion) and the preset tween: the page's All / Playing / Favorites buttons pass `preset` `{ name, n }`; the camera and target ease to `layout.cameras[name]`, or jump under reduced motion. Touching the controls cancels a tween. |
| `Outlined.jsx` | A box: toon fill, inverted hull (silhouette outline, `OUTLINE_OFFSET` 0.028) and `EdgesGeometry` crease lines. Keep neighbours at least that far apart, except cases on one shelf: their gap (0.012) is under the hull, so neighbouring hulls overlap into one shared ink line by design, and #715's pull-out moves the whole case with its hull. The hull and crease lines are not raycast targets (`raycast` is a no-op): only the fill is hit. Takes `color` or a `fill` material (or six); ink, crease material and edge geometry are shared across boxes. Dark planks and sides use `--surface` (light keeps `--sunken`) so the ink shows against them. |
| `caseFill.js` | `useCaseFill(color, spine, cover, faceAspect, fade)`: three slots, [+x cover face, four plain faces, +z spine]; the cover and spine slots get their own toon material once their texture exists (the cover fitted by `coverFit`, letterboxed in the case colour); disposes its materials, never the textures. With `fade` `{ bg, amount }` (an unmatched case) the plain colour is `dimColor`ed (still shared per colour) and the spine and cover materials mix toward `bg` in the shader after their map, so cover and spine caches are untouched. |
| `coverLoader.js` | `loadCover(url)` (`TextureLoader`, `crossOrigin` anonymous, sRGB; rejects on failure) and `disposeCover`; the injected halves of `lib/coverCache.js` (`get`, `peek`, `clear`), which `Cases` creates once per scene and clears on unmount. |
| `useCoverTexture.js` | `useCoverTexture(item, { active, delayMs, cache })`: the cover texture while the case is selected (0 ms) or hovered (150 ms), else null; a failed or missing cover stays null, quietly. It returns a texture only while `cache.peek(id)` still holds it, so an evicted (disposed) one is never reused. |
| `useSpineTextures.js` | Draws each case's spine once per theme after `document.fonts.ready` (`lib/spineTexture.js`, `lib/spineText.js`) and caches it (`lib/spineCache.js`); disposes the old theme's textures on a theme change and all on unmount. `Cases` passes it `CanvasTexture` (sRGB, anisotropy 4) as `make`. |
| `toon.js` | `gradientMap(steps)` (cached, nearest-filtered; three steps are 64, 153, 255), `toonMaterial(color)`, `outlineMaterial(color)`, `edgeMaterial(color)`. |
| `ShelfList.jsx` | The accessible list (#716): a `role=listbox` of the visible games, focus stays on it and `aria-activedescendant` names the selected option (id `shelf3d-option-<id>`). Arrows/Home/End select (the 3D case follows), Enter calls `onOpen`, click selects. Options are named "No. 007, Title, Status". Props `{ items, numbers (Map), selectedId, onSelect, onOpen }`; `Shelf3D` passes the games the search and filters leave in (#718). |
| `InspectDrawer.jsx` | The selected game's card (#716), a labelled `region`, not a dialog: cover, title, number, status, rating, year and creator, "Open the game page", Previous/Next (disabled at the ends), Close. Escape or Close calls `onClose` then `returnFocus`. Props `{ item, number, prevId, nextId, onSelect, onClose, returnFocus, focusOnMount }`; `Shelf3D` wires both to the selection and turns `focusOnMount` off. |
| `ShelfErrorBoundary.jsx` | Shows `fallback` when the scene throws. A lost context (`webglcontextlost`) is not a render error; `Scene` handles it by showing a reload line. |

Related: `lib/webgl.js` (`hasWebGL()`: WebGL 2 only, releases its probe context), `lib/shelf3dTheme.js` (`readTokens`),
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
