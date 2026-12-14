---
type: design
status: done
pr: 804
kind: feature (backend + a small admin field)
mode: auto
---

# Closet picker S16: the weekly baseline job (#560)

Story of #539. Parent plan: `docs/planning/2026-11-20-closet-picker-week-design.md` (S16). Inputs: the S12
outcome (`docs/planning/2026-12-03-closet-week-call-spike-design.md`), the judgement order from #559
(`docs/planning/2026-12-10-closet-judgement-order-design.md`, PR #803) and the #560 comments.

## Problem

The week is planned with rule picks only (`make_week`, `closet_today_routes.py`), and model ranking reaches
it one day at a time through the queue drain on the nightly's small budget. The week should be planned the
night before the planning day, on a full model, in one call, with nobody waiting. `WEEK_START = 6` is a
hard constant waiting for a profile setting.

## Scope

In: the `plan_day` profile setting (migration 0037, the PATCH/GET fields, one select on the admin profile
page), the week call module (lifted from the spike probe), the nightly job route and step, the plan body's
"how it was picked" record, the Jobs page row, tests. Out: weather re-plans and forecast coverage (S17,
#561), the week page changes (S18), Today's single-day orders.

## Solution

```mermaid
flowchart TD
  N[nightly.yml: weather then closet-week, before closet-tag / closet-plan / intake] --> R[POST /api/closet/jobs/week]
  R -->|tomorrow is not plan_day| S[skip, status 'not tonight']
  R -->|tomorrow is plan_day| W[make_week start=plan day, 7 days, mode fill: rule picks, keeps pinned/worn]
  W --> P[week_prompt: unpinned days, each piece's photo once]
  P --> C[build_judgement_provider: one call, JUDGEMENT_PROFILE]
  C -->|answer| V[validate_week per day, dates matched by leading ISO date or position]
  V -->|valid day| M[store model plan: picked_by full, answered_by, planned_at]
  V -->|invalid day| Q[keep rule pick, stays queued for the drain]
  C -->|ModelUnavailable / outage| Q
```

- **`plan_day`**: `closet_profile.plan_day` SmallInteger NOT NULL, server default 6 (Python `weekday()`,
  Sunday = 6, matching today's `WEEK_START`). Bounds 0..6. Follows `plan_budget`'s path (model default,
  `profile_out`, `apply_profile_fields`, `ProfileFields`, `ProfileOut`). `WEEK_START` is replaced by the
  profile's value wherever the week span is computed. The admin closet profile page gets a "Plan the week on"
  select beside the plan budget.
- **Week call module** `backend/closet_week.py` (new; README line in `backend/README` or module docstring per
  standards): `week_prompt`, `week_schema` (no `pattern` on `date`: the schema reaches Gemini's `responseSchema` unchanged, never tried live, and a 400 would stop the judgement walk; the instructions say "YYYY-MM-DD only" and `validate_week` matches a leading ISO date or the position),
  `validate_week` (leading-ISO date match, per-day `closet_rank.validate` with the numbering translated) moved
  from `backend/scripts/closet_week_call_probe.py`, which then imports them. The week builder uses
  production's `make_week` output (stored rule picks and shortlists), not the probe's copy.
- **Job** `POST /api/closet/jobs/week` (added to `JOB_ROUTES` in `items.py`), under the closet job lock:
  acts only when `server_today() + 1 day` has weekday `plan_day`; plans seven days from that day. No DB
  transaction is held across the model call (`test_closet_no_transaction_across_model.py`'s rule). One call
  through `build_judgement_provider()` (no Haiku; own 242 s budget). Valid days are stored as model plans; a
  day that fails validation keeps its rule pick and stays `waiting` in the queue; the per-day fallback is the
  existing queue drain behind the same `store()` path. Pinned and worn days are never sent or changed.
- **How it was picked**: every stored plan body gets `picked_by` (`rules` | `quick` | `full`), and model plans
  `answered_by` (from `trace.answered_by`); `planned_at` is the when. `quick` = the single-day call (drain,
  Today), `full` = the week call.
- **Normals**: days beyond the forecast already carry `weather.forecast: false` from `read_weather`; the week
  call's prompt says so per day ("normals"), and the stored body keeps the flag. Forecast coverage itself is
  #561.
- **Status**: `week.last_run` in `STATUS_KEYS` (`closet_routes.py`) with `{ran_at, acted, days_full,
  days_rules, model, note}`, and a Jobs page row in `frontend/src/lib/adminJobs.js`. A night that is not the
  planning night writes `acted: false`, so "No run recorded" means the step did not run.
- **Nightly**: new `call closet-week 420 /api/closet/jobs/week` step. `weather` moves up with it to the top
  of the job, so the week call reads the night's forecast and runs before any step can spend
  `gemini-3.6-flash` (the #559 reserve-by-order decision).

## Decisions and tradeoffs (my calls, auto mode)

- **Plan from `make_week`'s rule week, then upgrade days.** The rule week already handles pinned/worn days,
  overrides and the repeat window; the model only re-ranks unpinned days. A failed call leaves exactly
  today's behaviour.
- **Weather moves to the top of the nightly.** It has no model calls and depends on nothing earlier; the week
  call needs the fresh forecast and needs to run first.
- **Body fields, not columns, for `picked_by` / `answered_by`.** Plan bodies already carry `ranked_by`,
  `model_note` and `photos`; nothing queries by model. No second migration.
- **Day matching**: by the pinned ISO pattern first, position as fallback when the count matches.

## Ship notes

- Migration **0037, additive** (one column with a server default). Rehearsed by `neon-rehearsal`; applied
  automatically by the Deploy API workflow.
- `nightly.yml` changes (step order + new step). The job token route list gains one route.
- Changelog: one Closet bullet.
- Smoke: no public route/title change. After the first planning night (Saturday night for Sunday), read the
  Jobs page row.

## Plan

1. **plan_day setting** — files: new `backend/migrations/versions/0037_closet_plan_day.py`,
   `backend/models.py`, `backend/closet_routes.py`, `backend/closet_schemas.py`,
   `backend/closet_today_routes.py` (replace `WEEK_START`), tests (`test_closet_week_read.py`'s
   `WEEK_START == 6` pin, profile tests), frontend `pages/AdminClosetProfile.jsx` + test,
   `content/adminCopy.js`. AC: default Sunday; PATCH accepts 0..6, rejects others (422); the week span follows
   it; migration upgrade/downgrade/upgrade passes (`tests/test_migrations.py`).
2. **Week call module** — files: new `backend/closet_week.py`, `backend/scripts/closet_week_call_probe.py`
   (imports), new `backend/tests/test_closet_week_call.py`, `backend/tests/test_closet_week_call_probe.py`.
   AC: schema has no `pattern` on `date` and the instructions ask for the bare date; `validate_week` keeps valid days and drops invalid ones; a decorated date
   still matches; the probe's tests pass unchanged in behaviour.
3. **The job** — files: `backend/closet_today_routes.py` (route, `picked_by`/`answered_by` in `store`/
   `make_plan` paths), `backend/items.py` (`JOB_ROUTES`), `backend/closet_routes.py` (`STATUS_KEYS`),
   `backend/main.py` (judgement provider factory into the closet router), `.github/workflows/nightly.yml`,
   `frontend/src/lib/adminJobs.js` + test, tests in `backend/tests/test_closet_week_job.py`. AC: does nothing
   on other nights (status written, no model call); on the planning night one model call, valid days stored
   `full` with `answered_by`, a partial answer keeps the valid days and queues the rest, `ModelUnavailable`
   leaves the rule week queued; pinned/worn untouched; no transaction across the call; job token accepted;
   nightly runs weather then closet-week before closet-tag.
4. **Changelog** — one Closet bullet.

Tasks 1 and 2 run in parallel (disjoint files); 3 and 4 follow.
