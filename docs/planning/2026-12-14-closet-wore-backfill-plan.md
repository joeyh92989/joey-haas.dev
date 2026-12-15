---
type: plan
status: active
issue: 833
epic: 808
kind: feature (admin routes)
mode: auto
---

# Closet: backfill and undo a past wear (#833, epic #808)

Design: `docs/planning/2026-12-10-closet-looks-design.md`, decision D3. The repo is public,
so tests use made-up garment names.

## Goal

Wore this can log a missed day within the last 14 days, and any logged day in that window
can be undone. A backfill moves later projected days that now repeat it. Today's own Wore
this keeps exactly the behaviour it has now.

## Scope

- In:
  - `WoreIn.day`.
  - The horizon.
  - `follow_on` after a past-day wear.
  - `DELETE /api/closet/wore/{day}`.
  - Tests.
- Out:
  - The History page and `GET /history` (#834).
  - The UI.
  - A new `OutfitSource` value, which would need a migration (the existing ones suffice).
- Files lane I owns: `frontend/src/pages/Admin/Closet*`, which this story does not touch.

## Design

### `POST /api/closet/wore` with an optional `day`

- `WoreIn.day: date | None = None`, where None means `today()`.
- Refusals, as 422s with plain messages and before any lock:
  - `day > today`: "Wore this is for today or a past day".
  - `day < today - 14`: "Only the last 14 days can be filled in".
  - Validation is otherwise unchanged (occasion, duplicate garments, `require_active`).
  - A backfill may name a garment that is now packed or listed, because the owner wore it
    then. So `require_active` applies to today only. For a past day the check is that each
    garment exists and has a category. Any status is allowed (active, packed, listed, gone):
    the owner wore it then. A missing id or an untagged garment is a 422 (pin the exact text
    in the test).
- **Today (`day == today`)**: the same code path as now, with no `job_lock` and no
  `follow_on`. Nothing changes.
- **A past day**:
  - Locks follow the #1027 order: `wore_lock(day)`, then `job_lock` without waiting (409
    "Planning is already running" if busy, re-checked inside `wore_lock`, as
    `_set_override` does). `job_lock` is needed because `follow_on` writes later plan rows.
  - `_record_wore(session, day, body)` replaces the day's earlier outfit (same semantics),
    writes the wears, and marks that day's effective plan row worn if one is stored. It
    uses the row lock it already takes.
  - Then `follow_on(session, profile, [worn_day], through, after=day)`:
    - `worn_day` is the day's new outfit as a `ProjectedDay`, built in memory from
      `body.garments` (`closet.ProjectedDay(day, frozenset(ids), closet.outfit_key(...))`), with
      no extra queries.
    - `through` is `today + OVERRIDE_DAYS_AHEAD`: the planning week's last day is always
      before it, so a backfill on that day still reaches the days after it. `follow_on` skips
      unstored days.
    - `today()` is read once per request and passed on (no midnight split).
    - `follow_on` only re-plans projected days that are today or later and repeat the
      changed day; pinned and worn days are left alone (its rules).
- Response: `{worn, moved}`.
  - `worn` is `worn_today(session, day)`, that day's outfit (it already takes `day`).
  - `WoreOut` gains `moved: list[date]` (the route has a `response_model`).
  - `moved` is `follow_on`'s keys, always present and `[]` for today.
  - The exact-key response test is updated for the added key.

### `DELETE /api/closet/wore/{day}`

- The same horizon applies (today − 14 .. today); 422 outside it.
- Locks: `wore_lock(day)`. No `job_lock` and no `follow_on`: removing a wear cannot make a
  later day repeat anything, it only removes conflicts. So nothing has to move, and an undo
  never 409s.
- In one transaction:
  - Read the day's outfits (`worn_on == day`, `not_this IS NULL`). If there are none, 404
    "Nothing was worn that day".
  - Delete their wears (`outfit_id IN …`) and the outfits.
  - Read the day's worn plan rows `FOR UPDATE` (any key for that day with
    `state == worn`). Set each to `projected` and drop `worn_garments` from its body. The
    queue fields are left as they are.
- Response: 204, declared `status_code=204, response_model=None`; add it to `NO_MODEL` in
  `test_closet_response_models.py` and bump its route count.
- Accepted tradeoffs of an undo that never takes `job_lock` (second-opinion #5, #6):
  - A pinned later day may keep a "Repeats ... from <day>" note a backfill wrote; the next
    `follow_on` or week job rewrites it.
  - Undoing today returns its row to `projected` with the lead it had; later days planned
    against the worn outfit are corrected by the next week job.
  - The row is rebuilt as a new body dict without `worn_garments`. If its queue is `none` on
    a template body with no model pick, set `queue_state` to `waiting`
    (attempts 0), so the queue picks it up again.

### Concurrency (ruling by the coordinator, binding)

- A past-day backfill that runs `follow_on` goes through the locked write paths, in this
  order: `wore_lock(day)` first, then the row locks, then `store(skip_worn=True)`.
  **Today's Wore this is never overwritten by a backfill.**
- `follow_on` without a snapshot (used by the backfill, swap, apply, the queue run and the
  week job) changes in two ways:
  - Its pinned-row note write goes through `_rewrite`, whose `snapshot` parameter becomes
    optional (the `set_plan` / `drop_plan` calls are guarded). `_rewrite` captures state and
    body before its locked re-read and commits, so no row lock leaks across the walk.
  - After `store(skip_worn=True)`, a `None` result (the row became worn) is handled before
    the snapshot branch in both modes: re-read the row (`expire_all` when there is no
    snapshot), `continue`, and neither append to `moved` nor `changed`.
  - Its `store` always passes `skip_worn=True`.
- No other caller changes behaviour. A worn day was never a `follow_on` target, so the
  flag only stops a write over a row that became worn mid-walk. This also closes the two
  midnight-only items #1123 left open for `follow_on`. `_weather_check` stays as #1123 left
  it.
- `follow_on`'s walk starts at `max(day + 1, today)`. It never re-plans a past day. Confirm
  this against the code and keep it pinned.
- Backfill and undo for the same day serialise on `wore_lock(day)`. A past-day backfill and
  the planner serialise on `job_lock`: the backfill takes it without waiting, after
  `wore_lock(day)`, and answers 409 when busy, as the day override routes do (#1027).
- Test, which must fail first: a backfill for day − 2 whose `follow_on` reaches today while
  today's Wore this commits mid-walk. Pause inside `follow_on` before today's write. After
  the release, today's row is still worn with its `worn_garments`, and its body is not
  replaced. Write two variants: today pinned (the note path) and today projected (the store
  path).

- A projected day that repeats the backfilled piece but is stale (`laundry`, because the
  backfilled wear made the piece dirty under `wears_before_wash`) is left alone, as
  `follow_on` already leaves stale days; the week job fixes it. Pinned in a test.

## Tests (TDD, fail first), in `backend/tests/test_closet_wore_backfill.py`

- Horizon:
  - tomorrow gives 422;
  - today − 15 gives 422;
  - today − 14 is accepted;
  - DELETE outside the window gives 422.
- Replace: two backfills for the same day leave one outfit and its wears; wears from the
  first are gone.
- Repeat rules after a backfill: a backfilled top on day − 2 moves a projected day that now
  repeats it within `repeat_top_days` (`moved` names it), while a pinned day that repeats it
  stays.
- Plan row: a stored row for the backfilled day becomes worn with `worn_garments`.
- Undo:
  - the outfit and wears are gone;
  - the row is `projected` with no `worn_garments`;
  - `wears_30` / `last_worn` recompute;
  - 404 when nothing was worn;
  - undo of today works and leaves Today servable.
- Today unchanged: a today wore runs no `follow_on` and needs no `job_lock`. It still works
  while `job_lock` is held, as now.
- 409 for a past-day backfill while `job_lock` is held.
- Packed garment allowed on a past day, refused today.
- The concurrency cases from the section above: pinned today and projected today.
- Signed out gets 401 on DELETE.
- The concurrency tests also assert `moved` has no day whose row turned worn, and that the
  day after today is unaffected.
- `test_closet_response_models.py` passes with the new route and `moved`.

## Gates

- From `backend/` with the venv:
  - `ruff format --check .`
  - `ruff check .`
  - `pyright --pythonpath <main>/backend/.venv/bin/python` (0 errors)
  - `pytest -n 3 tests/test_closet_*.py`
- `python3 scripts/docs-index.py check` from the repo root.
- No changelog entry: the UI ships in #834.

## Second opinion

Gate: plan. Model: gemini-4-carbon-medium. Conversation: 75eb3bae-848a-4577-9925-5dd402e26b27.
Verdict: fix first.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | `skip_worn` None result falls through to `moved.append` when no snapshot | accepted: handled first in both modes, test asserts `moved` |
| 2 | Critical | Backfill's wear makes the piece dirty, so `follow_on` skips the day as stale laundry | rejected as a bug, kept as a rule: stale days are left alone by design and the week job fixes them; pinned in a test |
| 3 | Important | `through` ends at today on the planning week's last day | accepted: `through = today + OVERRIDE_DAYS_AHEAD`; simplified: the `max` with the planning week's end was dead |
| 4 | Important | Garment rule contradictory | accepted: exists and has a category, any status |
| 5 | Important | Undo skips `follow_on` | accepted as a documented tradeoff (undo never 409s) |
| 6 | Important | Undo leaves queue fields and pin notes | accepted in part: new body dict, `queue_state` waiting for a template body; the pin-only weather note cannot be told apart once worn, left |
| 7 | Important | Inline locked re-read invites identity-map bugs | accepted: reuse `_rewrite` with an optional snapshot |
| 8 | Important | `WoreOut.moved`, 204 route breaks the response-model test | accepted |
| 9 | Minor | `worn_history` for the one day is extra queries; `worn_today` already takes `day` | accepted |
| 10 | Minor | One `today()` per request; `docs-index` command name | accepted |

## Final review

Opus whole-branch review (verdict: fix first, no Critical) and the Gemini final gate
(gemini-4-neon-high, conversation 2b4c4a38-859b-4336-952a-c1962d3ab675, B-tier: 5 code files,
verdict: fix first, no Critical). Fixed in one round.

| Finding | Severity | Disposition |
|---|---|---|
| Horizon-before-lock test held no lock (both) | Important | accepted: the test holds the lock, covers POST and DELETE, exact messages |
| `backend/CLAUDE.md` #1123 bullet contradicted the change (both) | Important | accepted: rewritten; `store()` docstring updated |
| Undo requeued a past day's row (both) | Minor/Important | accepted: only for `day >= today`, test added |
| Pinned-day test did not assert the note; dead `assert thursday` (both) | Minor/Important | accepted |
| `max` in `through` is dead (Gemini) | Minor | accepted: `now + OVERRIDE_DAYS_AHEAD` |
| `WoreOut.moved` optional (Gemini) | Minor | accepted: required |
| Undo wears/last_worn test weak; no DELETE -14 test (Gemini) | Minor | accepted |
| `follow_on` identity-map staleness for skipped days (Gemini) | Important | noted: `expire_all` runs at the start and after each write; a skipped day is read again only for the repeat projection; no deterministic test |
| `today()` called again inside `follow_on` / `store` across midnight (both) | Minor | noted: predates the branch |
| Real `POST /wore` mid-backfill concurrency test (Gemini) | Important | noted: the pause-and-commit tests exercise the same write paths; a threaded test would be flaky |
| Untagged-garment 422 text reuses an older message (Opus) | Minor | noted |
