---
type: plan
status: done
pr: 1326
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

## Review

Claude reviews, 2026-12-23: a whole-branch review (Opus), a bug hunt and a security pass over data exposure
(no leak found) and a re-review of the fix commits.

| Finding | Disposition |
|---|---|
| A book that collects another series' issues gives two rows | Kept, for privacy; the design's Data section now says so |
| `smoke.sh` comics block could pass a large body holding a forbidden key (`pipefail`) | Fixed |
| Response keys, tie order and some privacy cases had no pinning test | Fixed |
| The fixture's book row had no issue numbers | Fixed |
| The exporter writes on import, and its other fixtures had drifted before this branch | Noted, left |

## Second opinion

Final review, `gemini-4-neon-high`, conversation `df72f05b-59c8-498b-aac3-b5e4bbe8c5b8`, 2026-12-23. Verdict: fix first.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `public/comics.py` over the 800-line limit | Important | Accepted: the reads moved to `public/comic_reads.py` |
| 2 | `undated_issues_read` not validated | Important | Accepted: schema and smoke check it |
| 3 | Book order leans on the holds' query order; ties untested | Important | Tests accepted. Rejected the extra field: the query orders by position and slug and the sort is stable |
| 4 | Response shape not pinned | Important | Accepted |
| 5 | Privacy and filter test gaps | Important | Accepted |
| 6 | Smoke list omits `skipped`, `store` and others | Minor | Noted: the block scans the keys the issue names; backend tests forbid the rest |
| 7 | Smoke failure message and a missing snapshot case | Minor | Accepted |
| 8 | Fixture book row empty; fixtures disagree with the detail ones | Minor | Accepted for the book row; the detail fixtures are separate and unchanged |
