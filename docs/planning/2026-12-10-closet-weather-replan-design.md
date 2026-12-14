---
type: design
status: done
pr: 827
kind: feature (backend)
mode: auto
---

# Closet picker S17: re-plan on a weather change, and honest forecast coverage (#561)

Story of #539. Parent: `docs/planning/2026-11-20-closet-picker-week-design.md` ("Weather change threshold",
the forecast-coverage bug). Builds on #560 (PR #804): the week job `POST /api/closet/jobs/week`, `picked_by`,
the judgement provider.

## Problem

1. `closet.read_weather` (`backend/closet.py:167`) calls a day a forecast when it has **any** cached hour, so a
   day at the forecast's edge with four evening hours is read as a forecast from those four hours.
2. A week planned on the planning night starts its later days from normals. When the real forecast reaches
   those days the plan does not follow it.

## Scope

In: the coverage rule; a nightly re-plan of unpinned days whose weather moved past the threshold, on the full
model; a note on pinned days instead of a change; tests incl. a replay. Out: the page that shows the notes
(S18); recording real forecast history (follow-up story, below).

## Solution

- **Coverage.** `WAKING_HOURS = range(7, 19)` in `closet.py` (the window the wet/snow check already uses,
  `7 <= hour <= 18`, now named). A day is a forecast only when every waking hour is cached; otherwise
  `read_weather` returns the month's normals with `forecast=False`, and the plan's weather sentence says it is
  from normals (as today's normals days do).
- **Threshold.** For a stored plan, recompute `layer_slots(read, bike)` and `targets(read, bike)` from the stored
  `weather.low/high` and the body's `bike`, and from tonight's read. Re-plan when the layer slots differ or any
  slot's warmth target moved by a full step (1 on the 1-5 scale). Pure function `weather_moved(old, new, bike)
  -> (moved: bool, why: str)` in `closet.py`.
- **When.** The week job runs every night (it is the first step after `weather`). On a non-planning night it now
  checks the plan days from tomorrow to the end of the planned week: PROJECTED days whose weather moved are
  re-planned together in **one** judgement call (same path as the planning night, only those days), stored
  `picked_by: full`; a failed call leaves them as they were (no strikes, the day keeps its old plan rather than
  dropping to rules). On the planning night the week call already reads fresh weather, so no extra check.
- **Pinned days** get a note in `body["notes"]` (the list the Week page already renders,
  `WeekDayRow.jsx`): "12 degrees colder than when you pinned this" (or warmer; the larger of the low/high
  deltas, rounded), replacing an earlier weather note, never changing the outfit. Worn days are left alone.
- **Status.** `week.last_run` gains `replanned` and `pinned_notes` counts; the Jobs row shows them.

## Decisions and tradeoffs (my calls, auto mode)

- **A 5 °F minimum move on top of the line rule** (`MOVE_MIN_DEGREES` in `closet.py`, decided during build).
  Warmth lines (40/55/68/80) and layer lines (35/50/62) are 4-15 °F apart, and the real fixture's lows sit at
  39-41 across the 40 line, so the literal "a line was crossed" rule would re-plan on a 1 °F wobble. A day is
  re-planned when a slot or full warmth step changed **and** the low or high moved at least 5 °F from the read
  the plan was made on; comparing against the stored read means a slow creep still fires once it adds up. The
  replay asserts its drift does cross lines, so the quiet result is not vacuous. #826's real-week replay
  confirms or tunes it.

- **The replay is synthesized, and a real-week replay is a follow-up.** The AC asks for the threshold to be
  tested against a replay of a real week of forecasts, but none is recorded: `weather_hours` keeps one row per
  (gridpoint, hour) and each fetch overwrites the last. The test builds seven nights of fetches from the real
  NWS response in `backend/tests/fixtures/nws_hourly.json` with the night-to-night drift of a settled week
  (±3 °F) and asserts no re-plan, and with a front (−15 °F on day 4) and asserts one. Recording forecast history
  (a snapshot per fetch) is a new data model and its own story, filed under #539, after which the real replay
  runs. Until then the Jobs row counts re-plans so a noisy threshold shows within a week.
- **Re-plan in the week job, not `_plan_tomorrow`.** Tomorrow's chips are already re-ranked each evening by the
  plan job (quick model) unless they are `full`; the week job owns `full` days and the judgement order.
- **A failed re-plan keeps the old plan.** The old plan was valid for the old weather; dropping it to a rule pick
  would be worse than keeping it one more night.

## Smoke check

None: no public route or title change.

## Plan

1. **Coverage** — `backend/closet.py` (`WAKING_HOURS`, `read_weather`), `backend/tests/test_closet.py`. AC: a day
   with only evening hours reads normals with `forecast=False`; a fully covered day is a forecast; wet/snow still
   from waking hours; existing tests pass (update ones that relied on partial days being forecasts, saying why).
2. **Threshold** — `backend/closet.py` (`weather_moved`), tests. AC: layer change → moved; a full-step target
   move → moved; a 3 °F drift → not moved; bike changes the morning read.
3. **Nightly re-plan and pinned notes** — `backend/closet_today_routes.py` (week job), `backend/closet_routes.py`
   (status fields), `frontend/src/lib/nightly.js` + test (Jobs row counts), tests in
   `backend/tests/test_closet_week_job.py` and a new `backend/tests/test_closet_weather_replay.py`. AC: as the
   issue's four test cases (partial coverage, a layer change, a small drift with no re-plan, a pinned day noted
   and unchanged) plus the synthesized replay (settled week quiet, a front re-plans), one judgement call for all
   moved days, a failed call keeps the old plans, worn days untouched, no transaction across the call.
4. **Follow-up story** under #539: "Closet picker: record forecast history and replay a real week against the
   re-plan threshold".
5. **Changelog** — one Closet bullet under today's heading.
