---
type: design
status: done
issue: 982
pr: 1128
epic: 960
kind: feature / fix (perf refactor, no behaviour change)
mode: auto
---

# Closet week planning over one snapshot (#982)

## Problem

`make_week` and `follow_on` (`backend/closet_today_routes.py`) query the database once per
question. Per day they call `load_override`, `session.get(OutfitPlan)`, `read_row` (garments,
hamper state, feedback) and `make_plan`. `make_plan` itself reads the profile, the active
garments, their wears, photos, the wash state, feedback, the weather cache, worn outfits,
turned-down outfits and the Not-this reasons. Measured on the test closet (`seed_week`, then a
second `POST /week/plan` over the stored rows), that is **19 statements for one day and 122 for
seven**, each a Neon round trip. `follow_on` also relies on `session.expire_all()`, because
`store()` writes by SQL behind the identity map.

PR #1000 (#982's comment) already fixed `GET /week`'s N+1 (`week_facts`) and deduplicated the
weekly run's photos (`test_a_weekly_run_resizes_each_photo_once`). So #982's third criterion is
met, and this plan does the other three.

## Scope

In:
- `closet_snapshot.py` (new, a data-access module): `ClosetSnapshot`, loaded in **8 queries**
  for a date range, with derivations that answer exactly what the per-day loaders answer.
- `make_plan`, `plan_reserved`, `make_week`, `follow_on`, `_projection_before`,
  `_later_pinned_tops`, `_body_day` and `names_inactive` take an optional `snapshot`.
  `make_week` builds one and passes it down. Without a snapshot every function runs exactly the
  queries it runs today, so Today, Match this, the nightly job, swap and the queue drain are
  untouched.
- `store()`'s upsert gains `RETURNING` (with `populate_existing`), so the session's row is
  current after it. Semantics are unchanged for every caller.
- #1123's `make_week` half (see Decisions).
- Tests: parity for every derivation, a query budget for 7-day `replace` and `fill` runs, and
  stale-snapshot cases.

Out:
- Any change to scoring, relaxation, ranking prompts or the queue rules.
- `GET /week` (#937, done), the weekly LLM ranking (`_rank_days`), single-day routes.
- #1123's other halves: `get_today`'s unguarded unpin and `PATCH /profile`.
- The packaging work (#988, spike stories 13 to 15). The new code is a flat `closet_*` module,
  which story 14 moves into `closet/` with the others. The diff in `closet_today_routes.py` is
  limited to the functions above taking and passing `snapshot`.

## Solution

```mermaid
flowchart LR
    MW[make_week] -->|once| L[load_snapshot: 8 queries]
    L --> S[(ClosetSnapshot)]
    MW -->|per day| MP[make_plan snapshot=S, no query]
    MW -->|changed day| ST[store: locked read + upsert RETURNING]
    ST -->|set_plan| S
    MW -->|delete / queue reset / body edit| W[locked re-read + write]
    W -->|set_plan / drop_plan| S
    MW --> FO[follow_on snapshot=S]
    FO -->|reads| S
    FO -->|store| ST
```

### What the snapshot loads

The plan days run `first..last`, where `last` is the later of the run's last day and the end of
its week, so `follow_on` is covered. `window` is `_window(profile)`. `history_since` is the
earliest date any caller looks back to: `first - max(window, repeat_outfit_weeks * 7,
WEARS_WINDOW_DAYS)`.

| # | Query | Replaces |
|---|---|---|
| 1 | the profile row (`ClosetProfile` 1), loaded once and used for `profile_out`, the window and the wash thresholds | `load_profile` per call, `wash_state`'s profile read |
| 2 | every garment row, with a has-photo flag (`EXISTS` on `garment_images`); a personal closet is hundreds of rows at most | `load_pieces`' garment and photo selects, `active_ids`, `_body_day`'s categories, the garment side of `week_facts` |
| 3 | `wears` grouped by garment, no status filter, each aggregate with its own `FILTER`: last wear on or before `first - WEARS_WINDOW_DAYS`; wears since the garment's last wash (no date bound: `worn_on > last_washed_on`, or all while it is NULL); `array_agg(worn_on)` for `history_since..last` (`ux_wears_garment_day` keeps dates unique per garment) | `load_pieces`' wear aggregate, `wash_state`'s count, `worn_history`'s loose wears |
| 4 | feedback where `day` is in `first..last` or `kind = never_for_occasion`, joined to active garments, `ORDER BY created_at DESC, id`, with the label columns | `feedback_in_force` per day (filtered in memory, same order) |
| 5 | weather hours of the latest gridpoint (a subquery) for `day_window(first, last)`, ordered by `starts_at` | `weather.hours_for_day` per day (split in memory by `day_window(day)`) |
| 6 | outfits **inner** joined to `outfit_garments`, dated `history_since..last`, selecting id, `worn_on`, occasion, bike, `not_this`, slot and garment id | `worn_outfits`, `worn_history`'s outfits, `declined_today` |
| 7 | overrides for `first - window .. last` (the look-back seeds and `_projection_before` read days before `first`) | `load_override` per day |
| 8 | plan rows for `first - window .. last + window` (every key, not only the effective one) | `session.get(OutfitPlan)`, `_later_pinned_tops`' select |

`recent_not_this` is not loaded. Its reasons feed only the model prompt, and the snapshot path
is used only with `use_model=False`. A snapshot `make_plan` with `use_model=True` raises, so
nothing can use it by mistake.

### Derivations

Each derivation is pure and pinned by a parity test against the loader it replaces, for every
day of the range:

- `wear_stats(day)`: last worn on or before `day`, and wears in `(day - 30, day]`.
- `dirty_ids()`: `closet_routes.dirty_from` over the counts, applying `LAUNDRY_STATUSES` and the
  category thresholds in Python, exactly as `wash_state` does.
- `feedback_for(day, occasion)` and `hours_for(day)`.
- `worn_outfits(since, until)`, `worn_history(since, until)` and `declined(day, occasion, bike)`.
- `active_ids(ids)` (status active; category not required, as in `active_ids`).
- `categories(ids)` for `_body_day`'s worn rows: ids deduplicated, a deleted or uncategorised
  garment dropped, as the `IN (...)` select does.
- `override(day)`, `plan(day, occasion, bike)`, and `pinned_plans(after, until)` (every pinned
  row in the range, any key, as `_later_pinned_tops` selects).

`closet_today_routes` builds the closure-local types from snapshot fields, so
`closet_snapshot` imports nothing from it:
- `pieces_from(snapshot, day)`: the `Piece`s through the existing `_piece`, plus the `rows` dict
  filtered to active, categorised garments like `load_pieces`' (`make_plan`'s lock check reads
  it).
- `facts_from(snapshot)`: a `WeekFacts` for `read_row(facts=...)` in both `make_week` and
  `follow_on`.

### Keeping the snapshot current

The plan rows are the only data a run changes, and every write updates them:
- `store()` returns the upserted row (`RETURNING`, `populate_existing`), and the caller calls
  `snapshot.set_plan(row)`. This covers `make_week` and `follow_on`.
- The `fill`/`redo` FAILED-to-WAITING reset, the `redo` queue reset and a kept day's body edit
  go through a locked re-read of that row and then `set_plan`.
- The delete of a day with no lead calls `snapshot.drop_plan(key)`.
- `follow_on` runs no `expire_all` on the snapshot path.

The `queued` check reads the row from the snapshot after the reset, not before.

`make_plan` with a snapshot runs no query and no `session.commit()` (that commit exists to drop
the connection before a model call, and there is none).

### Budget

8 loader statements, then per stored day the store's locked read plus the upsert (2). A cold
`fill` needs no reset statement: `store()` returns the row, and the FAILED reset runs only for a
row that is failed. Measured on `POST /week/plan`: a 7-day `replace` re-plan 22 statements, a
cold 7-day `fill` 22 (both from 122), and 2 more statements per added day (a 1-day run is 10).
The tests assert:
- **at most 30** statements for a 7-day `replace` re-plan and for a cold 7-day `fill`;
- going from a 1-day run to a 7-day run adds **at most 3 statements per added day**.

## Decisions and tradeoffs

- **my call: #982 takes on #1123's `make_week` half, and nothing else from it.** A snapshot reads
  every row when the run starts instead of at each day's step, which would widen the window in
  which a Wore this can land between `make_week`'s read and its write. So every write
  `make_week` makes besides `store()` (which already locks) first re-reads that one row
  `with_for_update=True, populate_existing=True`: a kept day's body or notes, the queue resets,
  and the delete of a day with no lead. The write is skipped when the row is now `WORN` or no
  longer in the state the decision was made on. This costs one query, and only on a day that
  writes. `follow_on`'s pinned-notes write does the same. #1123 keeps `get_today` and
  `PATCH /profile`, which are other routes and need their own tests. This PR says
  "Part of #1123".
- **8 loader queries, as #982 asks.** Merging the two wears reads into one grouped query and
  dropping the Not-this reasons gets there without unions.
- **my call: load every garment row**, not only active ones. A personal closet is small, and
  one select answers `active_ids`, the categories `_body_day` needs for worn rows (which may name
  packed or sold pieces) and `names_inactive`.
- **my call: the snapshot is the run's view.** A wear or feedback written by another request
  during a `make_week` run is not seen by later days of that run; today each day re-reads. The
  run holds `job_lock` and takes seconds, and the next run sees the change. The plan rows, the
  only data the run itself changes, stay current.
- **my call: an optional parameter, not a second code path.** Each function keeps one body,
  and each read site branches: `if snapshot is None: await <loader> else: snapshot.<derivation>`.
- **`closet_snapshot.py` is a data-access module**, outside `test_physical_imports.py`'s purity
  list. It runs SQL and imports `closet_routes`, and matches packaging story 14's
  `closet/store.py` role.
- **`store()` gains `RETURNING`.** That is one statement fewer per stored day than a re-read,
  and every caller's session ends up holding a current row. It returns the row instead of
  `True`, and `None` instead of `False`; its callers that only test truth are unchanged.
- No migration, no API change, and no changelog entry: nothing the owner sees changes.

## Sources

- `backend/closet_today_routes.py`: `load_pieces`, `worn_outfits`, `worn_history`,
  `declined_today`, `recent_not_this`, `feedback_in_force`, `make_plan`, `store`, `WeekFacts`,
  `week_facts`, `read_row`, `names_inactive`, `active_ids`, `_body_day`, `make_week`,
  `follow_on`, `_projection_before`, `_later_pinned_tops`.
- `backend/closet_routes.py`: `LAUNDRY_STATUSES`, `wash_state`, `dirty_from`, `load_profile`.
- `backend/weather.py`: `hours_for_day`, `day_window`.
- `backend/db.py:80`: `expire_on_commit=False`.
- `backend/tests/test_closet_backend_sweep.py`: the statement-count probe pattern.
- `docs/planning/2026-12-14-backend-packaging-spike-findings.md`, stories 13 to 15.
- #982 and its comment; #1123.

## Open questions

None.

## Smoke check

None pinned: no title, header, route or response changes.

## Plan

Execution: `superpowers:subagent-driven-development`. The tasks are sequential, so one sonnet
implementer runs at a time, followed by a sonnet reviewer per task. Then an opus whole-branch
review, and a Gemini final review (B-tier: data access).

### Task 1: `ClosetSnapshot`, its loader and parity tests

Files: `backend/closet_snapshot.py` (new), `backend/tests/test_closet_snapshot.py` (new).

- `ClosetSnapshot` with `set_plan` and `drop_plan`, and
  `async load_snapshot(session, first, last) -> ClosetSnapshot`, running the 8 queries above.
- The derivations listed under Solution.
- Parity fixture: wears before and inside the 30-day window; a wear after a wash; an active
  and a packed piece at a wash threshold; outfits worn and turned down; an outfit with no
  garments next to loose wears that day; feedback of every kind, two rows made in one
  transaction (same `created_at`), and a packed piece's feedback; hours across a DST change and
  from two gridpoints; overrides before and inside the range; pinned rows under a
  non-effective key; and a worn row naming a sold piece.
- Assert, for every day of a 14-day range, that each derivation equals the loader it replaces,
  and that the loader runs at most 8 statements.

Acceptance: the parity tests pass; ruff and pyright are clean.

### Task 2: `make_plan` and `_body_day` read from a snapshot

Files: `backend/closet_today_routes.py` (`make_plan`, `plan_reserved`, `_body_day`,
`names_inactive`, new `pieces_from` and `facts_from`), `backend/tests/test_closet_snapshot.py`.

- `make_plan(..., snapshot=None)`. With a snapshot, it reads the profile, pieces and rows,
  feedback, hours, worn outfits and declined outfits from the snapshot, raises on
  `use_model=True`, and does not commit.
- `_body_day` and `names_inactive` take the snapshot for categories and active ids.
- Test: for 7 days, with and without a projection and a reserve, `make_plan(use_model=False)`
  with a snapshot equals it without (bodies compared without `planned_at`) and runs no
  statement. A worn row's `_body_day` is the same both ways.

Acceptance: the test passes; every `test_closet_*` is green.

### Task 3: `make_week` and `follow_on` over the snapshot, the #1123 guards, the budget

Files: `backend/closet_today_routes.py` (`store`, `make_week`, `follow_on`,
`_projection_before`, `_later_pinned_tops`), `backend/tests/test_closet_snapshot.py`.

- `store()` upserts with `RETURNING` and `populate_existing`, and returns the row or `None`.
- `make_week` loads the snapshot once and passes it to `plan_reserved`, `read_row(facts=...)`,
  `_body_day`, `names_inactive` and `follow_on`. Rows, overrides and history come from the
  snapshot, and every write updates it (see Keeping the snapshot current).
- `follow_on(..., snapshot=None)`. With a snapshot: no `expire_all`, `read_row` with facts,
  `set_plan` after `store()`, and `_projection_before` and `_later_pinned_tops` from the
  snapshot. Without one, it is unchanged.
- The #1123 guards: each non-store write re-reads its row locked and skips it if the row is
  `WORN` or changed.
- Tests:
  - Budget, as stated above.
  - A `make_week(start > today)` with an override on today.
  - A 2-day `follow_on` cascade, and a pinned day after a moved day, both on the snapshot path.
  - A `fill` run over a failed row: it is listed in `queued`.
  - A wore committed between the snapshot load and a kept day's write (a patched hook) leaves
    the row `WORN` with its `worn_garments`.

Acceptance: these tests pass; every `test_closet_week*` and every `test_closet_*` test is green
without edits.

### Task 4: docs

Files: `backend/CLAUDE.md` (Closet: the snapshot, when to pass it, the run's-view rule),
the `closet_today_routes.py` module header (the `make_week` line), and the `closet_snapshot.py`
module docstring.

Ship notes: no migration. PR body: `Closes #982`, `Part of #1123`.

## Second opinion

Plan gate · Gemini (Antigravity `agy`) · conversation `d30aafc6-ecb6-4944-93fc-5d4a5ec2e06d` ·
verdict **fix first**. No denied actions. The first call was skipped for quota (9%, reset
20:36Z) and run after the reset. It reviewed the draft before the #1123 decision was added, so
that decision was not reviewed by the gate; the finish review covers it.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Overrides were loaded only for `first..last`; the look-back seeds and `_projection_before` read earlier days | Critical | **accepted:** overrides are loaded from `first - window`, with a test for `start > today` |
| 2 | `snapshot.plans` went stale after `follow_on`'s `store()`, a delete, and the `fill`/`redo` reset | Critical | **accepted:** `set_plan` and `drop_plan` on every write; `queued` is read after the reset; tests added |
| 3 | The wears query could diverge from `wash_state` (statuses; a date bound on the wash count) | Critical | **accepted:** one grouped query with a `FILTER` per aggregate and no status filter; `LAUNDRY_STATUSES` applied in Python; parity cases added |
| 4 | `WeekFacts` is closure-local, so `closet_snapshot` cannot build it; `follow_on`'s `read_row` was left on queries | Critical | **accepted:** `facts_from` in `closet_today_routes`, used in both functions |
| 5 | Loader over 8 queries (profile read twice, Not-this reasons unused, two wears reads); a re-read per store; `fill` would break the budget | Important | **accepted:** 8 queries, `store()` with `RETURNING`, a `fill` budget case |
| 6 | Feedback order needs the `id` tie-break and the active filter | Important | **accepted:** specified, with a parity case for equal `created_at` |
| 7 | `_later_pinned_tops` reads every key; `_body_day` always queries for worn rows | Important | **accepted:** `pinned_plans` and `categories` derivations, with parity tests |
| 8 | The outfits query needs an inner join and occasion, bike and `not_this` | Important | **accepted:** specified, with an empty-outfit case |
| 9 | Do not defer the purity-list decision | Minor | **accepted:** `closet_snapshot` is a data-access module, not on the list |
| 10 | `pieces_from` must filter `rows`; `make_plan` must not commit on the snapshot path | Minor | **accepted:** both specified in Task 2 |

## Finish review

Execution: four tasks, sonnet implementers and sonnet task reviewers (all approved; task 3 took
one fix round: `_delete_locked` also skips a row whose state changed). Measured: 7-day `replace`
122 -> 22 statements, cold 7-day `fill` 129 -> 22, one day 28 -> 10, about 2 per added day.

- **Opus whole-branch review:** approve with minor. No reachable `ValueError` from the range
  guards; no new lock-order risk; non-snapshot paths unchanged. Minors fixed in the wave below
  (garment `KeyError` guard, `store()` docstring, packaging story 13 note, `_delete_locked` body
  check); its triage of the per-task deferred minors: none needed before merge.
- **`/code-review high`:** one Important, worn days' repeat notes no longer stored (main stores
  them): **fixed** (F1). Nits: notes reported from a declined write (**fixed**, F7); no README for
  the new module (**fixed**, F8: `backend/README.md`).
- **Gemini final review** (B-tier: data access) · conversation
  `3683e21f-67ac-4dc5-950f-0ab06f32d68e` · verdict **fix first**. No denied actions.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | A wore between the snapshot load and `store()` had its body replaced and the day listed as queued | Critical | **accepted:** `store(skip_worn=True)` from `make_week` and `follow_on` only; the day is reported as the worn record (F2) |
| 2 | `redo` with changed notes called `_rewrite` twice; the second could undo a concurrent write | Critical | **accepted:** one `_rewrite` per row, queued only when it wrote (F3) |
| 3 | Worn rows' notes not stored (same as `/code-review`'s) | Important | **accepted** (F1) |
| 4 | `WeatherHour` ORM rows could come stale from the identity map | Important | **accepted:** the five columns are selected instead (F5) |
| 5 | `_delete_locked` ignored a body change | Important | **accepted** (F4) |
| 6 | `store()`'s `auto` early return keeps the row lock until the caller commits; `fill` over a failed row costs two transactions | Important | **rejected for this PR:** (a) is on `main` and its callers commit right after; (b) is perf only, the budget holds |
| 7 | `worn_history` could `KeyError` on a garment inserted between statements | Minor | **accepted** (F6) |
| 8 | Test gaps: wear on the wash day, `facts_from` range, doc numbers | Minor | **accepted** (F12, F13); per-mode budget for `redo`: **noted** |

- **Fix wave** (one commit) re-reviewed on opus: all 13 items addressed, no new breakage. Its
  out-of-scope notes: a wore that inserts a row between `store()`'s read and upsert cannot
  happen (Wore this never creates a plan row); a declined write's stale day still shapes later
  days of the same run (the run's-view rule, stated above).
- **`/security-review`:** not run. No input, auth, secret or deploy surface; the data-access
  change is covered by the reviews above.
