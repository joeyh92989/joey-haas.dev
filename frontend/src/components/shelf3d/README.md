# shelf3d

The 3D shelf's rendering foundation (epic #708, story #712). Everything here
is heavy (three.js, react-three-fiber) and must be imported only from the lazy
`pages/Shelf3D.jsx`; `scripts/check-entry-chunk.mjs` fails the build if three
reaches the entry chunk.

## Files

| File | What |
|---|---|
| `Scene.jsx` | The `<Canvas>` (`flat`, so no tone mapping): one key light plus ambient, no shadows, `--bg` behind it. Takes an optional `layout`. |
| `FitCamera.jsx` | Fits the camera to the frame (`frameOf(layout)`), eye slightly above its centre, refitting when the frame or canvas changes. |
| `Bookcase.jsx` | Frame (planks, sides, backplate) and the cases. Exports `placeholderLayout()`, twelve cases on two rows, until #713 supplies real slots. |
| `Outlined.jsx` | A box: toon fill, inverted hull (silhouette outline, `OUTLINE_OFFSET` 0.028) and `EdgesGeometry` crease lines. Keep neighbours at least that far apart. Disposes materials and geometry on change. |
| `toon.js` | `gradientMap(steps)` (cached, nearest-filtered; three steps are 64, 153, 255), `toonMaterial(color)`, `outlineMaterial(color)`, `edgeMaterial(color)`. |
| `ShelfErrorBoundary.jsx` | Shows `fallback` when the scene throws. A lost context (`webglcontextlost`) only blanks the canvas; #715 will handle it. |

Related: `lib/webgl.js` (`hasWebGL()`: WebGL 2 only, releases its probe context), `lib/shelf3dTheme.js` (`readTokens`),
`lib/useThemeTokens.js`.

## Units and coordinates

1 world unit = 10 cm. The bookcase is centred on x = 0, y runs up from the
lowest plank, case backs sit at z = -1.9 and the backplate at z = -1.95, and
`FitCamera` places the camera in front of the frame, looking at its centre from slightly above. Placeholder cases rest 0.03 above their plank so outlines clear it; the backplate is 0.02 thick, 0.04 behind the case backs. A game case is about 0.15 x 1.70 x 1.35.

## The layout prop

`layout` has the shape of #713's `layoutShelf` output:

```js
{
  rows,                               // per-row slots
  bounds: { width, height },          // world units
  planks: [{ row, position: [x, y, z], size: [x, y, z] }],
  cases,                              // placeholder only: [{ position, size }]
}
```

`Bookcase` renders `planks`, derives the sides and backplate from `bounds`,
and draws `cases`. Planks and sides use `--sunken`, the backplate `--surface`. #713 replaces `cases` with its real slots.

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
helpers, `placeholderLayout`, the error boundary, and the page's no-WebGL
fallback (mock `../lib/webgl.js`).
