---
status: planned
kind: UI/UX + feature (two additive migrations)
mode: auto (cards waves A–C, approved 2026-12-06; was engaged through planning)
---

# Games shelf, cards view: settle the meaning, close the core gaps

Epic #766 (stories #767 wave A, #768 wave B, #769 wave C). Comes before more 3D work (epic #708, story #765 parked). Joey, 2026-12-06: "Let's review
first from the lens of the non-3D view, which is simply a list and show page with some
metrics and metadata. Audit the feature set, determine what we have, and add what is
missing before we get to the 3D view."

## Problem

1. **Audit of the cards view** (code read at `388f4067`):
   - The list page is rich.
   - The game page is thin and a dead end: no previous/next, chips that are not links, and a breadcrumb that drops the visitor's filters.
   - Want-list games sit unmarked in the grid and count toward "N games".
   - The Finished figure and its percentage use different bases: `lib/shelfFigures.js:18,23`.
   - Data the API already publishes is drawn nowhere: last played, time to beat on the list, and the per-game play days in the diary.
2. **Comparison with other trackers:** Backloggd, Grouvee, Completionator, Infinite Backlog, GG and Letterboxd (HowLongToBeat only from third-party write-ups, since its site blocked the fetch).
   - A feature counts as core when at least three of them have it.
   - The core features the shelf lacks are lists (missing entirely), fuller stats (partial), a public diary (partial), a short public take (partial), completion level (partial) and series progress (missing).

## Decisions (Joey, 2026-12-06)

| # | Decision |
|---|---|
| D1 | The want list is its own view. The main grid, "N games" and the figures count only owned games. |
| D2 | Two honest numbers. Finished counts every finished game (play history). The percentage reads "finished X of the N you own" and counts owned games only. |
| D3 | Activity on the game page shows last played, days played and the start-to-finish span. It never shows hours or minutes, because Joey does not time his play. No session list. |
| D4 | Lists and fuller stats are in. The public diary and completion level are not. |
| D5 | A public take is in, as a new public field written on purpose. Notes and journal stay private. |
| D6 | Series progress is parked. A hand-made list covers it meanwhile. |
| D7 | Direction **B (record sheet) with A's Owned / Want list tabs** (the designer's recommendation, Joey agreed). |
| D8 | The Want list tab shows What's next's wants (buy now, preorders, later, not on cartridge yet) as cards in the shelf's language, plus any shelf game marked wanted. Found in planning: 0 of 109 shelf games are marked wanted on production; the real want list is What's next's (8 / 13 / 11 / 10 on 2026-12-06). What's next keeps Tonight's pick and the store detail. |
| D9 | Games played but no longer owned (`owned_format = none`, status not backlog) stay in the Owned grid with a "No longer own" mark; they count in Finished, not in Owned. The Want list's shelf group is only unplayed wants (status backlog). The 3D bookcase stays owned only. |
| D10 | Wave B activity keeps the one-square-a-day strip (days only, never hours). |
| D11 | Wave C stats: one "Finished, by" card with tabs (Platform, Play style, Decade, Studio), rows "24 of 31" linking to the filtered list; the list gains `decade` and `studio` filters. |
| D12 | Public take: at most 200 characters, on the game page beside the rating and on a list entry with no note; never on grid cards; edited on the admin item page. |
| D13 | Lists hold shelf games only (owned or no longer owned); every list is ordered and numbered 1..N, with an optional note per entry; a "Lists" tab in the shelf band; edited in admin. |
| D14 | Previous / next walk the list the visitor came from: the game URL carries the list state, and the page reads "In: Shooter, by rating · 4 of 16"; a game opened cold walks the whole owned shelf, recently added. |
| D15 | Auto covers cards waves A–C: fix review findings, ship each wave, merge when green. The 3D redesign (#765) has its own design pass and stops for Joey. |
