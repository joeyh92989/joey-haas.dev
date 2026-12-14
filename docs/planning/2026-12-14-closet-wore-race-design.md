---
type: design
status: done
issue: 1123
pr: 1130
epic: 539
kind: fix
mode: auto
---

# Closet: Today, the queue drain and the weekly job spare a concurrent Wore this (#1123)

## Problem

#1123 names three write paths that can undo a `POST /api/closet/wore` running at the same
time. `wore` runs under `wore_lock(day)` and locks today's effective plan row `FOR UPDATE`.

1. **`make_week`** rewrote or deleted rows it had read plainly. **Mostly closed by #982**
   (PR #1128, fbc24798): the week planner re-reads each row locked before a rewrite or delete
   (`_rewrite`, `_delete_locked`), and `store(skip_worn=True)` leaves alone a row that was worn
   after the snapshot. One gap is left in the response, not the data. When `_delete_locked`
   spares a row worn after the snapshot, `make_week` still reports that day as
   `projected` with no lead.
2. **`get_today`'s unpin path** (`GET /api/closet/today`). A pinned row that names an
   inactive or washing piece is unpinned and planned again. `get_today` takes no lock, and
   the plan runs between the read and the write. Neither of the two writes that follow
   expects a row that went `WORN` in between:
   - **A new lead:** `store(session, plan, auto=False)`. `auto=False` is what lets it replace
     its own pin, but on a worn row it also replaces the worn record's body, keeping only
     `worn_garments`. If the wore ran first and Today second, Today would have served the
     worn row untouched (`kept`). So this outcome matches neither order.
   - **No new lead:** `UPDATE outfit_plans SET state = 'projected' WHERE day, occasion, bike`
     has no state guard. A worn row flips to projected, and the
     `DELETE … WHERE state = 'projected'` that follows deletes the day's wear record.
3. **`PATCH /api/closet/profile`** changes `weekly_occasions` / `weekly_bike` (inputs to
   `effective()`) without `job_lock` or `wore_lock`.

The Gemini plan gate found two more, in the same file:

4. **`_drain`** (`POST /plans/queue/run`, which can rank today; runs under `job_lock`, not
   `wore_lock`). After the model call it reads the row with `session.get` plus `refresh`,
   with no lock, then writes the queue fields. A wore that commits between that read and
   the commit leaves a worn row marked `waiting` or `failed` with a strike. Only the queue
   columns are written, so the body and state survive.
5. **`_plan_week`** (the nightly week job) reads the profile once (P1), then `make_week`'s
   snapshot loads it again (P2). The week's keys come from P2, but `_rank_days` and the
   closing `_weather_check` are handed the P1 dict. If a weekly-pattern PATCH lands between
   the two reads, the day is still asked of the model, but `_current` under P1 counts its P2
   key "changed" and the answer is not stored (the run's note says a day "was pinned or worn
   during the call"). It stays rule-planned and queued: nothing is lost, but no sequential
   order produces that run. (Corrected during execution: the plan first said the day was
   dropped from the call.)

## Scope

- In: items 1 (the response gap), 2, 4 and 5, their tests, and a ruling on item 3.
- Out, with a reason:
  - **`follow_on` without a snapshot** (the `row.body = body` write and
    `store(skip_worn=False)`) and **`_weather_check`'s projected-note strip** (`row.body = …`
    with no lock). Both act only on days after today: `follow_on` re-plans days after a
    changed day, which is today or later, and `_weather_check` starts at tomorrow. A wore
    only ever writes today's row, so these two can race it only across midnight. They are
    noted in the PR, not changed.
  - **`store()`'s `auto` early return keeps its row lock** until the caller's next commit.
    This was on main before #982 and was rejected there as pre-existing. Its callers commit
    soon after, and it is not a wore race.
  - **`POST /plan`** (the explicit re-plan) stores over a worn row and keeps
    `worn_garments`. That is the documented rule, and the result matches wore-then-replan.
  - The fit-check files and `backend/CLAUDE.md`, which lane I (#1127) owns.

## Solution

All code changes are in `backend/closet_today_routes.py`.

- **`store()`**: with `skip_worn`, the upsert's `ON CONFLICT DO UPDATE` also gets
  `WHERE outfit_plans.state != 'worn'`. The case it covers: no row existed at the locked
  read, then another request inserted one and a wore marked it worn before this `INSERT`.
  Without the guard the conflict branch would overwrite that worn row, because the
  `worn_garments` carry-over only runs when the locked read found a row. With the guard,
  `RETURNING` gives nothing and `store` returns None, which `skip_worn` callers already
  handle. The docstring changes from "`skip_worn` is for the week planner" to name both
  callers.
- **`get_today`, new lead**:
  `store(session, plan, auto=not unpinned, skip_worn=unpinned)`. A row that went worn is
  left alone, and the existing "not written" branch re-reads it with `populate_existing` and
  serves its body. With `auto=True` a worn row was already skipped, so the new flag only
  matters on the unpin path.
- **`get_today`, no new lead** (the whole `elif stale:` branch, unpinned or not): one
  statement,
  `DELETE … WHERE day, occasion, bike AND state IN ('projected', 'pinned')` when `unpinned`,
  or `state = 'projected'` when not, then commit. This replaces the unguarded `UPDATE` and
  the projected-only `DELETE`. If it deleted nothing (`rowcount == 0`), re-read the key with
  `populate_existing=True`. If a row is there (worn in the meantime, or a projected row
  pinned in the meantime), serve its body with `planned_just_now=False`, as the `kept` branch
  would. Otherwise answer "no plan" as now.
  - One case the guard cannot tell apart: an unpinned row that the owner pins again while
    the plan runs is still deleted, as on main. A pin is the owner's own action and can be
    redone; a wear record cannot.
- **`_drain`**: the read after the model call becomes
  `session.get(..., with_for_update=True, populate_existing=True)`, replacing `get` plus
  `refresh`. A row worn during the call is seen as worn, so its queue goes to `none` with
  no strike (the existing `state != PROJECTED` branch).
- **`_plan_week`**: after `make_week`, re-read `profile = profile_out(await
  load_profile(session))` before `_rank_days` and the closing `_weather_check`.
  - The snapshot loaded the profile with `populate_existing`, so the identity map holds the
    same P2 the week was planned from, and the plain re-read returns it with no query.
  - The run then uses one profile from end to end. A PATCH after the snapshot is the
    run-then-PATCH order.
- **`make_week`'s delete branch**: `_delete_locked` returns the row it kept (or None). When
  it kept one, `make_week` reports that row's state, body and notes, and a worn day goes into
  `history`, as the `store`-returned-None branch already does.

### PATCH /profile: no lock (ruling, narrowed)

`PATCH /profile` writes one row, `closet_profile`. It never reads or writes `outfit_plans`
and unpins nothing, unlike the day override routes. Those unpin the old key's pinned row and
refuse a key change on a worn day (#1027). Once item 5 is fixed, every reader that acts on
the weekly pattern reads it once per request, as far as that request's writes go:

- `wore` reads it once.
- `get_today` reads it once to pick its key.
- A week run uses the snapshot's copy throughout.

So, for wore and PATCH: wore reads P1, the PATCH commits P2, then wore marks the P1-key row
worn. That is exactly wore-then-PATCH. For a run and PATCH: a PATCH after the snapshot is
run-then-PATCH.

A lock would also mean sharing `job_lock` and `wore_lock` between two router factories
(`closet_routes` and `closet_today_routes`) through `main.py`.

What remains is not a race. A weekly change made after today's wore leaves the worn row
under the old key, the same as on main. Making PATCH /profile refuse that case would be a
feature, not this bug.

There is also a first-save edge case: before the profile row exists, `get_today` can see
the defaults for its key and a new profile inside the plan. It only happens when the very
first profile save lands while Today is open, it produces a default-week plan, and it is
not addressed.

## Decisions and tradeoffs

| Decision | Why | Cost if wrong |
|---|---|---|
| `skip_worn`, not a new lock, in `get_today` | Today is a read route and its plan can take seconds; a lock would stall Wore this behind it. `store` already locks the row before it writes. | None: `skip_worn` was built for this window (#982) |
| Serve the surviving row after a declined write | Same answer as wore-then-Today (`kept`) | Today shows the worn outfit, which is the right answer |
| One guarded `DELETE` in place of `UPDATE` + `DELETE` | One round trip; the state guard is in the same statement | None: same rows deleted as before, minus worn ones |
| No lock on PATCH /profile | Linearizable once `_plan_week` is fixed | Low: a later feature can add a worn-day refusal |
| Midnight-only races noted, not fixed | Scope: a wore writes only today | A wore at 23:59 during a nightly run could lose notes (`_weather_check`); file it if it ever shows |

## Tests (TDD: each fails first, for the stated reason)

These go in `backend/tests/test_closet_backend_sweep.py`, next to the #1026 / #1027 probes.

The `get_today` tests pause inside the plan by monkeypatching the module-level
`closet_today_routes.load_pieces`. It pauses on the first call only, which is inside
`make_plan`, after the stale check: the check's helpers call no `load_pieces`. While paused,
the test runs a Wore this to completion, then releases.

1. `test_a_wore_during_todays_unpin_replan_is_kept`:
   - Setup: plan today, pin it, pack the pinned lead's top (so `unpinned` is true).
   - While paused: wear an outfit built from another active top (not `_wore_body`, whose
     `top 0` may be the packed one).
   - After the release: the row is `WORN`, its `lead` is the pinned lead (body not
     replaced), and `worn_garments` is the wore's. Today's response has `plan` equal to the
     row's body and `planned_just_now` false.
   - On main: fails, because the body is replaced.
2. `test_a_wore_during_todays_unpin_with_no_lead_is_kept`:
   - Setup: the same.
   - While paused: after the wore, pack every garment so the plan finds no lead.
   - After the release: the row still exists, `WORN`, with the wore's `worn_garments`, and
     the response asserts the same as test 1.
   - On main: fails, because the row is deleted.
3. `test_a_wore_during_a_queue_call_earns_no_strike`:
   - Setup: today queued (`waiting`, rules plan), a provider whose call pauses.
   - While paused: run a wore.
   - After the release: the row is `WORN` with `queue_state` `none` and no attempt added.
   - On main: fails, because the worn row is struck.
   - Pause point: the drain's model call; the implementer uses the existing queue tests'
     provider fakes.
4. `test_a_weekly_change_during_the_week_job_does_not_drop_days_from_the_call`:
   - Setup: pause the week job between its profile read and `make_week`'s snapshot by
     monkeypatching `closet_snapshot.load_snapshot`. While paused, PATCH a day's
     `weekly_occasions`.
   - After the release: that day is in the model call's days, not dropped as changed.
   - On main: fails.
   - This test confirms item 5. If it cannot fail on main, stop and report rather than fix
     blind.
5. `test_make_week_reports_a_row_worn_while_its_delete_was_declined`: in
   `tests/test_closet_snapshot.py`, alongside the #982 race tests.
6. `store`'s conflict guard: a direct test that `store(..., skip_worn=True)` returns None
   and leaves the row alone when the conflict target is worn. Make a worn row appear between
   the locked read and the insert by monkeypatching `session.get` for that one call, or by
   calling with a key whose row is inserted worn after the read. Pick the simpler.
- Regression: `test_a_pinned_row_with_dead_pieces_and_no_new_lead_is_unpinned_first` and
  `test_the_stale_delete_spares_a_worn_row` (test_closet_week.py) still pass.

## Smoke check

None changes: no public route, title or header moves.

## Plan

One task, sonnet implementer, TDD, in this order: tests 1-2 then `get_today`; test 6 then
`store`; test 3 then `_drain`; test 4 then `_plan_week`; test 5 then `make_week` and
`_delete_locked`. Then:

- Gates from `backend/` with the venv: `ruff format --check`, `ruff check`, `pyright` (0
  errors), `pytest -n 3 tests/test_closet_*.py`.
- `python3 scripts/docs-index.py check` at the root.
- No changelog entry: nothing visible changes.

## Second opinion

Plan gate: Gemini via Antigravity, conversation `e2a58440-ba69-4191-aa63-a1491db182b5`,
verdict **fix first**, 9 findings. No denied actions.

| # | Finding | Disposition |
|---|---|---|
| 1 | `store(skip_worn)`'s upsert is unguarded when the locked read found no row | **accepted**: `WHERE state != 'worn'` with `skip_worn` |
| 2 | The PATCH /profile ruling was wrong for `_plan_week` (P1 passed to `_rank_days`; keys from P2) | **accepted**: item 5, re-read after `make_week`; ruling narrowed. The first-save edge case is noted, not fixed |
| 3 | `_drain`, `follow_on` without a snapshot, and `_weather_check` write without a row lock | **accepted for `_drain`** (item 4). **Rejected for the other two**: they act only on days after today, so they can race a wore only across midnight. Noted in Scope |
| 4 | No-lead branch spec: `populate_existing`, the `planned_just_now` name, the re-pin claim, the whole `elif stale:` | **accepted**, all four |
| 5 | Test assertions on the response; `_wore_body`'s `top 0` may be packed; `load_pieces` is not the first query | **accepted** (assertions, payload, wording) |
| 6 | Fold `UPDATE` + `DELETE` into one guarded `DELETE` | **accepted** |
| 7 | `store`'s `auto` early return keeps the row lock | **rejected**: pre-existing, rejected in #982 too, and not a wore race |
| 8 | `make_week` reports a spared row as projected with no lead | **accepted** (item 1's gap) |
| 9 | `store()` docstring names only the week planner for `skip_worn` | **accepted** |

## Execution notes

- One sonnet implementer, TDD; every test failed first on the old code for the stated reason
  (failures in the task report).
- Test 3 does not use a real Wore this: a wore that commits during the model call is already
  seen by the old `get` + `refresh`, so it would pass on main. The real window is between the
  drain's post-call read and its commit; the test holds the row `FOR UPDATE` from a raw
  session, marks it worn and commits once the drain is blocked on that lock.
- Test 6 goes through `POST /week/plan` with `AsyncSession.get` patched for the one locked
  read, since `store` is a closure in the router factory.

## Finish review

- **Opus whole-branch review:** approve with minor. It reverted each fix in turn, and each
  test failed for its stated reason. No behaviour change outside the races, no row lock held
  across a model call, no deadlock cycle. Minors (fixed in the wave below): the week-job
  test's name and docstring, `cast` in place of a `type: ignore`. One left as is: a spared
  non-worn row missing from `history` (fixed anyway, by F3).
- **`/code-review high`:** nits only, plus one pre-existing finding.
  - Nits, all fixed in the wave: spared rows missing from `history` / `projection` (F3);
    `_drain`'s pre-call read unlocked (F4); `_plan_week` relying on the identity map (F1).
  - The `backend/CLAUDE.md` Closet snapshot note is stale. **Not edited here**: lane I owns
    that file during this run. Left as a follow-up.
  - Pre-existing: Today's unpin path deletes or resets a pin the owner makes during its
    plan. Already in Decisions above; a pin can be redone.
- **Gemini final review** (B-tier: data access and concurrency) · conversation in
  `final-1123.out` · verdict **fix first**, 9 findings. No denied actions.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `_plan_week`'s re-read relies on the identity map, which is wrong before the first profile save | Important | **accepted** (F1): `make_week` hands back the snapshot's profile through `used`; test with no profile row |
| 2 | Re-reads after `store` returned None lacked `populate_existing`; `assert` on a gone row | Important | **accepted** (F2) |
| 3 | A day worn or changed after the snapshot was not counted for later days in the run | Important | **accepted** (F3): `adopt()` adds it to `history` and `projection` |
| 4 | `_drain`'s pre-call read and its `RUNNING` claim were unlocked, so a worn row could cost a model call | Important | **accepted** (F4): locked read, rollback on each early `continue` |
| 5 | The queue test's lock waiter was unfiltered and did not watch the drain task | Important | **accepted** (F5) |
| 6 | Week-job test name and docstring stale | Minor | **accepted** (F6) |
| 7 | Paused windows not in `try/finally` | Minor | **accepted** (F7) |
| 8 | `_drain`'s branch after `store` failed is unreachable now | Minor | **accepted** as a comment (F8): kept as defensive |
| 9 | The store-guard test did not check the response | Minor | **accepted** (F9) |

- **Fix wave:** one commit. A scoped sonnet re-review found F1-F10 addressed and nothing
  new broken. Two minors are noted, not fixed; both are race-only, and the second is
  cosmetic:
  - The spared branch reports `_delete_locked`'s row while `adopt()` reads it again.
  - A gone row keeps the planned notes on a no-plan day.
- **`/security-review`:** not run. There is no input, auth, secret or deploy surface; the
  data-access change is covered above.
