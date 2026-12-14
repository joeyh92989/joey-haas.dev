---
type: design
status: active
issue: 1123
epic: 539
kind: fix
mode: auto
---

# Closet: Today's unpin path spares a concurrent Wore this (#1123)

## Problem

#1123 names three write paths that can undo a `POST /api/closet/wore` running at the same
time. `wore` runs under `wore_lock(day)` and locks today's effective plan row `FOR UPDATE`.

1. **`make_week`** rewrote or deleted rows it read plainly. **Already closed by #982**
   (PR #1128, fbc24798): the week planner re-reads each row locked before a rewrite or delete
   (`_rewrite`, `_delete_locked`), and `store(skip_worn=True)` leaves a row worn since the
   snapshot alone. Its tests are in `tests/test_closet_snapshot.py`. This PR changes nothing
   there.
2. **`get_today`'s unpin path** (`GET /api/closet/today`). A pinned row that names an
   inactive or washing piece is unpinned and planned again. `get_today` takes no lock, and
   the model call (or the rules plan) runs between the read and the write. Two writes follow,
   and neither expects a row that went `WORN` in that window:
   - **A new lead:** `store(session, plan, auto=False)`. `auto=False` is what lets it replace
     its own pin, but on a worn row it also replaces the worn record's body (keeping only
     `worn_garments`). Wore first and Today second would have served the worn row untouched
     (`kept`), so this outcome matches neither order.
   - **No new lead:** `UPDATE outfit_plans SET state = 'projected' WHERE day, occasion, bike`
     has no state guard, so a worn row flips to projected and the following
     `DELETE … WHERE state = 'projected'` deletes the day's wear record.
3. **`PATCH /api/closet/profile`** changes `weekly_occasions` / `weekly_bike` (inputs to
   `effective()`) without `job_lock` or `wore_lock`.

## Scope

- In: `get_today`'s two writes (item 2) and their tests, plus a ruling on item 3.
- Out: `make_week` (done in #982); `POST /plan` (explicit re-plan), whose store of a worn
  row keeping `worn_garments` is the documented rule and matches wore-then-replan; the
  fit-check files and `backend/CLAUDE.md`, which lane I (#1127) owns right now.

## Solution

All changes are in `backend/closet_today_routes.py`, inside `get_today`.

- **New lead:** `store(session, plan, auto=not unpinned, skip_worn=unpinned)`. A row that
  went worn is left alone (`store` commits and returns None), and the existing "not written"
  branch re-reads the row with `populate_existing` and serves its body. With `auto=True` the
  worn row was already skipped, so the flag matters only on the unpin path.
- **No new lead:** the unpin `UPDATE` gains `OutfitPlan.state == OutfitPlanState.PINNED`.
  A worn row stays worn, and the projected-only `DELETE` cannot touch it. After the commit,
  if a row is still stored under the key (it went worn, or was pinned again), Today serves
  its body with `stale = False`, as the `kept` branch would have. Otherwise it answers "no
  plan", as now.

### PATCH /profile: no lock (ruling)

`PATCH /profile` writes one row, `closet_profile`. It never reads or writes `outfit_plans`
and unpins nothing, unlike the day override routes, which unpin the old key's pinned row and
refuse a key change on a worn day (#1027). Every reader of the weekly pattern reads it once
per request: `wore` once, `get_today` once, a week run once (the #982 snapshot). So any
interleaving gives the same result as running the PATCH just before or just after the
reader:

- Wore reads P1, then the PATCH commits P2, then wore marks the P1-key row worn. That is
  exactly wore-then-PATCH.
- A week run reads P1, then the PATCH lands mid-run. That is exactly run-then-PATCH: the run
  plans with P1, and the next run uses P2.

No state is reachable that a sequential order cannot produce, so a lock would buy nothing.
It would also mean sharing `job_lock` and `wore_lock` across two router factories
(`closet_routes`, `closet_today_routes`) through `main.py`. The behaviour that does exist,
where a weekly change after today's wore leaves the worn row under the old key, is not a race
and is the same as on main. A change that makes PATCH /profile refuse when today is worn
would be a feature, not this bug, so it is not filed here.

## Decisions and tradeoffs

| Decision | Why | Cost if wrong |
|---|---|---|
| Use `skip_worn`, not a new lock in `get_today` | Today is a read route and the model call can take seconds. A lock would stall Wore this behind it. `store` already locks the row before writing. | None: `skip_worn` was built for this window (#982) |
| Serve the worn row after a skipped write | Same answer as wore-then-Today (`kept`) | The visitor sees the worn outfit, not a fresh plan, which is the right answer |
| No lock on PATCH /profile | It is linearizable (see above) | Low: a later feature can add a worn-day refusal |
| Re-pin during the model call | `store(auto=False, skip_worn=True)` still resets a pin made in that window. Pinning goes through `pin_plan` / `swap_plan` under `job_lock`, and a pin landing during Today's own unpin is a much narrower case than a wear. The owner can pin again. | Noted, out of #1123's scope (wear records only) |

## Tests (TDD, fail first)

New tests go in `backend/tests/test_closet_backend_sweep.py`, next to the #1026 / #1027
probes. Each test pauses `get_today` inside its plan by monkeypatching the module-level
`closet_today_routes.load_pieces` (`make_plan`'s first query). It pauses on the first call
only, after the stale check, which uses no `load_pieces`. While paused, it runs a Wore this
to completion, then releases.

1. `test_a_wore_during_todays_unpin_replan_is_kept`: plan today, pin it, pack the pinned
   lead's top (unpinned = True). Pause in the re-plan and wear another active top. After the
   release, the row is `WORN`, its `lead` is the pinned lead (body not replaced) and
   `worn_garments` is the wore's. Today serves the worn body. On main this fails: the body is
   replaced.
2. `test_a_wore_during_todays_unpin_with_no_lead_is_kept`: same setup, but while paused,
   after the wore, pack every garment so the re-plan finds no lead. The row must still exist,
   `WORN`, with the wore's `worn_garments`. On main this fails: the row is deleted.
3. Regression: `test_a_pinned_row_with_dead_pieces_and_no_new_lead_is_unpinned_first`
   (test_closet_week.py) still passes, which checks the guard does not stop the normal unpin
   and delete.

## Smoke check

None changes: no public route, title or header moves.

## Plan

One task, sonnet implementer, TDD:

1. Add the two failing tests, run them and confirm they fail for the stated reason.
2. Make the two `get_today` changes and update its docstring and comment.
3. Gates from `backend/` with the venv: `ruff format --check`, `ruff check`, `pyright` (0
   errors), `pytest -n 3 tests/test_closet_*.py`. Then `python3 scripts/docs-index.py check`
   at the root.
4. The changelog is not touched: no visible feature.
