---
type: plan
status: planned
issue: 1302
epic: 1287
kind: feature
mode: auto
---

# Publish dated comic reads (#1302)

Epic #1287. Design and its plan gate: `2026-12-23-cross-media-design.md` (story 2; second opinion recorded
there). The issue's acceptance criteria are the contract. Stacked on #1301 (PR #1324).

## Response

`GET /api/public/comics` gains two top-level fields and nothing else.

- `reads`: list, newest first. Each row: `kind` (`issues` or `book`), `item_id`, `item_slug`, `title`,
  `numbers` (ascending), `volume_slug`, `label` (both null on an `issues` row), `cover_url`, `read_on`.
- `undated_issues_read`: int, the read issues of public series that have no date.

Order: `read_on` descending, then title, item id, books before issues, then the book's place in its line. The
order is total, so the nightly compare (which keeps array order) sees a change only when the data changes.

## Rules

- Public series only (`public_comic_items`). Publishing follows visibility, as for the rest of this body.
- Every number in a row belongs to that row's series. A book's row never names another series' issues, so a
  private series cannot appear through a public book that collects it.
- A book row is an owned, read, dated book of a public series. A book that is not owned is never published (the
  rule every public comic page already follows), and a private series' book never is, even when its issues sit
  in a public series.
- A read issue goes to exactly one place: the first book row of its own series that covers it and has the same
  date; else that series' `issues` row for its date; with no date, the undated count. So an issue two books
  share is listed once.
- A book with no linked issues, or none sharing its date, has `numbers: []` and is still a row.
- `cover_url`: the book's, else the series'. For an `issues` row, the highest listed number's, else the series'.
- The books come from the holds already loaded; the read issues come from one query that also replaces the
  read-mark count, so the query count does not grow.

## Files

1. `backend/public/comics.py`; new `backend/tests/test_public_comic_reads.py`;
   `backend/scripts/export_public_comic_fixtures.py` and `frontend/e2e/fixtures/snapshot/comics.json`;
   `backend/public/README.md` or the root `README.md` route row.
2. `frontend/src/lib/snapshotSchema.js` (a `reads` that is present must be a list; a body without it stays
   valid) with its test, `frontend/scripts/fetch-snapshot.test.mjs`, `frontend/src/pages/Comics.test.jsx`.
3. `scripts/smoke.sh` (its own block: the comics body and `comics.json` against the shared private keys plus the
   comic ones; `reads` is a list on the API body, not required of the snapshot, which can be older),
   `scripts/smoke.test.sh`, `scripts/README.md`.

`.github/workflows/nightly.yml` needs no change: it already compares `comics` and sorts only object keys.

## Tasks

One implementer at a time, Sonnet, test first: the API and fixtures (1), then the frontend readers (2), then the
smoke check (3).

## Out of scope

The pages that show the reads (#1303 to #1305), and a changelog entry (nothing visible changes).

## Verification

Targeted pytest (public comics, comic reads, privacy, query counts) and vitest (snapshot schema, fetch, Comics
page), `smoke.test.sh`, ruff, pyright, prettier, eslint, typecheck, build, docs index. The new scan is run by
hand over the live comics body and a body from the tests.
