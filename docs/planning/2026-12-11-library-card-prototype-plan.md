---
type: plan
status: done
kind: prototype (findings recorded; code kept only if it is the real module)
mode: auto
---

# Shelf playful: prototype Library Card rendering (#862, epic #822)

Design: [`2026-12-10-shelf-playful-design.md`](2026-12-10-shelf-playful-design.md) D3.

## Problem

Library Cards (#863) are PNGs drawn in the browser with Canvas 2D. Three things were
unverified when D3 was written: whether IGDB covers leave the canvas untainted (`toBlob`
throws on a tainted canvas), how to make sure the serif is loaded before drawing, and what
the lazy chunk costs. #863 waits on the answers.

## Known before starting

`curl -sI -H "Origin: https://joey-haas.dev" https://images.igdb.com/igdb/image/upload/t_cover_big/<id>.jpg`
answers `access-control-allow-origin: *` (checked 2026-12-11). So an `<img crossOrigin="anonymous">`
should draw untainted. The prototype proves it in a real browser, including a cover served
from the snapshot's `cover_url` exactly as the item page uses it, and what happens with
`t_cover_big` vs the size the page uses.

## Scope

In: a real draw module `frontend/src/lib/libraryCard.js` (pure-ish: takes a canvas
context, the item, colours and fonts; no React), its unit tests with a stub context, a
Playwright probe script (in the scratchpad, not the repo) that builds the site, draws a
game card for a real snapshot game in light and dark, calls `toBlob`, and saves the PNGs;
findings appended to the design doc under "Prototype findings (#862)".

Out: any button or UI (that is #863), the year card (its layout is #863's; the prototype
proves the shared drawing parts), comics.

## Decisions to reach (the acceptance criteria)

1. **CORS:** does `toBlob` succeed with the cover drawn? Record the exact image loading
   code that works (`crossOrigin = 'anonymous'` set before `src`), and what a cache that
   already holds a non-CORS copy of the same URL does (the item page shows the same cover
   without `crossOrigin`: test that order; if it taints, the fix is a cache-busting query
   or loading the card's cover at a different size).
2. **Font:** `await document.fonts.load('500 <size>px <serif family>')` before drawing,
   with the family name read from the tokens (`--font-serif` or whatever the CSS uses);
   confirm in the PNG that the serif rendered (not the fallback) in both themes.
3. **Colours:** read with `getComputedStyle(document.documentElement)` at draw time so
   the card matches the current theme; list the tokens used.
4. **Chunk size:** the module imported with `import()` from a tiny test caller: report the
   chunk's gzip size from the build output, and confirm the entry-chunk guard is green.
5. **Coverless fallback:** decide and draw it (e.g. the title set large on the accent
   colour), used when there is no cover, the image fails, or `toBlob` throws.
6. **Card size:** pick one (e.g. 1080×1350, 4:5, good for phones and social) and say why.

## Tasks

1. `libraryCard.js` draw function + unit tests (layout maths, text wrapping/truncation of
   long titles, fallback path chosen when the image is missing).
2. The probe: drive the built site with Playwright, run the module in the page via a
   dynamic import from the console or a dev-only harness route NOT committed, save PNGs to
   the scratchpad, look at them.
3. Append findings to the design doc; update #863's notes in the doc if a decision changes
   its scope.
4. lint, vitest, build.

## Ship notes

No migration, no backend. The module ships unused until #863 wires it in; that is fine
(tree-shaken: nothing imports it). If the findings say Canvas cannot work, stop and report
instead of building the module.
