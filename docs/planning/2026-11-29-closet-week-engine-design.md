---
type: design
status: done
kind: architectural (data model) + feature
mode: auto
---

# Closet picker: week plan engine and planning queue (#557, #558)

Stories S13 and S14 of epic #539. Parent plan:
`2026-11-20-closet-picker-week-design.md` (rows "Where planned days live" and
"Queue shape"). The repo is public: no garment names here, in tests or in issues.

## Problem

- **#557.** A week projected today would pick the same top every day. The repeat
  rules read `wears` only (`load_pieces`, `closet_today_routes.py:212-248`;
  `closet.worn_recently`, `closet.py:431-436`), so day 3 cannot see what day 2 was
  planned to be. The occasion comes only from the weekly pattern
  (`defaults_for`, `closet_today_routes.py:383-391`), with no way to say "this
  Thursday is a WFH day". Plans have no state, so nothing separates "the app may
  change this" from "I confirmed this".
- **#558.** Planning has no queue. `make_plan` calls the model inside the request.
  A failed call stores the template plan with a note, and nothing retries it. The
  nightly step has 300 s (`nightly.yml:191`, `curl -m 300`) and stops starting
  `rank()` after 200 s (`JOB_MODEL_BUDGET_S`, checked once before a rank,
  `closet_today_routes.py:536-541`). One `rank()` can make two `complete_json`
  calls (photo, then text-only retry), and each can run to about 150 s
  (`llm.TOTAL_BUDGET_SECONDS`). So a rank that starts at 199 s can end near 500 s,
  well past the workflow's limit. This is read from the code, not measured.

## Scope

In:
- **#557:** plan state; per-date overrides; `make_week` (rule picks only, in date
  order, each planned day counted as worn for the days after it); re-plan from a
  day; pin and unpin; a Wore marks the day's plan worn. Admin API only.
- **#558:** queue columns and a plan budget; drain from the nightly job and from
  a button route; three strikes; a per-call deadline so the nightly step cannot
  overrun; Today shows a plan that waits on the model as waiting (one line of
  text).

Out: the week page (#562, #563), the week call itself and the baseline job
(#556, #560), the judgement model order (#559), weather re-plans (#561), the
redo button (#563), the `plan_day` setting (#560).

## Prior art (researcher, 2026-11-29)

| Need | Already in the repo | Path |
|---|---|---|
| One plan per day, occasion and bike | `outfit_plans`, PK `(day, occasion, bike)`, JSONB `body` | `models.py:1176-1188`, migration `0014` |
| The day's default occasion and bike | `defaults_for(profile, day)` | `closet_today_routes.py:383-391` |
| No-model picks | `closet.template` | `closet.py:590-636` |
| A queue with a budget and three strikes | the tag queue: `tag_attempts`, `tag_budget`, `_run`, `_strike`, a per-run `sent` set | `closet_routes.py:996-1071`, `1381-1452`; `closet_tag.MAX_ATTEMPTS` |
| A job summary for the Jobs page | `plan.last_run` in `closet_settings` | `closet_today_routes.py:115`, `1186` |
| A per-call time limit | `GeminiProvider.complete_json(budget_seconds=)` and the Anthropic `timeout=`; `ChainedProvider.complete_json` takes neither | `llm.py:491-509`, `827-860` |
| Feedback per day | `feedback_in_force(session, day, occasion)` | `closet_today_routes.py:311-341` |

Learnings that bind: piece feedback is its own table and a lock beats it
(2026-11-24); three strikes in one night was a bug, fixed with a per-run `sent`
set (2026-11-25); the migration head is pinned in `test_schema_check.py`
(2026-11-14); migrations are additive only (`backend/migrations/README.md`).

No library or platform service helps here. This is app logic over one Postgres
database. A job queue product (RQ, Celery, a hosted queue) would add a worker
process the free Render plan does not run, and a second always-on service.

## Solution

```mermaid
flowchart TD
  subgraph Day[one day, in order]
    E["effective(day): override, else weekly pattern"] --> K{"stored row for (day, occasion, bike)"}
    K -- pinned or worn --> KEEP[keep it; note if it now breaks a repeat rule]
    K -- projected or none --> PICK[rule picks: template over wears + days already planned in this run]
    PICK --> STORE[store: state projected, queue_state waiting]
  end
  KEEP --> PROJ[add its pieces to the run's projection]
  STORE --> PROJ
  PROJ --> Day
  Q[nightly job or button] --> DRAIN["drain waiting rows by day, attempts < 3, a deadline per call"]
  DRAIN -- answer --> OK[re-store with the model's picks; queue_state none]
  DRAIN -- failure --> STRIKE[attempts + 1, note; failed at 3]
```

### #557: the engine

- **State.** `outfit_plans.state` (enum `outfit_plan_state`: `projected`, `pinned`,
  `worn`; NOT NULL, server default `projected`). Existing rows become `projected`,
  which is what they are.
- **Which row is the day's plan.** The row whose `(occasion, bike)` is the day's
  effective pair. Other rows for that day are chip plans (Today's occasion chips)
  and keep working as they do now. Pin and the week engine act only on the
  effective row.
- **Overrides.** New table `closet_day_overrides`: `day` Date PK, `occasion`
  String(20) NULL, `bike` Boolean NULL, `updated_at`. NULL in a field means "use
  the weekly pattern". `effective(profile, override, day)` replaces direct
  `defaults_for` calls in `get_today`, `replan` and `_plan_tomorrow`.
  Routes: `GET /api/closet/days?from=&to=`, `PUT /api/closet/days/{day}`,
  `DELETE /api/closet/days/{day}`. Today and up to 14 days ahead; past days 422.
- **Projection.** `make_plan` gains `projected: Projection | None`, a small
  in-memory record of the days already planned in this run (day, garment ids,
  outfit key). `load_pieces` treats a projected day as a wear for `last_worn` and
  `wears_30`, and `recent_keys` includes the projected outfit keys. A projected
  day never writes `wears`.
- **Rule picks only.** `make_plan` gains `use_model: bool = True`. The week engine
  passes `False`: `rank()` is not called, `ranked_by` is `template`, and the
  row is stored with `queue_state = waiting` (#558) so the queue ranks it later.
- **`make_week(session, start, days)`** plans `start .. start + days - 1`
  (1 to 7 days) in order. A pinned or worn row is kept and added to the
  projection. When a kept day now repeats a top inside `repeat_top_days`, or an
  outfit inside `repeat_outfit_weeks`, of an earlier day in the run, its body gets
  `notes: ["Repeats the top from <weekday>"]` and its picks do not change.
- **Re-plan from a day.** `POST /api/closet/week/plan {start, days}` is the only
  entry point. A change to day N is a call with `start = N + 1`; earlier days
  are read back from storage into the projection first, so they count as worn.
- **Pin.** `POST /api/closet/plans/{day}/pin {pinned: bool}` on the effective row;
  404 if there is none. Unpin sets `projected`.
- **Worn.** `POST /wore` sets the effective row's `state = worn` in the same
  transaction. A worn row is never re-planned.

### #558: the queue

- **Columns.** `outfit_plans.queue_state` (enum `outfit_plan_queue`: `none`,
  `waiting`, `running`, `failed`; NOT NULL, default `none`),
  `queue_attempts` SmallInteger NOT NULL default 0, `queue_note` Text NULL.
  `closet_profile.plan_budget` SmallInteger NOT NULL default 4 (model calls per
  drain; 0 to 20 on `PATCH /profile`).
- **What waits.** A row stored without a model answer, for today or a later day,
  that is not pinned or worn: the week engine's rows, and a day-plan whose
  `rank()` failed or was skipped for time. A model answer sets `none`.
- **Drain.** `_drain(session, budget, deadline)` follows the tag queue's `_run`:
  rows `waiting` and `attempts < 3`, by day ascending, one model call each, a
  per-run `sent` set so no row is tried twice in one night. A row starting
  `running` is reset to `waiting` first (a crashed run). Success re-stores the
  plan with the model's picks. A failure adds a strike and the note; the third
  strike sets `failed`. A spent deadline or no provider stops the run and is not
  a strike.
- **Callers.** The nightly plan step drains after tomorrow's plans, with
  `profile.plan_budget`. The button, `POST /api/closet/plans/queue/run`, drains
  one call under the existing `run_lock` (409 while locked). The nightly route is
  already in `JOB_ROUTES`; the button is admin only and joins nothing.
- **Deadline.** `ChainedProvider.complete_json` gains an optional
  `budget_seconds`, split as now (Gemini first, the Anthropic reserve after) but
  capped by it. `rank()` takes a monotonic `deadline` instead of the
  `budget["started"]` check: it passes `deadline - now` to each call, and skips a
  call when less than `MIN_CALL_SECONDS` (20) is left. The nightly deadline is
  `started + 270` s, so the step ends before `curl -m 300` with room to write the
  summary. `JOB_MODEL_BUDGET_S` goes.
- **Summary.** `plan.last_run` gains `queue: {ranked, struck, failed, waiting}`.
  The Jobs page row reads the same key; its note adds "N plans waiting" when
  `waiting > 0`.
- **Today.** `GET /today` returns `queue_state` and `queue_note`. A waiting plan
  keeps its picks on screen with one line: "Waiting for the model. It tries again
  tonight." A failed one: "The model could not rank this after three tries." Copy
  in `frontend/src/content/closet.js` (or the Today content module in use).

### Architecture decision

Options:
- **A. Columns on `outfit_plans` plus one overrides table.** State and queue live
  on the plan row they describe; the effective row is found from the pattern and
  the override.
- **B. A new `week_plans` table keyed by day alone**, pointing at an
  `outfit_plans` row, with state and queue columns there.
- **C. Re-key `outfit_plans` by day alone.** Rewrites the primary key and drops
  chip plans: a destructive migration (always-stop). Rejected.

Chosen: **A**, because it is what the parent plan decided ("No projection table";
"Columns on `outfit_plans`"), every reader already loads the row by
`(day, occasion, bike)`, and the queue mirrors the tag queue's columns on the
thing being queued.

Gives up: a single "the plan for Thursday" row. Finding it takes the override
and the pattern, so `effective()` must be the only way any code picks the row.
A pin on a chip row is not possible (by design).

Hard to undo: two enum types and a table. All additive; the downgrade drops them.
No data is rewritten: existing rows take the defaults.

Sources: `backend/models.py:1176-1240`, `backend/closet_today_routes.py` (lines
above), `backend/closet_routes.py:996-1071`, `1381-1500`, `backend/llm.py:491-509`,
`827-860`, `.github/workflows/nightly.yml:187-191`, parent plan rows "Where
planned days live" and "Queue shape".

## Decisions (open for Joey's OK)

1. **Two PRs, in order.** PR 1 is #557 (migration `0034`). PR 2 is #558
   (migration `0035`), branched after PR 1 merges, since the queue reads state.
2. **A call error is a strike** (quota, timeout, unreadable answer), unlike the
   comic tag job, where a model error stops the run and is never a strike. Why:
   the story asks for "a failed call is retried the next run; the third failure
   stops retrying". The run still stops on the first quota error, so one bad
   night costs one strike on one row, not one on every row.
3. **Overrides reach 14 days ahead**, twice the 7-day feedback window, so the
   next week can be set up on a Sunday.
4. **`plan_budget` defaults to 4** calls a night. That is the free-tier share
   left after the existing nightly calls (the tag queue's default is 5). #556
   measures the real numbers.
5. **No changelog entry for PR 1** (API only, nothing a visitor or the owner
   sees). PR 2 adds one "Behind the scenes" line, as the earlier picker PRs did.

## Smoke check

`scripts/smoke.sh` pins no closet route or title; nothing to update. The
deploy's smoke covers the API boot (schema check at `0034` / `0035`).

## Open questions

- None blocking. #556 may change the plan budget and the deadline.

## Plan

`Model:` Sonnet for every task. Targeted tests per task; CI runs the full suite.

### PR 1: #557, branch `557-closet-week-engine`

#### Task 1: Migration `0034` and models

`outfit_plan_state` enum and
   `outfit_plans.state`; `closet_day_overrides`; models in `models.py`. Bump the
   head pin in `tests/test_schema_check.py` to `0034`.
   Tests: `test_migrations.py` (up, down, up), `test_schema_check.py`,
   `test_closet_models.py` (defaults; an existing row reads `projected`).
#### Task 2: Effective day and overrides

`effective()` beside `defaults_for`; switch
   `get_today`, `replan` and `_plan_tomorrow` to it; the three `/days` routes.
   Acceptance: an override changes Today's default chip; NULL fields fall back;
   a past day or a day beyond 14 is a 422; unknown occasion 422.
   Tests: new `tests/test_closet_week.py`.
#### Task 3: Projection and `use_model`

`Projection` type; `load_pieces` and
   `recent_keys` read it; `make_plan(projected=, use_model=)`.
   Acceptance: with `use_model=False` no provider is built; a projected day
   counts for `worn_recently`; no `wears` row is written.
   Tests: `test_closet_week.py`; existing `test_closet_today.py` stays green.
#### Task 4: `make_week`, the week route and pin

Acceptance: seven days do not repeat
   a top when the pool allows (synthetic fixture with 8 tops); a pinned day is
   kept and counts as worn for later days; a pinned day that now repeats gets the
   note and keeps its picks; `start = N + 1` re-plans only later unpinned days;
   pin on a missing row is 404; feedback for a day is respected on that day.
   Tests: `test_closet_week.py`.
#### Task 5: Wore marks worn

Acceptance: `POST /wore` sets the effective row `worn`;
   `make_week` never changes a worn row. Tests: `test_closet_week.py`,
   `test_closet_today.py`.
#### Task 6: Docs

`backend/CLAUDE.md` Closet section: state, overrides, `effective()`
   as the only way to pick the day's row, `make_week`. The module docstring at
   the top of `closet_today_routes.py`. This doc's status to done in PR 2.

### PR 2: #558, branch `558-closet-plan-queue`

#### Task 7: Migration `0035` and models

Queue enum and columns, `plan_budget`. Head pin
   to `0035`. Tests as task 1.
#### Task 8: Deadline

`ChainedProvider.complete_json(budget_seconds=)`; `rank(deadline=)`;
   `MIN_CALL_SECONDS`; remove `JOB_MODEL_BUDGET_S`.
   Acceptance: with a fake clock, a call never gets more than `deadline - now`;
   a call is skipped under 20 s left; the nightly deadline is 270 s.
   Tests: `test_llm.py`, `test_closet_today.py`.
#### Task 9: Enqueue and drain

What waits (above); `_drain`; the nightly step and the
   button; `plan.last_run.queue`.
   Acceptance: a failed call is retried the next run; the third failure sets
   `failed` and says so; a row is tried once per run; a quota error stops the
   run; a pinned or worn row never queues; a crashed `running` row resets.
   Tests: new `tests/test_closet_plan_queue.py`.
#### Task 10: Today and the Jobs row

`GET /today` fields; the waiting and failed lines
    on `AdminClosetToday.jsx` (copy in `content/`); the Jobs note.
    Acceptance: component test for both lines; nightly.test.js for the note.
    Tests: `AdminClosetToday.test.jsx`, `lib/nightly.test.js`.
#### Task 11: Docs and changelog

`backend/CLAUDE.md` (queue, deadline, budget);
    `frontend/changelog.md` "Behind the scenes" line; status `done` here.

Ship notes: two additive migrations (`0034`, `0035`), one per PR, each rehearsed
by `neon-rehearsal` and applied by the Deploy API workflow on merge. No env vars,
no production settings. `outfit_plans` keeps every row.

## Outcome (2026-11-29)

PR 1 (#660) merged as 1e5ce981. PR 2 is branch `558-closet-plan-queue`.
Deviations from the plan:

- The quota-strike rule was reversed in the final fix wave (it revises Decision 2):
  an outage (quota, rate limit, overload, 5xx, timeout including the run deadline,
  unreachable) stops the run with no strike and leaves the row waiting; only an
  unusable answer or another non-transient error is a strike. The third strike's
  note is the cause alone.
- "Try now" on Today's waiting line runs the button (`POST /plans/queue/run`).
- The nightly drain starts at tomorrow; the button keeps today.
- Migration 0035 has no data backfill: pre-0035 template rows join the queue when
  next stored (rewriting rows in a migration is an always-stop).
- The drain respects the Build-around lock and the look-ahead (`reserved`).
- `asyncio.wait_for` was added around each call, since provider timeouts are per phase.
- `AnthropicProvider` takes `budget_seconds` too, not only `ChainedProvider`.
- The drain is skipped after a failed nightly (`queue.skipped`).
- `store(auto=)` protects pinned and worn rows (from PR 1's fix wave).
- The look-ahead (`reserved` tops for later pinned days) was added in PR 1.
