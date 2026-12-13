---
status: planned
kind: fix
mode: auto
---

# Game Library Card fixes (#923, #924, #925)

## Problem

Three bugs in the downloaded game Library Card (`frontend/src/lib/libraryCard.js`,
`drawLibraryCard`), all filed from the 2026-12-13 review under the Shelf playful epic (#822):

- **#923** The tag line prints raw vocabulary keys (`open-world`, `rpg`, `sci-fi`) instead of the
  visitor-facing words from `frontend/src/content/tags.js` (`Open world`, `RPG`, `Sci-fi`) that
  the item page and the year card show.
- **#924** On a card with every section filled (cover, two-line title, meta, rating, tags, two-line
  take) the take's second line sits at baseline 1230 and the footer at 1254: the two touch.
- **#925** The footer URL interpolates `item.slug` with no fallback, so an item without one prints
  `joey-haas.dev/shelf/undefined`. Item URLs are `slug ?? id` (`itemKey`, `lib/spinePaths.js`).

## Scope

In: `drawLibraryCard`'s tag line, take block and footer; unit tests in `libraryCard.test.js`.
Out: the year card (already uses labels and its own layout), the coverless layout's spacing
beyond the shared take guard, any change to card size or type scale.

## Solution

1. **Labels.** `tagList` resolves each `{group, tag}` through
   `tagWords[item.type ?? 'game'][group].tags[tag]`, falling back to the key for a tag the
   vocabulary does not know. Stored order is kept (not vocabulary order), so the first four tags
   stay the same four.
2. **Take guard.** A floor `TAKE_FLOOR = CARD_HEIGHT - PAD - 24 - 56` (baseline 1198): the take
   draws only the lines whose baseline is at or above it, re-wrapped to that count so the last one
   ends with an ellipsis. On the maximal card the take becomes one line; with room it stays two;
   with no room it is left out.
3. **Footer.** `joey-haas.dev/shelf/${itemKey(item)}`.

## Decisions and tradeoffs

- My call: shorten the take rather than shrink the cover or the type. The cover and title are the
  card's point, and the take is already capped at two lines with an ellipsis, so a one-line take
  on a crowded card is the same kind of cut it already makes.
- My call: look labels up directly in `tagWords` rather than through `itemTagGroups`, which
  reorders tags into vocabulary order and drops unknown keys.
- `libraryCard.js` is loaded with `import()` only, so importing `content/tags.js` (and its JSON)
  adds no bytes to a page chunk; the prerender script does not import this module.
- 56 px of clearance between the take's baseline and the footer's leaves about 28 px between the
  take's descenders and the footer's caps at these sizes.

## Sources

- `frontend/src/lib/libraryCard.js` (`tagList`, `drawLibraryCard`)
- `frontend/src/content/tags.js` (`tagWords`), `frontend/src/lib/spinePaths.js` (`itemKey`)
- `frontend/CLAUDE.md`: item URLs are slugs, falling back to the id

## Open questions

None.

## Smoke check

No smoke check pins the card. Not user-visible on the site itself; no changelog entry (a fix to a
download, under the epic's own entry).

## Plan

### Task 1: labels, take guard and footer fallback

Files: `frontend/src/lib/libraryCard.js`, `frontend/src/lib/libraryCard.test.js`.

Acceptance criteria:
- A card for tags `[{group:'genre', tag:'rpg'}, {group:'setting', tag:'sci-fi'}]` (or whichever
  groups hold those keys in `tagVocabulary.json`) draws their `tagWords` labels, not the keys; an
  unknown key is drawn as itself.
- On a maximal-content cover card, every take line's baseline is at or above
  `CARD_HEIGHT - PAD - 80`, and the last drawn take line ends with `…`.
- A short-content card still draws a two-line take.
- An item with no `slug` and `id: 'abc'` draws `joey-haas.dev/shelf/abc`.
- Each new test is seen failing against the old code before the fix.
- `npm test -- libraryCard`, `npm run lint`, `npm run format:check` pass in `frontend/`.

## Ship notes

No migration. Frontend only; deploys with the static site.
