---
type: design
status: planned
issue: 1292
epic: 1287
kind: spike, then architectural (one column pair, public data) and UI / UX
mode: gated
---

# Cross-media Now and Year in Review (epic #1287, spike #1292)

`/now`, `/shelf/year/:year` and the Library Card cover comics as well as games, then films and shows. This doc is
the spike's findings and the spec for the stories it files.

## Problem

The site publishes comics, a film diary and a weekly watch queue, but `/now` and the year page cover games only.
A comic is marked read with no date, so a year cannot count it. A title made private has to leave these pages.

## Scope

**In:** a date on comic reads, comics on the three surfaces, then Watching on the same three.

**Out:** dates for comics already read, counting a finished comic series as a finish, the month page, merged
lists across types, and any new logging step.

## What the spike found

Read from the live public data on 2026-12-23.

- 22 comic issues are marked read, none with a date. `comic_issues.read` and `comic_volumes.read` are booleans, and
  `updated_at` on the item moves on any edit.
- The public film diary has 0 entries and the queue has 2. Neither is in a snapshot file.
- `next.json` already carries `tonight.read_next`, so "Read next" on `/now` needs no new data.
- `sync_marks` (`backend/comics/store.py`) is the one writer of issue read marks. Intake, imports and edits call it
  too, so a date stamped there would date a comic read years ago as today.
- The nightly run compares `comics` with the live API and redeploys on a difference, so a new field in it is
  covered. `smoke.sh` does not scan the comics body or `comics.json` for private keys.
- A title made private leaves a static file only at the next nightly deploy or site push.

## Decisions

| # | Decision | Who |
|---|---|---|
| D1 | Comics first. Watching follows the #1277 fix and the first public diary entries | Joey |
| D2 | Marking a comic read saves the date by itself. The 22 already read stay undated and uncounted | Joey |
| D3 | A title made private disappears within minutes, so Watching is read live and never put in a snapshot | Joey |
| D4 | Layout A: a section per type on `/now`, a tab per type on the year page, a band per type on the card | Joey |
| D5 | With one type in a year there is no tab row, so older years look as they do today | My call |
| D6 | Only the two marking actions (the issue marks and a book's read switch) save a date. Intake, imports and the edit form never do | My call |
| D7 | A mark can carry its date: left out means today, empty means "read earlier". Un-marking returns the dates it cleared, and Undo sends them back | My call |
| D8 | Issues read and books read are counted apart. A book always keeps its own date, and the issues it marks read take that date | My call |
| D9 | Films on a year page join the tab row when there is one. With no tab row they load as a last section, so nothing moves and no space is held | My call |

**What D3 costs.** `/now` makes no API call today, and `CLAUDE.md` says so. The Watching story changes that rule
with an ADR: the page still renders from static files, and the live read may only add to it. The public API's cache
allows up to about 6 minutes (60 s fresh, 300 s stale).

**A limit.** A card that a visitor saved keeps a film that is made private later. Nothing can recall it.

## Data

- `comic_issues.read_on` and `comic_volumes.read_on`: nullable dates with a check that an unread row has no date.
  Additive migration, no backfill. The day is `core.clocks.owner_today()` (Denver), not the UTC `_today()` in
  `comics/routes.py`.
- `sync_marks` stays the one writer for issues: it takes the dates from the marking routes, gives an issue marked by
  a book that book's date, and clears the date whenever it clears a mark. This also covers a book whose contents are
  linked after it was read, and an issue that is no longer owned.
- `/api/public/comics` (and so `comics.json`) gains `reads`, newest first, already grouped by the server. Each row has
  `kind` (`issues` or `book`), `item_id`, `item_slug`, `title`, `numbers`, `volume_slug`, `label`, `cover_url` and
  `read_on`. One title on one day is one `issues` row. A book row carries the issues it marked, and they are not
  listed again. It also gains the count of undated issue reads. Public series only.
  Added while building story 2: every number in a row is that row's own series'. A book that collects another
  public series' issues leaves them in that series' `issues` row, so a private series cannot appear through a book.
  The count is the top-level `undated_issues_read`.
- Issues read is the number of distinct issues in `numbers`; books read is the number of `book` rows.

## Mockup

`docs/planning/mockups/2026-12-23-cross-media/a-sections.html` (local, out of git; also
[on a private page](https://claude.ai/artifact/Ce1jbkQuBtq5bQT7YMF8gy)), with D5 in place of its one-tab row.
**Rejected:** B, merged lists. Three issues would push every game out of Recently finished, and rows that load late
cannot join a visible list without moving it.

| State | `/now` | Year page | Library Card |
|---|---|---|---|
| Games only | as today | as today | as today |
| Games and comics | a section each | a tab each | a band each |
| Comics only | Comics | Comics, no tab row | comics card |
| With watching | Films and shows added last | Watched tab added last, or a last section when there is no tab row | a third band |
| Nothing | "Nothing here yet." | one line, with a link to the latest year that has something | no button |

Reads of one title on one day show as one row, with gaps kept ("#1 to #3, #5"). The count still counts issues.

`/now` headings, for a checkout without the file: `h2` Games (today's lists under it as `h3`), `h2` Comics with
`h3` Read next and `h3` Recently read (4 rows at most), `h2` Films and shows with `h3` This week and `h3` Recently
watched. The undated line reads "22 issues I read before I started saving dates aren't listed."

## Stories

Filed as sub-issues of #1287, in this order.

### 1. Cross-media: save the date a comic is read

- [ ] An additive migration adds a nullable `read_on` to `comic_issues` and `comic_volumes`, with a check that an
      unread row has none. Existing rows stay empty.
- [ ] Marking an issue, a range or a book read saves the owner's Denver day on each one not already read, issues
      Comic Vine has not synced included. Marking again never moves a date.
- [ ] A read book keeps its own date, and issues linked to it later take that date.
- [ ] Clearing a read mark clears its date on every path: un-marking, `PUT` and `PATCH` on a volume, deleting or
      disowning a book, and lowering read-to.
- [ ] Both marking routes accept a date: left out means today, empty means no date, a day after today is refused.
      They return the dates they cleared, per issue, and accept them back.
- [ ] After a mark, the admin line offers "Read earlier", which removes the date, beside Undo. Undo restores every
      cleared date on the cover wall, the issue page, a range and a book.
- [ ] Tests show that intake, bulk import, the edit form's read-to field and a re-sync give no new date.
- [ ] The clock test covers the new use of `owner_today()`.

Risk: high (a migration), so the Gemini final review runs.

### 2. Cross-media: publish dated comic reads

Waits on story 1.

- [ ] `/api/public/comics` returns `reads` and the undated count as listed in the plan's Data section, and nothing else
      new.
- [ ] Tests cover grouping by day, gaps in a run, a book with and without linked issues, and two books that share
      an issue (counted once).
- [ ] A test shows that a private or only-followed series never appears in either.
- [ ] `smoke.sh` scans the comics body and `comics.json` for its private keys and the comic ones (`issues_skipped`,
      `following`, `edited`, `intake_entry_id`, `kind_raw`, `tag_attempts`, `tags_edited`), and passes on live data.
- [ ] The snapshot fetch, the nightly comparison and the committed fixtures accept the new shape. A page built from
      an older file without `reads` still renders.

Risk: high (what a public route returns), so the Gemini final review runs.

### 3. Cross-media: comics on /now

Waits on story 2.

- [ ] Matches `a-sections.html` for games only, games and comics, comics only and nothing, at 400 and 1280 px, and
      passes the existing 320 px check. The plan's Mockup section lists the headings and row caps.
- [ ] Games keep today's lists. Comics show Read next from `next.json` and Recently read from `comics.json`.
- [ ] A section with nothing in it is not drawn.
- [ ] The intro names the types it covers, and one line gives the number of undated issues left out.
- [ ] The page still makes no API request beyond the session check and the analytics beacon.
- [ ] New links in text pass axe's link-in-text rule, and `smoke.sh` checks the title of `/now`.
- [ ] Copy goes through `sdlc-writing`. A changelog entry is added.

### 4. Cross-media: comics on the year page

Waits on story 2.

- [ ] Matches `a-sections.html` for the same four states, with no tab row when a year has one type.
- [ ] The Comics tab shows issues read, books read, series, reads by month and the reads themselves. Its month bars
      are not links, since the month page covers games only.
- [ ] Years with a dated read are in the year links and are prerendered, even with no finished game.
- [ ] The prerendered description and last-changed date name what the year has, and never say "0 games finished".
- [ ] If one of the two snapshots fails to load, the other type still shows.
- [ ] Tabs work by keyboard, and the games tab is unchanged from today's page.
- [ ] The number of undated reads left out is stated once. A changelog entry is added.

### 5. Cross-media: comics on the Library Card

Waits on story 4.

- [ ] The card has one band per type, and is today's card when only games count.
- [ ] The layout for one, two and three bands is fixed for the 1080 by 1350 canvas, and nothing overlaps with long titles.
- [ ] The comics band shows the three latest reads, since comics are rarely rated.
- [ ] A year with comics and no games has a Save card button and a comics card.
- [ ] Covers that cannot be drawn fall back as they do today.

### 6. Cross-media: films and shows on /now

Waits on #1277, story 3 and at least one public diary entry.

- [ ] An ADR records that `/now` may add live Watching data after it renders, and `CLAUDE.md` says the same.
- [ ] After the page shows, it reads the public diary and queue, and adds Films and shows as the last section.
- [ ] If the API is asleep, slow, failing or empty, the page stays as it is, with no message or spinner.
- [ ] Nothing above the section moves when it arrives (browser test on layout shift).
- [ ] No diary or queue snapshot file exists, and the prerendered `/now` has no Films and shows section. A test and
      `smoke.sh` check both.
- [ ] The TMDB credit shows with the section. The JustWatch credit shows only when a queue entry does.

Risk: high (a public page's data), so the Gemini final review runs.

### 7. Cross-media: films on the year page and Library Card

Waits on #1277, stories 4 and 5, and at least one public diary entry.

- [ ] With a tab row, a Watched tab joins it last once the diary loads. Without one, films load as the last section.
      Nothing above moves in either case (browser test on layout shift).
- [ ] It shows films watched, average rating, films by month and the diary. Month bars are not links.
- [ ] A year with films only shows them in place of the empty line.
- [ ] The card gains a Watched band only when the diary has loaded.
- [ ] No prerendered year page has Watching data.

Risk: high (a public page's data), so the Gemini final review runs.

## Ship notes

One additive migration, in story 1. No secret or new dependency. Rolled-back code is safe only until a date is saved: see Rollback in the [read dates plan](2026-12-23-comic-read-dates-plan.md).

## Smoke check

`/api/public/comics` has `reads` as a list and no private key. `/now` serves its title (new check, story 3).

## Sources

- `backend/comics/store.py` (`sync_marks`), `backend/comics/routes.py` (issue marks, `mark_volume`)
- `backend/shelf/items_routes.py` (`from_read_to`), `backend/intake/commit/`
- `backend/public/comics.py`, `backend/core/middleware/public_cache.py`, `.github/workflows/nightly.yml`
- `frontend/src/pages/Now.jsx`, `frontend/src/pages/YearInReview.jsx`, `frontend/src/lib/libraryCard.js`

## Open questions

None that block story 1.

## Second opinion

Epic gate, `gemini-4-carbon-medium`, conversation `87a26215-350d-4885-958d-a5f0cb347d40`, 2026-12-23, one call with the
Shelfle Watched plan. Verdict: fix first. All ten findings accepted.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | A read book's date is lost when its contents are linked later | Critical | Accepted: the book keeps its date and passes it on |
| 2 | Undo cannot restore dates the page never had | Critical | Accepted: the routes return and accept them |
| 3 | Stale dates stay on issues no longer owned | Critical | Accepted: `sync_marks` clears them, plus a database check |
| 4 | `reads` lacks fields the pages need, and books read would show 0 | Critical | Accepted: new shape, grouped by the server |
| 5 | Prerendering and month links assume games | Important | Accepted |
| 6 | Smoke misses comic keys, and a title match for films proves nothing | Important | Accepted: structural checks |
| 7 | Two clocks in the comics code | Important | Accepted: Denver day |
| 8 | Holding space for a tab row leaves a gap or still shifts | Important | Accepted: D9 |
| 9 | JustWatch credit is for availability only | Important | Accepted |
| 10 | Mockup outside git; 320 px and link checks missing | Minor | Accepted: headings and caps written here |
