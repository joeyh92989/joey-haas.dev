---
type: plan
status: done
pr: 1354
issue: [1303, 1304, 1305]
epic: 1287
kind: UI / UX
mode: auto
---

# Comics on /now, the year page and the Library Card (#1303, #1304, #1305)

Epic #1287. Spec: `2026-12-23-cross-media-design.md` (stories 3 to 5). The three issues' acceptance criteria are
the contract. Stacked on #1302 (PR #1326) at `bd1bce77af2bf7a7912daf3684066143eace3888`.

## Mockup

`docs/planning/mockups/2026-12-23-cross-media/a-sections.html` (Joey's choice, local only). The built pages
match it at 400 and 1280 px, light and dark, and do not scroll sideways at 320 px. Films and shows are left out.

| Page | Headings and caps |
|---|---|
| `/now` | `h2` Games, with today's lists under it as `h3`. `h2` Comics, with `h3` Read next and `h3` Recently read (4 rows at most), then the undated line |
| Year, two types | Tabs Games and Comics, each with its count. Games panel is today's content |
| Year, Comics | Tiles Issues read, Books read, Series. The undated line. `h2` By month (hatched bars, not links). `h2` Read |
| Card, one type | Today's layout. Comics: the three latest reads |
| Card, two or three types | One band per type under "<year> in review" |

## Data

Snapshot only, no new API call. `/now` reads `items`, `next`, `meta` and `comics`. The year page keeps its live
`items` read and takes comics from `comics.json`. `reads` and `undated_issues_read` may be absent.

A new pure module, `frontend/src/lib/comicReads.js`, holds what all three pages and the prerender share: the
years with a read, one year's reads and counts, a row's label and its link.

## Decisions (my call)

1. The year page reads `comics.json` only, with no live read. A title made private leaves at the next deploy, as
   for every other static file.
2. A section is drawn when it has a row. The undated line belongs to the Comics section, so it never draws the
   section by itself. Before any read is dated, `/now` shows Comics with Read next and the line.
3. A tile with a count of 0 (Issues read in a year of books only, Books read with no book) is left out.
4. The Comics tab's count is the number of rows listed under Read, as the mockup's sample counts them.
5. Month bars count issues read. In a year with books and no listed issue they count books, and the key says so.
6. A read row links to the book's page, else to the one issue's page, else to the title's page.
7. The year page waits for `comics.json` before it draws, so a tab row never pushes content down.
8. The `/now` meta description says what is being read as well as played.
9. Month letters with reads are underlined as the mockup draws them, although comics bars are not links.
10. Comic Vine sends no CORS header on covers (checked in review), so a comic tile on the card is the title panel
    until covers come from a host that does. Serving them is a separate piece of work.
11. A book row reads "<series>, <label>" when the label does not already name the series.

## Tasks

Sonnet implementers, test first. 2 and 3 run together; their files are disjoint.

1. **Shared reads.** `frontend/src/lib/comicReads.js` and its test. Accepts a missing or old body, counts issues
   as the sum of `numbers` and books as the `book` rows, and writes a run with gaps as "#1 to #3, #5".
2. **`/now` (#1303).** `pages/Now.jsx`, `pages/Now.test.jsx`, `components/proseClasses.js`, `content/pages.js`
   (description), `scripts/smoke.sh` (title of `/now`) with `scripts/smoke.test.sh`. Intro names the types
   shown; empty text is the mockup's.
3. **Year page (#1304).** `pages/YearInReview.jsx` and its test, new components for the comics panel,
   `scripts/prerender-lib.mjs` and its test, `scripts/prerender.mjs`, `scripts/README.md`. Year links and
   prerendered years are the union of both types; descriptions never say "0 games finished".
4. **Library Card (#1305).** `lib/libraryCard.js` and its test, the Save card wiring in `YearInReview.jsx` and its
   test. Bands are a list, so a third type needs no new layout code. Long titles stay inside their tile.
5. **Browser tests and changelog.** New `frontend/e2e/cross-media.spec.js` with fixtures (invented titles):
   the four states, axe in both themes, keyboard tabs, 320 px, no API request from `/now`, a saved comics card.
   One entry in `frontend/changelog.md` under `## 2026-12-29`.

## Ship notes

No migration, secret or dependency. Ships after #1326. The pages render without `reads`, so deploy order with the
snapshot does not matter.

## Public stats

A year page can now exist on comic reads alone, so `public_path_filter` (`backend/analytics/routes.py`) also lists a
year with a row in the public comics `reads`. Months are unchanged: month pages show no comic reads.

## Smoke check

`/now` serves the title `Now · Joey Haas`.

## Review

Claude reviews, 2026-12-29: per-task reviews, an Opus whole-branch review, a bug hunt at medium, and a re-review of
the fixes (approved).

| Finding | Source | Disposition |
|---|---|---|
| Comic covers never draw on the card (no CORS) | Opus, Important | Kept: the fallback is what #1305 asks for; decision 10 |
| Save card could draw a comics-only card when the games read failed | Bug hunt, Important | Fixed |
| A read book showed as "Vol. 3" with no series | Opus, Important | Fixed |
| Try again after a failed read unmounted the comics | Opus, Important | Fixed |
| Failed comics file still claimed nothing was read | Opus, Minor | Fixed |
| Patterns missing from `docs/design-system.md` | Bug hunt, Nit | Fixed |
| A stalled `comics.json` holds up a games-only year | Opus, Minor | Noted: a static file on the same origin |
| A long title can lose its issue numbers on the card | Opus, bug hunt | Noted |
| Back from a read returns to the Games tab | Bug hunt, Nit | Noted |
| A month with only a book of no listed issues reads "0 issues read" | Bug hunt, Nit | Noted |
| A retry that succeeds adds the tab row and selects Games | Re-review, Minor | Noted: follows a press |
| A series named inside its volume label by chance is not repeated | Re-review, Minor | Noted |

## Second opinion

Final review, `gemini-4-neon-high`, conversation `98044ce4-d93b-4478-8205-c7f2b46c2070`, 2026-12-29. Verdict: fix
first.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Book labels lose the series title | Important | Accepted: fixed |
| 2 | "0 of 0 read" for a book-only series | Important | Accepted: fixed |
| 3 | Loading gate, retry and a comics-only card after a failure | Important | Accepted: retry and Save card fixed. Rejected the first-load wait for the live read: a tab row must not push content down |
| 4 | Month letters underlined like links | Important | Rejected: the mockup Joey chose draws them so (decision 9) |
| 5 | Rows with no numbers or id | Minor | Accepted: dropped |
| 6 | Repeated numbers counted twice | Minor | Noted: the server never repeats one |
| 7 | Long unbroken titles on `/now` | Minor | Accepted: they wrap, and the 320 px test has one |
| 8 | `smoke.test.sh` has no `/now` title case | Minor | Noted: the other title checks have none; the script passes |
