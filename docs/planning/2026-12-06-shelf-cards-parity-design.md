---
type: design
status: done
pr: 771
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

`mockups/2026-12-06-shelf-cards-parity/` (gitignored), `index.html` links all three.

- **Chosen: `b-record-sheet.html`, with the Owned / Want list `Tabs` from `a-in-place.html`.** Shots: `shots/b-{game,game-playing,game-upcoming,lists,list-page}-{1280,390}-{dark,light}.png` and `shots/a-{list,want}-{1280,390}-{dark,light}.png`.
- **Rejected:**
  - A on its own: the game page gets long and flat, the take is easy to miss, and previous/next is a scroll away.
  - C (browse drawer): the largest build, with two renderings of a game to keep in step, and phones get none of it. Its drawer can follow later, built from B's blocks.
- **Designer's calls kept:**
  - The take never appears on a grid card.
  - Figures are worded in the first person ("58 of the 109 I own").
  - A wanted card carries no catalogue number.
  - The breadcrumb's words stay; only its Games link carries the list state.
  - Only platforms on the shelf become links.
  - List ranks are plain numerals.
- **Design-system changes this needs** (`docs/design-system.md`):
  - A catalogue number on a game page's record header (today "collections only").
  - `NeighbourStrip` on a detail page (today sub-detail only).
  - Name and feature rows for "Want list" and "Lists".
  - Lists page rules and their admin twin (wave C).
  - A game-page chip for a tag the list hides (one matching over half the shelf) stays plain text, not a link (my call).

## Open questions

- Settled by the mockup pick: where the Owned / Want switch lives, and how the card or list page hints at a take.
- Settled in planning (backend): whether `stats.owned` and `by_status` are computed on the same rows once want-list games leave the grid.

## Smoke check

`scripts/smoke.sh` pins the public items and stats shapes, so any new public field (lists, take) is checked against its `PRIVATE_KEYS` match on keys (CLAUDE.md, "Smoke red right after a deploy").

## Wave A review (2026-12-06)

Opus whole-branch review and `/code-review high`: no critical findings. Fixed in `7273f4e5` before the PR:
- `comingWords` and `releaseFact` compare a release's period end, so "Q4 2026" stored as 2026-10-01 is still upcoming; both format with `releaseWords`; out-now want cards get a release line.
- A want row with an `item_id` links to its game page; keys are unique per group.
- D9 (sold games) replaces the old wanted-means-not-owned split.
- The record header and rail are for games only (`item.type === 'game'`).
- The 3D page ignores `show`.
- Plus the minor findings: dead dedup, docs and changelog wording, and a restored test assertion.

Known and accepted: the card number and `shelf_number` can differ for two rows created in the same second, one exactly on the second (string vs timestamp order), roughly a one-in-a-million case. The Overview's status bar counts every public game row; production has no unplayed shelf wants today.

## Plan: wave A (#767)

Waves B (#768) and C (#769) get their plans after wave A ships, from the same mockup.
Every task: Sonnet, tests first, lint and format clean before its commit.

**T1. Backend figures and the number** (`backend/public.py`, `backend/tests/`)
- Stats gain `finished_owned`: finished games whose `owned_format` is not `none`, public rows of the type.
- The public item detail gains `shelf_number`: the game's place among public games of its type, oldest `created_at` first, ties by id. This is the same rule as `lib/catalogue.js`, tested against it on shared fixtures.
- **Naming:** the key is not `catalogue_number`. Smoke's `PRIVATE_KEYS` matches `catalogue_[a-z_]*` (`scripts/smoke.sh:303`), so that name would turn smoke red with nothing leaked.
- No migration.
- Accept when: pytest covers a wanted finished game being left out of `finished_owned`, and the number staying stable under the type filter.

**T2. Owned only in the grid; honest figures** (`lib/shelfFigures.js`, `useGamesShelf.js`, `Games.jsx`, `lib/shelfUrl.js`)
- Wanted rows leave the grid, the counts, the chip counts and the result bar.
- The Want toggle and the `want` URL key go. An old `?want=1` maps to `?show=want`.
- Figures: Finished stays `by_status.finished`. Its line reads "58 of the 109 I own (53%)" from `finished_owned / owned`, plus "· N I no longer own" when the two counts differ.
- Accept when: Vitest covers the figures with both bases, and the grid holds no wanted row.

**T3. Owned / Want list tabs** (new `WantList.jsx`, `Games.jsx`, `shelfUrl.js`)
- `Tabs` under the page header: "Owned" with its count, "Want list" with its count. URL `show=want`, written with replace like the other keys.
- The Want list reads `/api/public/next` and groups its games: Out now (`buy_now`), Preorders, Later, Not on cartridge yet, plus shelf rows marked wanted.
- Each card shows cover, title, platform, and a "Coming <date>" or release line. No number, no status mark. It links to the game on IGDB when `igdb_url` is set, and is not a link otherwise.
- A cold API shows the waking line (the What's next page's pattern), and an empty group is left out.
- The figures row swaps to the want counts.
- Accept when: it matches `shots/a-want-*`, and the tabs work by keyboard with axe clean.

**T4. Game page record header and facts rail (B's frame)** (`Item.jsx`, new `RecordHeader.jsx`, `FactsRail.jsx`)
- **Header:** a strip with No. NNN (`shelf_number`), the status mark and its word, and the heart.
- **Body:** title; "Released Sep 30, 1998 · Studio", or "Coming Dec 10, 2026"; then the rating, large.
- **Below:** About as the main column, and a Facts rail of released, studio, my copy, platforms, tags, community score and IGDB's time to beat (labelled as IGDB's). Chips stay plain in this wave.
- Kept as they are: Played, the admin edit and playthrough table, More from this shelf, and the snapshot and waking states.
- Accept when: it matches `shots/b-game*-{1280,390}-{dark,light}` minus the wave B and C pieces (activity, lists, take, previous/next), and the existing Item tests are updated, not deleted.

**T5. Docs, e2e, changelog**
- `docs/design-system.md`: the rule changes listed under Mockups (wave A's share).
- `frontend/changelog.md`: one bullet.
- e2e: the Want tab, and the game page header.
- Visual baselines regenerated. Screenshots at 1280 and 390 in both themes, compared with the chosen shots.

**Ship notes**
- No migration.
- New public keys: `finished_owned` and `shelf_number`, both checked against `PRIVATE_KEYS`.
- Smoke pins the shelf and item pages' titles; none change.

## Plan: wave B (#768)

Shipped wave A: PR #771, `a3170ef9`, live 2026-12-06 (smoke 132/0, logs clean).
Spec: `b-record-sheet.html` (game page: previous / next beside the breadcrumb, the "In:" line, Activity) and D10, D14.
Every task runs on Sonnet, tests first, with lint and format clean.

**B1. Play days on the item detail** (`backend/public.py`, tests)
- `GET /api/public/items/{id}` gains `play_days`: the sorted distinct dates of the game's public play sessions. Dates only, never minutes or notes.
- Reads the same session table and public rule as `/api/public/diary`.
- The key is checked against smoke's `PRIVATE_KEYS`.
- No migration.

**B2. List side: search, sort, carried state** (`lib/shelf.js`, `SortControl.jsx`, `lib/shelfUrl.js`, `PosterCard`/`SpineCard` links, `Games.jsx`)
- Search also matches curated tag labels and the release year.
- New sort "Time to beat", shortest first, with unknown times last.
- A card's link to its game carries the list state as one `from` parameter. That is the shelf's own query string, minus `game` and `at`.
- Accept when: the Vitest tests for search, sort and link building pass, and an old link without `from` still works.

**B3. Game page: browse and activity** (`Item.jsx`, new `GameNeighbours.jsx`, new `ActivityPanel.jsx`, `FactsRail.jsx`)
- Previous / next beside the breadcrumb, with "4 of 16".
  - They walk the list given by `from`: the same filter and sort functions run on the shelf items the page already reads, snapshot first.
  - With no `from`, they walk the whole owned shelf, recently added.
- The "In: Shooter, by rating" line, built from the same labels as the list's chips and sort.
- The breadcrumb's Games link carries `from`.
- Tag and platform chips in the rail link to `/shelf/games?tag=group/slug` and `?platform=`. A tag the list hides (one matching over half the shelf) and a platform not on the shelf stay plain text.
- Activity, after About: last played, days played, and start to finish (from `play_days` and the playthroughs).
  - A one-square-a-day strip from the first to the last day, with filled squares for days played.
  - Days only.
  - Hidden when there are no play days.
- Accept when: it matches `shots/b-game*` at 1280 and 390 in both themes, arrows and links work by keyboard, and axe is clean.

**B4. Docs, e2e, changelog**
- `docs/design-system.md`: `NeighbourStrip` (or the new component) is allowed on a game detail page, and the Activity panel rule is "days only".
- A changelog bullet.
- e2e: previous / next from a filtered list, chip links, and the activity strip.
- Visual baselines on the branch.

**Ship notes**
- No migration.
- New public key: `play_days`.

## Plan: wave C (#769)

Shipped wave B: PR #772, `c15648bd`, live 2026-12-06 (smoke 132/0, logs clean).
Spec:
- `b-record-sheet.html`: the Lists index, the list page, "On these lists" on the game page, and the take as a quote.
- `a-in-place.html`: the "Finished by" bars, drawn here as B's one tabbed card.
- Decisions D11, D12 and D13.

Every task runs on Sonnet, tests first, with lint and format clean.

**C1. Backend: lists and the take** (migration `0036`, additive; models, `public.py`, an admin router, tests)
- **Tables:**
  - `shelf_lists`: id, slug (unique), title, description, `is_public`, created_at, updated_at.
  - `shelf_list_entries`: list_id, item_id, position, note (at most 200 characters). Primary key (list_id, item_id), unique (list_id, position), cascades on delete.
- `items.take` is nullable and at most 200 characters.
- **Public API:**
  - `GET /api/public/lists`: public lists with their count and up to 5 cover URLs.
  - `GET /api/public/lists/{slug}`: ordered entries, each with the public item card fields, the position and the note.
  - The item detail gains `take` and `lists: [{slug, title, position, count, entry_note}]`.
  - Public rule: only public lists and public items, and positions renumbered over what is public.
- **Admin API:**
  - Create, edit and delete lists.
  - Set the ordered entries of a list in one call.
  - The item update accepts `take`, trimmed, with 200 characters at most.
- Every new key is checked against smoke's `PRIVATE_KEYS`.
- The migration upgrades, downgrades and upgrades again (`tests/test_migrations.py`).

**C2. Stats and filters** (frontend only: `ShelfOverview.jsx`, `lib/shelf.js`, `lib/shelfUrl.js`, `lib/shelfFrom.js`, the filter UI)
- One "Finished, by" card with tabs: Platform, Play style, Decade, Studio. It is computed client-side from the grid's games.
  - Each row reads "24 of 31": finished out of the grid games in that group.
  - Each row links to `/shelf/games?<filter>`.
- New list filters `decade=1990s` and `studio=<creator>`, written to the URL. The Filters panel gains rows for both. `from` and `describeFrom` carry them.
- Accept when it matches the stats in `shots/b-list-*` and `a-list-*`, the rows link to real filtered lists, and the URL round-trips.

**C3. Lists pages and the admin twin** (new `pages/Lists.jsx`, `pages/ShelfList.jsx`, admin list editor, routes, shelf band tab, prerender and `render.yaml` rewrite for `/shelf/lists`)
- **Lists index:** each list with its title, description, count and a strip of covers.
- **List page:** ranked rows `1..N`, each with a cover, title and year, and the note. An entry with no note shows the game's take.
  - The game links carry `from=list:<slug>`, so previous and next walk the list's order. Extend `shelfFrom` for this (D14, plus the designer's call).
- **Admin:**
  - Create and edit a list: title, description, public.
  - Add games by search.
  - Reorder with up and down buttons, keyboard reachable. No drag needed.
  - A note per entry.
- Snapshot first where the shelf does: lists join the build snapshot, so the pages render while the API sleeps.
- Smoke pins `/shelf/lists`'s prerendered title (a smoke change in this PR).
- The new rewrite can serve an empty 200 for about 5 minutes after deploy (memory note). Wait, then smoke.

**C4. The take and "On these lists" on the game page** (`RecordHeader.jsx`, `Item.jsx`, the admin item edit page)
- The take sits as a quote beside the rating (the `b-game-*` shots). It is never on a grid card.
- An "On these lists" panel after Activity: "4 of 5 · Best of 2026" with the list's note for this game.
- The admin item page gains a Take field with a live 200-character count.

**C5. Docs, e2e, changelog**
- Design-system rules for Lists, its admin twin, the take, the "Finished, by" card and the new filters.
- A changelog bullet.
- e2e: the Lists index and a list page, a list's previous and next, a stats row that links to a filtered list, and the take and "On these lists" on a game page.
- Baselines.

**Ship notes**
- An additive migration (two tables and one column). The `neon-rehearsal` job rehearses it on the PR, and Deploy API applies it on merge.
- The `render.yaml` rewrite for `/shelf/lists` is routine; it is not a secret or a setting.
- New public keys: `take`, `lists`, `position`, `note` on list entries. `note` IS in `PRIVATE_KEYS`, so the entry note is published under the key `entry_note`.

**Open items (wave C)**
- Changelog bullet for Lists ships with the first public list.

**Accepted (wave C review)**
- A walked list is cached for the tab session: after an admin edit, a tab that already read the list shows the old order until reload.
- List entries read live from the API; only the index and a list's title and description paint from the snapshot.
