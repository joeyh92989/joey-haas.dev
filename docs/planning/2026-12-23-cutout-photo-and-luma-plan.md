---
type: plan
status: done
pr: 1317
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
- A code rollback would send `-1` to the client, for unmeasurable cutouts only (read as dark). Accepted.

## Tasks

One implementer (sonnet), test-first, one commit per issue.

1. #1278: `backend/closet/wardrobe/cutout_jobs.py`, `backend/scripts/cutouts.py`,
   `backend/tests/test_closet_cutout_jobs.py`, `backend/tests/test_cutouts_script.py`.
2. #1286: `backend/closet/wardrobe/cutout_jobs.py`, `backend/closet/wardrobe/garment_out.py`,
   `backend/tests/test_closet_cutout_luma.py`.
3. Docs beside each: `backend/CLAUDE.md`, `backend/scripts/README.md`, the `closet/wardrobe` docstring and README.

No migration, no new route, no frontend change.

## Second opinion

Gate: final review. Model: `gemini-4-neon-high`. Conversation: `78770007-ed1b-46e8-85a2-1a3c8e96e8f6`.
Verdict: fix first. Each claim was checked against the code. Fixes are in `e7249bd1`.

| Finding | Severity | Disposition |
|---|---|---|
| Backfill row not re-filtered; transaction open across the decode | Important | Accepted: the row is re-filtered and the transaction released. Rejected: an md5 guard and a rowcount return (needs a second job run inside a millisecond window; the count is unused) |
| A 409 from the photo route still loaded the photo bytes | Important | Accepted: one statement that yields the bytes only for `none` |
| Sentinel missing from the column comment; frontend would draw `-1` as dark | Important | Accepted: comment, and the rollback reason reworded. Rejected: a frontend guard, since no payload carries a negative value |
| Result route stores NULL for no opaque pixel; a bomb error is a 500 | Important | Accepted: the bomb is a 422. Rejected: storing the sentinel at write time (the backfill measures such a row once) |
| A very large image is decoded before its size is checked; `ValueError`/`EOFError` retried | Important | Accepted: the result route checks the header first, and both errors are unmeasurable. Rejected: a pixel cap on stored bytes, which already must match the photo's size |
| One-row-raising test did not cover a later rollback | Important | Accepted: three rows |
| A dropped connection mid-backfill could turn the summary into a 500 | Minor | Noted |
| `closet/wardrobe` README and docstring stale | Minor | Accepted |
| Test gaps: photo replaced after a decision, sentinel in every payload | Minor | Accepted: the replaced-photo test. Noted: every payload reads through `cutout_luma_of`, which is covered |

Claude reviews: the whole-branch review (opus) found five Minor items (test gaps, column comment, README, the
bomb error), all fixed. The bug hunt and the security review found no new defect. A re-review of `e7249bd1`
found no bug; noted: the backfill `UPDATE` guards, older than this branch, have no test of their own.
