---
type: plan
status: planned
issue: [1278, 1286]
epic: 816
kind: bug fix
mode: auto
---

# Closet cutouts: the job token's photo read, and the luma backfill (#1278, #1286)

## Problems

- #1278: `GET /api/closet/jobs/cutouts/{id}/photo` is a job-token route and serves any garment's photo in any
  `cutout_state`, without `Cache-Control: no-store`.
- #1286: `_backfill_luma` selects up to 50 cutouts (2 MB each) in one query, and a cutout that can never be
  measured stays `cutout_luma IS NULL`, so it is fetched and decoded again every night.

## Design

### Photo route (#1278)

- Served only while `cutout_state = 'none'`; any other state is a 409. The answer carries
  `Cache-Control: no-store`.
- No legitimate retry is locked out: `scripts/cutouts.py` works only from `pending`, which lists `none` rows.
  A failed cutout posts nothing and stays `none`; replacing a photo resets the state to `none`.
- The runner counts a 409 on the photo fetch as `skipped` (as it already does for a 409 on the result post),
  so a state that changed mid-run does not fail the run.

### Backfill (#1286)

- Select only the ids (same filter and cap), then fetch, measure, write and commit one row at a time.
- An unmeasurable cutout (no opaque pixel, or bytes that do not decode) is stored as `cutout_luma = -1`
  (`UNMEASURABLE_LUMA`). No migration: the column is a plain REAL, and a real luma is 0..1.
  `cutout_luma_of`, the one function every payload reads the column through, answers null for a negative
  value, so clients still fall back to `primary_hex`.
- A new cutout or a replaced photo overwrites or clears the value, as today.
- An unexpected error on one row is logged and leaves that row NULL (retried next night) without stopping
  the rows after it.
- Rejected: a new "checked" column (a migration for one flag), and an in-memory skip set (lost each time
  the free-tier worker sleeps).
- A code rollback would send `-1` to the client for those rows only (drawn as dark, though such a cutout has
  no opaque pixel to draw). Accepted.

## Tasks

One implementer (sonnet), test-first, one commit per issue.

1. #1278: `backend/closet/wardrobe/cutout_jobs.py`, `backend/scripts/cutouts.py`,
   `backend/tests/test_closet_cutout_jobs.py`, `backend/tests/test_cutouts_script.py`.
2. #1286: `backend/closet/wardrobe/cutout_jobs.py`, `backend/closet/wardrobe/garment_out.py`,
   `backend/tests/test_closet_cutout_luma.py`.
3. Docs beside each: `backend/CLAUDE.md`, `backend/scripts/README.md`, the `closet/wardrobe` docstring and README.

No migration, no new route, no frontend change.
