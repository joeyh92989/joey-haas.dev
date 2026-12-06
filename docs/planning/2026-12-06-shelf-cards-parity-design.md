---
status: planned
kind: UI/UX + feature (two additive migrations)
mode: engaged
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

## Scope

**In.** Wave A sets the meaning, wave B makes the pages browsable, wave C adds new features with new data.

| # | Wave | Change | New data |
|---|---|---|---|
| 1 | A | Owned / Want list split (D1) | no |
| 2 | A | Honest figures (D2) | no (API figure check) |
| 3 | A | Game page shows favourite, catalogue number and release date | no |
| 4 | B | Chips link to the filtered list, the breadcrumb keeps the list state, previous/next in the current order | no |
| 5 | B | Activity: last played, days played, span (D3) | no |
| 6 | B | Search covers tags and year; a time-to-beat sort | no |
| 7 | C | Lists: index, list page, "on these lists" on a game page, admin editing | additive migration |
| 8 | C | Overview: finished by platform, by tag group, by release decade, by studio | no |
| 9 | C | Public take beside the rating (D5) | additive migration |

**Out (parked).** Public diary, completion level, series progress, clickable charts, multi-select status. Also the audit's Low items: spines marks, the IGDB link, and "and N more" in Now playing.

## Mockups

`mockups/2026-12-06-shelf-cards-parity/` (gitignored). Pending: the designer builds 2–3 directions, and Joey picks one in engaged mode.

## Open questions

- Settled by the mockup pick: where the Owned / Want switch lives, and how the card or list page hints at a take.
- Settled in planning (backend): whether `stats.owned` and `by_status` are computed on the same rows once want-list games leave the grid.

## Smoke check

`scripts/smoke.sh` pins the public items and stats shapes, so any new public field (lists, take) is checked against its `PRIVATE_KEYS` match on keys (CLAUDE.md, "Smoke red right after a deploy").

## Plan

Written after the direction is chosen.
