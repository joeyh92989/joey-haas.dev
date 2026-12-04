# shelf3d

The 3D shelf's rendering foundation (epic #708, story #712). Everything here
is heavy (three.js, react-three-fiber) and must be imported only from the lazy
`pages/Shelf3D.jsx`; `scripts/check-entry-chunk.mjs` fails the build if three
reaches the entry chunk.

## Files

| File | What |
|---|---|
| `Scene.jsx` | The `<Canvas>` (`flat`, so no tone mapping): one key light plus ambient, no shadows, `--bg` behind it. Takes `layout`, `items`, `numbers`; fills its parent, which sets the canvas shape (`Shelf3D` measures it and passes `aspect` to `layoutShelf`). |
| `FitCamera.jsx` | Fits the camera to the frame (`frameOf(layout)`), eye slightly above its centre, refitting when the frame or canvas changes. |
| `Bookcase.jsx` | Frame (planks, ceiling, sides, backplate) from a `layoutShelf` layout, plus `<Cases>`. Exports `frameOf(layout)`. |
| `Cases.jsx` | Maps the layout's slots to `<Case>`, keyed by game id. |
| `Case.jsx` | One game's case: an `Outlined` box at its slot with a six-face fill from `caseFill.js` (plain toon colour by shape, the spine texture on +z, +x left for #717's cover). Memoised. Props `{ slot, item, number, spine, tokens }`. |
| `Outlined.jsx` | A box: toon fill, inverted hull (silhouette outline, `OUTLINE_OFFSET` 0.028) and `EdgesGeometry` crease lines. Keep neighbours at least that far apart, except cases on one shelf: their gap (0.012) is under the hull, so neighbouring hulls overlap into one shared ink line by design, and #715's pull-out moves the whole case with its hull. The hull and crease lines are not raycast targets (`raycast` is a no-op): only the fill is hit. Takes `color` or a `fill` material (or six); ink, crease material and edge geometry are shared across boxes. Dark planks and sides use `--surface` (light keeps `--sunken`) so the ink shows against them. |
| `caseFill.js` | `useCaseFill(color, spine)`: six toon materials (plain, with the spine texture on the +z face, material index 4, once it exists); disposes its materials, never the texture. |
| `useSpineTextures.js` | Draws each case's spine once per theme after `document.fonts.ready` (`lib/spineTexture.js`, `lib/spineText.js`) and caches it (`lib/spineCache.js`); disposes the old theme's textures on a theme change and all on unmount. `Cases` passes it `CanvasTexture` (sRGB, anisotropy 4) as `make`. |
| `toon.js` | `gradientMap(steps)` (cached, nearest-filtered; three steps are 64, 153, 255), `toonMaterial(color)`, `outlineMaterial(color)`, `edgeMaterial(color)`. |
| `ShelfErrorBoundary.jsx` | Shows `fallback` when the scene throws. A lost context (`webglcontextlost`) only blanks the canvas; #715 will handle it. |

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
