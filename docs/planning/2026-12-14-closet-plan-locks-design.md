---
type: design
status: done
pr: 1124
issue: [1026, 1027]
epic: 539
kind: fix
mode: auto
---

# Closet plan locks: swap and day overrides lock the plan row (#1026, #1027)

## Problem

Two write paths in `backend/closet_today_routes.py` change an `OutfitPlan` row they read
without a row lock, so a concurrent Wore this can be lost:

- **#1026, `swap_plan`** (`POST /api/closet/plans/{day}/swap`) holds `job_lock` but reads the
  row with a plain `session.get(OutfitPlan, (day, occasion, bike))`, checks `state == WORN`, then
  writes `row.body` and `row.state = PINNED`. `POST /api/closet/wore` (`_record_wore`) runs under
  `wore_lock(day)`, not `job_lock`, and locks the row `FOR UPDATE`. A wore that commits between
  swap's read and swap's commit is overwritten: the row goes back to `PINNED` and loses
  `worn_garments`. `pin_plan`'s docstring already says "`swap_plan` reads it plain".
- **#1027, `_set_override`** (`PUT` / `DELETE /api/closet/days/{day}`) reads the old key's row
  plain, checks `WORN`, and may set `old.state = PROJECTED`; neither route takes `job_lock`. So a
  concurrent wore can be missed by the 409 guard, and `make_week`, `pin_plan` or `swap_plan`
  (all under `job_lock`) can plan or pin against an override that is being replaced.

Both causes are confirmed in the code at f076f644 (after PR #1121): `swap_plan`'s read is at
`closet_today_routes.py:2797`, `_set_override`'s at `:3081`, and `put_day` / `delete_day`
(`:3099`, `:3113`) take no lock.

A third race sits next to #1027 (found while confirming it): `_record_wore` reads the day's
override plain, then locks the plan row under the key that override gives. If a `PUT /days`
for today holds the old row's lock, wore blocks on it with the *old* key already chosen; when
the override commits, wore marks the old row `WORN` even though the day's effective key has
moved, and the "a worn day refuses the change" rule is broken. A row lock alone does not close
that; serialising the override write on `wore_lock(day)` does.

Taking `wore_lock` for any day exposes a latent bug in it: it evicts other days' locks when
`Lock.locked()` is False, but `asyncio.Lock.release()` clears the flag before the next waiter
runs, so a lock mid-handoff can be dropped and a newcomer handed a second one. Until now only
`wore` called it, always with today, so that could only happen across midnight.

## Scope

In:
- `swap_plan` reads the plan row `with_for_update=True, populate_existing=True`.
- `_set_override` (so `put_day` and `delete_day`): 409 "Planning is already running" while
  `job_lock` is held (as `pin_plan`); else take `wore_lock(day)`, check `job_lock` again, then
  take `job_lock`. Both before any database work (#965's order: a waiting request holds no
  transaction). `job_lock` is never held while waiting for a wore.
- `wore_lock` becomes a refcounted async context manager: a day's lock is dropped only when
  nobody holds or waits for it.
- `_set_override` reads the old key's row `with_for_update=True, populate_existing=True`.
- Docstrings (`pin_plan`'s "swap reads it plain", the module header's list of lock-takers) and
  `backend/CLAUDE.md`'s note on lock order.
- Tests in `backend/tests/test_closet_backend_sweep.py`.

Out:
- Multi-worker safety: `job_lock` and `wore_lock` are in-process (one web worker), as today.
- The other unlocked `OutfitPlan` writes that can race a wore: `make_week` rewriting or deleting
  a row it read plain, and `get_today`'s unguarded unpin `UPDATE`; also `PATCH /profile` changing
  the weekly pattern behind `effective()`. Filed as #1123 (from the Gemini gate).
- The packaging split of `closet_today_routes.py` (packaging spike stories 13–15).

## Solution

```mermaid
sequenceDiagram
    participant S as swap_plan / put_day
    participant DB as outfit_plans row
    participant W as wore
    S->>S: swap: job_lock (409 if held); put_day: wore_lock(day), then job_lock
    S->>DB: SELECT ... FOR UPDATE
    W->>W: wore_lock(day) (put_day: waits here)
    W->>DB: SELECT ... FOR UPDATE (swap: waits here)
    S->>DB: write, COMMIT
    DB-->>W: row as committed
    W->>DB: state = WORN, COMMIT
```

Either order now ends with `WORN` kept: wore first, and swap / put_day re-read the row under
the lock and answer 409; swap first, and wore waits for its commit and then marks the row worn.

Lock order (no cycle): the override routes wait on `wore_lock(day)` and then take `job_lock`
without waiting (409 when held); `wore` takes only `wore_lock(day)`; nothing waits on a lock
while holding `job_lock`. At the database level swap and
`_set_override` lock one plan row and touch no `wears` rows, so they cannot cycle with wore.

## Decisions and tradeoffs

- **my call: the override routes also take `wore_lock(day)`, before `job_lock`.** Not asked for in #1027, but
  without it the override-read race above stays open. It costs nothing on a day with no wore
  (an uncontended asyncio lock), and wore is short. The alternative, locking the override row
  in wore, fails when there is no override row to lock.
- **my call: refcount `wore_lock`** rather than never evicting (a lock per day forever) or
  taking it only for today (keeps the midnight edge). Small, and fixes the edge for `wore` too.
- **my call: 409 on a busy `job_lock`, not wait**, matching `pin_plan` and `swap_plan`. A day
  change during a planning run is rare, and the Week page already shows a 409 detail for pin.
- **my call: lock at the first read in `swap_plan`** rather than re-read before the write: the
  route makes no slow call (no model, no HTTP), so holding the row lock across its reads is
  cheap and the `WORN` check is then exact.
- No migration, no schema change, no API shape change (only a new 409 on `PUT` / `DELETE
  /days/{day}`).

## Sources

- `backend/closet_today_routes.py` (`pin_plan`, `swap_plan`, `_set_override`, `put_day`,
  `delete_day`, `wore`, `_record_wore`).
- `backend/CLAUDE.md` "Slow external calls hold no transaction (#645)" (`populate_existing`).
- `backend/tests/test_closet_backend_sweep.py` (pin's statement probe, #965's lock-order probe).

## Open questions

None.

## Smoke check

None pinned: no title, header or route changes.

## Plan

### Task 1: failing tests (TDD)

Files: `backend/tests/test_closet_backend_sweep.py`.

1. `test_swap_reads_the_plan_row_with_a_row_lock`: plan today, swap the top; the swap's first
   `SELECT ... FROM outfit_plans` (its own row; `follow_on`'s later reads are after the commit)
   is `FOR UPDATE`. Fails now.
2. `test_a_wore_during_a_swap_is_kept`: plan today; `feedback_in_force` is patched to wait on an
   event (it runs after swap's row read); start the swap, then a wore for today, wait until the
   wore has finished or a backend waits on a row lock (`pg_stat_activity`), release; swap 200,
   wore 201, the row ends `WORN` with `worn_garments`. Fails now (swap overwrites it to `PINNED`).
3. `test_day_override_routes_are_409_while_the_planner_holds_the_job_lock` (`PUT`, `DELETE`):
   with a held `job_lock` both are 409; `PUT` writes no override, and `DELETE` leaves a seeded one
   in place. Fails now.
4. `test_a_day_override_reads_the_old_plan_row_with_a_row_lock`: plan today, `PUT /days` to
   another occasion; the `outfit_plans` reads are `FOR UPDATE`. Fails now.
5. `test_a_day_override_waits_for_a_wore_and_then_refuses`: plan today; `require_active` is
   patched to wait (wore holds `wore_lock(today)`); a `PUT /days/{today}` to another occasion
   started meanwhile must not finish while wore waits; after release wore is 201 and the
   `PUT` is 409 "already worn", the override unchanged. Also for `DELETE` (a seeded weekend
   override, today planned as weekend; clearing would move it back to office). Fails now (the
   request succeeds during the wait).

Acceptance: all of them fail on the unfixed code for the stated reason (checked: 7 failures).

### Task 2: the fix

Files: `backend/closet_today_routes.py`, `backend/CLAUDE.md`.

- `swap_plan`: `session.get(..., with_for_update=True, populate_existing=True)`.
- `_set_override`: same on the old-key read.
- `_set_override`: `if job_lock.locked(): 409`, `async with wore_lock(day):`, check again, then
  `async with job_lock:` around the body (moved to `_replace_override`); validation stays in the
  routes, before it.
- `wore_lock`: refcounted `asynccontextmanager`.
- Docstrings and the module header updated; `backend/CLAUDE.md` gets one line on the locks.

Acceptance: Task 1's tests pass; every `test_closet_*` file green; ruff format, ruff check and
pyright clean.

Ship notes: no migration.

## Second opinion

Plan gate · Gemini (Antigravity `agy`) · conversation `a6f7b51e-95b1-4b04-9074-c9fb7cea25aa` ·
verdict **fix first**. No denied actions.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `wore_lock(day)` from the override routes can evict a lock mid-handoff (`release()` clears `locked()` before the waiter runs), breaking mutual exclusion | Critical | **accepted:** confirmed in CPython's `Lock.release`; `wore_lock` is now refcounted |
| 2 | Test 1's `all(...)` would fail on fixed code: `follow_on` reads later rows plain after the commit | Critical | **accepted:** the test checks the swap's own (first) read; already so in the draft |
| 3 | `make_week` and `get_today` also write rows a wore can race; out-of-scope note was wrong | Important | **accepted:** note corrected, filed as #1123 (not in this PR: separate paths, own tests) |
| 4 | Test 2 used a fixed sleep and only covered swap-first | Important | **accepted in part:** waits on `pg_stat_activity` lock wait or wore done, asserts both codes. Wore-first is the existing sequential "swap on a worn day is 409" path, now read under the lock; no hook exists to pause wore between its lock and commit, so no new test |
| 5 | Holding `job_lock` while waiting on `wore_lock` makes the planner 409 needlessly | Important | **accepted:** `wore_lock` first, `job_lock` checked before and after the wait, never held while waiting |
| 6 | Lock wrapper duplicated in both routes; `DELETE`'s 409 test proved nothing without a seeded override; test 5 only covered `PUT` | Important | **accepted:** locks moved into `_set_override`; `DELETE` tests seed an override; test 5 parametrized |
| 7 | `PATCH /profile` changes `effective()`'s inputs without these locks | Minor | **noted:** listed in #1123 and Out of scope |

## Finish review

- **Whole-branch review (opus):** approve with minor. Verified no wait-for cycle, refcount safe
  under cancellation and exceptions, the 7 new cases fail on `origin/main`'s routes, 5 clean runs
  under `-n 4`. Minor 1 (the comment in `wore` should say the override routes take its lock):
  **fixed**. Minor 2 (the worn 409 is raised before the session rolls back, so the row lock
  outlives the asyncio locks by a moment): **noted**, same as `pin_plan` and `swap_plan`.
- **`/code-review medium`:** no correctness bug. Nits: the 409 during a planning run (the Week
  page's `refuse()` shows the detail, and its follow-up re-plan already 409s then: no change);
  swap holds the row lock across its in-memory work (design choice, no slow call); the
  lock-wait probe matched any lock wait (**fixed**: it now matches an `outfit_plans ... FOR
  UPDATE` query). Two pre-existing items are #1123.
- **`/security-review`:** not run. The diff adds no input, auth, query or data surface; it
  narrows concurrency on existing admin-only routes.
- **Gemini final:** not run (not B-tier: 2 code files, no auth, secrets, infra or deploy change).
