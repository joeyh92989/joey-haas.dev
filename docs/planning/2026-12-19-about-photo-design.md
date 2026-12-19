---
type: design
status: active
issue: 1263
epic: 366
kind: fix
mode: auto
---

# Replace the About photo (#1263)

## Problem

About shows a 228 px placeholder (`frontend/src/assets/joey.jpg`, 8.6 KB). Joey supplied his own headshot
(`~/Downloads/headshot.jpeg`, 1817x2272, about 810 KB) and asked for it on the site.

## Design

- **Asset.** Square crop of the 1817 px width, starting 100 px from the top, so the head and shoulders are
  centred. Resize to 288x288 (3x the 96 px it draws at, sharp on phones), JPEG, quality tuned to stay under
  about 30 KB, comparable to the current 8.6 KB for a real photograph and still well under any page budget.
  Replace `frontend/src/assets/joey.jpg` in place (same import, so About.jsx and the prerender's h-card keep
  working). The full-size original is never committed.
- **Privacy (public repo).** The committed file is rebuilt from pixel data only, so EXIF, GPS and any other
  metadata are dropped; verified after writing. The source file is not copied into the repo.
- **No layout shift.** `<img>` keeps `width="96" height="96"` (square, so the box is exact).
- **Alt text.** The photo is now meaningful content, not decoration: About's `alt` becomes
  "Joey Haas, smiling, in glasses and a dark shirt, outdoors" (accurate to the image). The h-card copy
  injected by the prerender (`withHCard`) keeps `alt=""` since it is a hidden microformat `u-photo` and the
  visible one carries the description; the plan checks it still points at the new hashed asset.
- **Social card.** Left alone: `DEFAULT_IMAGE` is the site's own link-preview card (a designed 1200x630
  image), not the headshot, and no page's `og:image` uses `joey.jpg`. Swapping it would turn every link preview
  into a face crop.
- **Visuals.** Headless screenshot of /about at phone and desktop widths, recorded in the PR. About's visual
  baseline (phone and desktop, dark and light) changes: regenerate on the CI runner
  (`update-visual-baselines.yml --ref <branch>`, then an empty commit) and open the images before trusting them.
- **Changelog.** None: no feature, an asset swap.

## Tests

`About.test.jsx` (alt text non-empty, width and height 96), a unit check that the committed image is square,
under 40 KB and has no EXIF, prerender h-card test unchanged. Lint, typecheck, knip, targeted vitest.

Gemini plan gate: OWED (quota)
