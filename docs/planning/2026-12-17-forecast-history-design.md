---
type: plan
status: done
issue: 826
pr: 1232
epic: 539
kind: feature (backend, additive migration)
mode: auto
---

# Closet picker: record forecast history and replay it against the re-plan threshold (#826)

Story of #539. Follows #561 (`2026-12-10-closet-weather-replan-design.md`, "The replay is synthesized").
**Part of #826**: this plan ships ACs 1 and 2. AC 3 (confirm or tune the threshold with numbers) needs a
recorded week and waits on one.

Gemini plan gate: skipped, the weekly quota is exhausted until 2026-12-21. Owed in
`~/.claude/docs/planning/gemini-owed.md` (risk: medium, it has a migration).

## Problem

`weather_hours` keeps one row per (gridpoint, hour); each nightly fetch overwrites the last. Nothing records what
the forecast said on night N, so the threshold (`closet.weather_moved`) cannot be replayed against a real week.

## Solution

- **Table `weather_snapshots`** (migration 0047, additive): one row per successful fetch with hours:
  `id uuid pk`, `gridpoint varchar(40)`, `fetched_at timestamptz default now()`, `hours jsonb` (list of
  `{starts_at (ISO), temp_f, precip_pct, wind_mph, short}`), index `ix_weather_snapshots_fetched_at`. One row per
  night holding the whole payload (about 150 hours, 15 KB) rather than 150 rows: a replay reads whole fetches, a
  prune is one cheap delete, and the existing table is untouched. Upgrade: `create_table`, `create_index`.
  Downgrade: drop that index and table only. Old code boots against it.
- **Pruning** in the same job run: `delete where fetched_at < now - 21 days` (`SNAPSHOT_KEEP`). Bounded by
  construction: at most one row per run, 21 days kept.
- **Failure policy: best effort, in a savepoint.** The snapshot insert and prune run inside
  `session.begin_nested()` in a try/except after the `weather_hours` upsert; an error is logged and rolled back to
  the savepoint, so the upsert, the status write and the commit are unaffected and the nightly fetch (and the week
  job after it) never fails because of history. The cost is a missing night in the record, which a replay
  reports as a gap. A same-transaction hard failure would trade the live forecast for a diagnostic.
  An empty fetch (no hours) records nothing.
- **Replay** (`backend/closet/forecast_replay.py`, pure, plus `backend/scripts/replay_forecast_history.py` that
  reads the table and prints the report). Input: snapshots ordered by `fetched_at`. For each night, build the
  Denver-day `WeatherRead`s from that night's hours (`closet.read_weather`), take the first night as the planning
  night (the baseline plan read for each day), and for each later night count the days from tomorrow on whose
  read `weather_moved` (one `bike` flag, the script's `--bike`, default False) against the stored baseline, with the same
  "compare against the read the plan was made on, re-plan updates the baseline" rule the job uses. Output: re-plans
  per night, with the `why`. A test replays a built week through it.
- Route tests insert snapshot rows directly and make one route call to prove a snapshot lands, rows prune at 21
  days, and that a forced snapshot failure leaves the fetch OK.

## Plan

1. Migration 0047 + `WeatherSnapshot` model + models facade/test_migrations coverage. AC: migration cycle test,
   head matches models, upgrade ops are only create_table/create_index.
2. `weather_routes.run`: record + prune in a savepoint. AC: a run writes one snapshot with all hours; 22-day-old
   row pruned, 20-day-old kept; a failing snapshot insert still returns the summary and keeps the upsert.
3. Replay module, script, README entry. AC: settled week reports 0 re-plans, a front reports re-plans on the
   right nights, a gap night is reported, no snapshots gives a clear message.
4. Changelog: none (no user-visible change); backend README note.

## Smoke check

None: no route or title change.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1232 merged as f94d2be0). Model: gemini-4-neon-high. Conversation: cda26eb6-3dad-4450-a309-542e220a9d26 (batched: PRs #1151, #1232). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed. Both migrations (0046, 0047) only create tables; no finding concerns data loss or a migration fault.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `replay_forecast_history.py` loads 21 days but `replay()` anchors one 7-day window on the first snapshot, so later nights print "outside plan window" | Important (Gemini); Minor (verified in `forecast_replay.py` and the script: a dev analysis tool, no production effect) | noted |
| 2 | Several snapshots on one Denver night distort the replay | Important (Gemini); Minor (verified, same tool) | noted |
| 3 | Day 7's arrival from normals to a real forecast counts as drift | Important (Gemini); Minor (verified, same tool) | noted |
| 4 | `replay()` takes one `bike` flag for all seven days | Important (Gemini); Minor (verified, same tool) | noted |
| 5 | The script has no DB-level test and a path-dependent import | Important (Gemini); Minor (verified) | noted |
| 6 | `replay()` does not sort its input | Minor | noted |
| 7 | Two clocks for `weather_snapshots` insert and prune | Minor | noted |
| 8 | `gridpoint` is stored and never read; no id tie-breaker | Minor | noted |
| 9 | The planned `backend/README.md` note is missing | Minor | noted |

Bugs filed: none.
