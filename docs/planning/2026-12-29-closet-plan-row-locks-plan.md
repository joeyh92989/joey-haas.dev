---
type: plan
status: active
issue: [1329, 1330]
epic: 539
kind: fix
mode: auto
---

# Closet: plan row locks in the weather check and in `store()` (#1329, #1330)

## Problem

Both came from a Gemini review and were checked against the code before planning.

- **#1329.** `_weather_check` (`closet/today/jobs.py`) reads an `OutfitPlan` row without a lock,
  strips a leftover weather note from the `body` it read and commits. A write that lands between
  the read and the commit is overwritten: a Wore this would lose `body["worn_garments"]` while the
  row stays `worn`. The read can also be a stale identity-map instance (`expire_on_commit=False`;
  the planning night has already loaded these rows).
  How far it reaches: the check covers tomorrow onwards, and Wore this writes only today or a
  past day, so the race needs the job to straddle midnight in the owner's timezone. Swap, pin,
  apply-a-look and the day override all take `job_lock`, which the job holds, so the issue's
  "or swap/pin" does not happen.
- **#1330.** `store(auto=True)` (`closet/today/plan.py`) returns None for a pinned or worn row
  without ending the transaction its `FOR UPDATE` read is in. The row stays locked until the
  caller next commits, which can be several days of a week run later, and a Wore this on that
  row waits for it.

## Scope

In: the two writes above, their tests, this plan.
Out: any migration, any change to lock order or to the other plan writers.

## Solution

- `_weather_check`: the first read uses `populate_existing=True`. Before stripping a note, read
  the row again with `with_for_update=True, populate_existing=True`, write only if it is still
  projected and still carries a note, and commit either way. A row found worn or gone is skipped;
  a row found pinned goes on to the pinned branch.
- `store()`: `await session.commit()` before `return None` on the `auto` skip.

## Decisions and tradeoffs

- **My call:** commit rather than roll back in `store()`. A rollback expires every object the
  caller has loaded (even with `expire_on_commit=False`) and async code cannot lazy-load them.
  A commit expires nothing, and `store()` already commits on its other two outcomes, so callers
  see no new behaviour. No caller holds unflushed changes at the call.
- **My call:** lock only when there is a note to strip, so a quiet night takes no row locks.
- **My call:** `deps.wore_lock` is not taken in the job. It is per process and per day; the row
  lock is what Wore this and the other writers already share.
- `backend/CLAUDE.md` (#1123 note) still says `_weather_check` is left unlocked. It is outside
  this change's files.

## Sources

`closet/today/{jobs,plan,wore,week,queue}.py`, `backend/CLAUDE.md` (Closet, plan writers), #1123.

## Open questions

None.

## Smoke check

Standard `scripts/smoke.sh`; no route, response shape or page changes.

Second opinion: not run (low-risk).

## Tasks

Test first: each test is seen failing on the current code before the fix.

### Task 1: `store()` ends the transaction when `auto` skips (#1330)

Files: `backend/closet/today/plan.py`, a new `backend/tests/test_closet_plan_row_locks.py`.

- For a pinned row and for a worn row, `store(..., auto=True)` returns None, the session is not
  `in_transaction()`, another session can take `FOR UPDATE NOWAIT` on the row, the row is
  unchanged, and objects the caller loaded before the call are still readable.

### Task 2: `_weather_check` locks and re-reads before it writes (#1329)

Files: `backend/closet/today/jobs.py`, the same test file.

- A wear that commits between the check's read and its write keeps `worn_garments`, the note and
  state; the day is not reported as moved.
- A row pinned in that window is not stripped by the projected branch.
- A row already in the session's identity map is read again, not trusted.
- The existing week-job tests stay green.

## Ship notes

No migration.
