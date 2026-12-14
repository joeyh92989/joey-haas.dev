---
type: plan
status: done
kind: UI / UX (public page, static data only)
mode: auto
---

# Taste Match page (#861, epic #822)

## Problem

Visitors have no way to compare their taste with the shelf. Story #860 shipped the scoring
(`frontend/src/lib/tasteMatch.js`); this story is the page at `/shelf/taste`.

## Scope

In: the page, its picker, the result, picks in the URL, the new-route checklist, unit, e2e and
a11y tests, the smoke title check, and a changelog entry. Out: any API call or backend field
(the page reads the build snapshot), Library Cards (#822 story 4/5), changes to the scoring.

## Solution

**Direction C, "tag grid"** (mockups in `docs/planning/mockups/2026-12-11-taste-match/`,
`c-tag-grid.html`, kept out of git). A two-column layout on desktop, one column on a phone:

- **Your picks:** the chosen games (cover, title, tags, Remove), a "N picked. You can add M
  more." line, an "Add a game from my shelf" search field (title or tag) with Add buttons,
  and "Browse all N games" that lists every owned game with Add.
- **What they share:** the band line ("Close picks: 64% overlap"), one sentence under it, a
  meter, and the grid: picks across the top as vertical spines (truncated visually, full
  title in the accessible name), one row per tag the picks carry, grouped by Play style,
  Setting and Tone with each group's weight ("counts 1.0"), a square per pick that has the
  tag, "All N" / "k of N" at the end, and rows every pick shares highlighted. A one-line key
  under the grid. The grid draws from the first pick, so 1 or 2 picks show what is being
  compared before there is a score.
- **Three more from my shelf:** `matches()`'s three games, each a link to its item page with
  cover, year, platform, rating and the shared tags as the "why".
- Copy link to these picks, Clear picks, and a "How the score works" disclosure.

```mermaid
flowchart LR
  URL["?picks=slug,slug"] --> Parse[parsePicks: known owned slugs, first 5]
  Snap["/snapshot/items.json"] --> Owned[owned games]
  Owned --> Parse
  Parse --> Grid[tag grid]
  Parse -->|3+ picks| Score[overlapScore + band]
  Parse -->|3+ picks| Matches[matches: top 3]
  Picker[add / remove] -->|replace history| URL
```

## Decisions (my call, auto mode)

1. **Direction C** over A (tool card) and B (cover wall). Real scores run low (median 10%
   over random picks, 87% under 20%), so a page that leads with one big number usually
   shows a small one. C leads with band words and shows the reason, which covers the
   "kind low score" and "don't overclaim" constraints. B's cover wall can replace C's
   picker later without touching the result.
2. **Score bands:** 45 and up "Close picks", 20 to 44 "Some common ground", under 20
   "Eclectic picks" (sentence: "Your picks share few tags, so they cover a lot of the
   shelf."). From the measured distribution; the method note says random picks usually land
   under 25%.
3. **No score under 3 picks**, though the library returns one for 2 (the issue says 3-5).
4. **A Taste Match tab** in the shelf tab row, after Year in review.
5. **Shared links:** unknown slugs are dropped, more than five keeps the first five, and a
   notice says "Showing the picks from this link." with "Start with my own picks". Picks
   update the URL with `replace` (no history entry per click).
6. **An untagged game** stays pickable, shows "No tags", and adds nothing.
7. **Copy link** uses the Clipboard API with a visible fallback (the URL selected in a
   field) and never a browser dialog.

## Sources

- Design D2: `docs/planning/2026-12-10-shelf-playful-design.md`.
- New-route checklist: `docs/learnings.md` 2026-12-07 and the design doc's "What exists".
- Smoke: `scripts/smoke.sh` lines ~110-118 (prerendered title checks); PRIVATE_KEYS lesson
  in `docs/learnings.md` 2026-12-07 (no field or key named `recommendation*` or `note`).

## Smoke check

`scripts/smoke.sh` gains: `GET /shelf/taste has its own prerendered title` equal to
`<title>Taste Match · My Shelf</title>`. It only passes once the static site has deployed
the page, which the Deploy API workflow's one smoke retry covers.

## Tasks

1. **Pure logic** (`lib/tasteMatchPage.js` + test): `parsePicks(search, owned)` (known owned
   slugs, de-duplicated, first 5, reports dropped), `picksSearch(slugs)`, `band(score)`,
   `gridRows(picks)` (group order Play style, Setting, Tone; rows sorted by how many picks
   share them, then vocabulary order; `all` flag), and owned-games selection (`type ===
   'game' && !wanted`, as `tasteMatch.js`). Tag words from `content/tags.js`; page words in
   a content module.
2. **Page** `pages/TasteMatch.jsx` (lazy, public), class constants in a public module (never
   an admin one: `check-entry-chunk` fails otherwise). Reads the snapshot the way the other
   `/shelf*` pages do. Accessible: real buttons, the grid as a table with headers (spine
   titles as column headers with full names), live region for the score, visible focus,
   both themes from tokens. Component tests for the states: empty, 1-2 picks, result, low
   score, shared link with dropped slugs, untagged game.
3. **New-route checklist:** route in `App.jsx`; `STATIC_PAGES` (`content/pages.js`) with
   title "Taste Match · My Shelf" and a description; `render.yaml` rewrite before `/*`;
   `backend/analytics.py` `_EXACT_PATHS` "/shelf/taste" (+ its test); `item_slugs.RESERVED`
   gains "taste" (+ test); `PUBLIC_CHUNKS` gains `TasteMatch`; the shelf tab row; search
   (if pages are indexed there); sitemap if one is generated.
4. **e2e + a11y:** a spec that picks three games, sees a score and three matches, reloads
   from the URL, and an axe run on the page in both themes (follow the existing a11y spec).
5. **Smoke** title check (above) and a **changelog** bullet linking `/shelf/taste`.

## Ship notes

No migration. Backend change: `analytics.py` path and `item_slugs.RESERVED` only (both
pure, with tests). `render.yaml` gains a rewrite (pushing it updates the static site's
routes). New visual baselines may be needed if a visual spec covers the shelf tab row or
Home's changelog; run `update-visual-baselines.yml` on the branch and push an empty commit
after the bot (learnings 2026-12-07).
