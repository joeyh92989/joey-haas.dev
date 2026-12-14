---
type: plan
status: done
kind: UI / UX (public pages)
mode: auto
---

# Shelf playful: Library Card downloads (#863, epic #822)

Design: [`2026-12-10-shelf-playful-design.md`](2026-12-10-shelf-playful-design.md) D3 and
"Prototype findings (#862)". Draw module: `frontend/src/lib/libraryCard.js` (on main).

## Problem

Visitors cannot take a piece of the shelf with them. #862 proved a 1080x1350 PNG can be
drawn in the browser with real covers; nothing offers it yet.

## Mockups

`docs/planning/mockups/2026-12-11-library-cards/` (out of git). Three year-card directions
(A top three, B ledger, C wall) and two placements (A in the head, B after the content).

**Chosen (my call, auto): year card A + placement A.** A is the game card's sibling: the
same frame, kicker and cover/fallback rules, fed by the #859 Highlights data as it stands
(`yearHighlights.js`), at most three cover loads. Placement A keeps the button in sight
without scrolling at 375 and 1280, in a slot the item page already has (`RecordHeader`'s
children, beside the owner's Edit). B (ledger) was the most informative but least like the
game card; C (wall) needs up to twelve cross-origin loads and loses ratings.

## Scope

In: "Save card" on game item pages and on the year page; the year card drawing (direction
A) in `libraryCard.js`; the button component with its states; tests; e2e; changelog.

Out: comic, book or film cards (covers are not CORS-checked for Comic Vine); share
sheets; server rendering; stat tiles or month bars on the year card.

## Decisions

- **Year card A, as mocked:**
  - **Header:** "<year> in review" in the serif at 500, then a mono line with the finished count and the average rating.
  - **Top finishes:** up to three covers with their title and "7.3 / 10" style rating, from `highlights.topFinishes`. One or two finishes get larger covers.
  - **Tags:** a tag line from `highlights.favouriteTags`.
  - **Footer:** `joey-haas.dev/shelf/year/<year>`.
  - **No cover:** a cover that is missing or fails becomes the per-tile accent-panel fallback.
  - **Hours:** none on this card (the "(n of m)" honesty label has no room).
- **Button (from the mockup):**
  - **Variant:** the site's `quiet` button variant at size `sm`.
  - **Labels:** "Save card", then "Drawing…", "Saved" (back to idle after 2.5 s), or "Failed. Retry" (stays until pressed).
  - **No layout shift:** the labels are stacked in one grid cell, so the width never changes.
  - **While drawing:** `aria-disabled`, so focus stays on the button. The outcome is announced in a polite live region.
  - **Copy:** in the page's content module, not inline.
- **Laziness:** `libraryCard.js` is reached only through `import()` on click, so it stays out of the entry chunk and the item/year chunks. Any class module added must be sorted in `check-entry-chunk.test.mjs`'s `PUBLIC_CLASS_MODULES`. `PUBLIC_CHUNKS` needs the new lazy chunk only if the guard asks.
- **Download:** `canvas.toBlob`, then an object URL, then a temporary `<a download>` click, then revoke. File names are `<slug>-library-card.png` and `<year>-in-review-library-card.png`.
- **Where it shows:**
  - Item pages for games only (`item.type === 'game'`), and only once the item is loaded (snapshot or live).
  - The year page only when the year has at least one finish.
- **Theme:** colours are read at click time, so the card follows the current theme (#862 finding 3).
- **Fonts:** `loadCardFonts` runs before drawing (#862 finding 2).

## Tasks

1. `drawYearCard` + `renderYearCard` in `libraryCard.js` with unit tests: 0, 1, 2 and 3+ finishes, missing covers, long titles, tags present and absent, the footer.
2. `SaveCardButton` component with its states, the live region and the lazy import. Its tests use a stubbed renderer: each state, a failure then retry, no width change (class-level check), focus kept.
3. Wire it into the item page header (games only) and the year page title row. If `PageHeader` cannot take an action, add the smallest prop for it. Test both pages: the button is present for a game and absent for a comic; on the year page it is absent for an empty year.
4. An e2e spec (`e2e/library-card.spec.js`, rest shard): click Save card on a fixture game, wait for the download event, assert the file name and a PNG signature. Fixture covers are local, so CORS is not exercised in CI; say so in the PR.
5. Changelog bullet under `## 2026-12-11`, linking an example year page.
6. `npm run lint`, vitest, `VITE_DAILY_SALT=local npm run build`, and the entry-chunk guard. The item and year visual baselines will change: regenerate them with the workflow and look at the PNGs.

## Ship notes

No migration, no backend. The smoke checks are unchanged.
