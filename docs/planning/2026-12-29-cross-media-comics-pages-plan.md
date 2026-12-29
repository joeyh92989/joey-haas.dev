---
type: plan
status: planned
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

## Smoke check

`/now` serves the title `Now · Joey Haas`.

## Second opinion

A final review runs (the diff changes prerendered public pages). Recorded here before the PR.
