# shelf3d

The 3D shelf's rendering foundation (epic #708, story #712). Everything here
is heavy (three.js, react-three-fiber) and must be imported only from the lazy
`pages/Shelf3D.jsx`; `scripts/check-entry-chunk.mjs` fails the build if three
reaches the entry chunk.

## Files

| File | What |
|---|---|
| `Scene.jsx` | The `<Canvas>`: fixed camera, one key light plus ambient, no shadows, `--bg` behind it. Takes an optional `layout`. |
| `Bookcase.jsx` | Frame (planks, sides, backplate) and the cases. Exports `placeholderLayout()`, twelve cases on two rows, until #713 supplies real slots. |
| `Outlined.jsx` | A box in the toon material plus its inverted hull (an ink outline). Disposes materials when a colour changes. |
| `toon.js` | `gradientMap(steps)` (cached, nearest-filtered), `toonMaterial(color)`, `outlineMaterial(color)`. |
| `ShelfErrorBoundary.jsx` | Shows `fallback` when the scene throws (a refused or lost WebGL context). |

Related: `lib/webgl.js` (`hasWebGL()`), `lib/shelf3dTheme.js` (`readTokens`),
`lib/useThemeTokens.js`.

## Units and coordinates

1 world unit = 10 cm. The bookcase is centred on x = 0, y runs up from the
lowest plank, case backs sit at z = -1.9 and the backplate at z = -1.95, and
the camera looks down -z from z = +9. A game case is about 0.15 x 1.70 x 1.35.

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
and draws `cases`. #713 replaces `cases` with its real slots.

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
