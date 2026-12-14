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
    garment exists and has a category: untagged or gone garments are refused, packed and
    listed ones are allowed. (To be confirmed by the plan gate.)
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
    - `worn_day` is the day's new outfit as a `ProjectedDay`, from
      `worn_history(session, day, day)`.
    - `through` is `week_span(today, plan_day) + 6 days`, as swap's.
    - `follow_on` only re-plans projected days that are today or later and repeat the
      changed day; pinned and worn days are left alone (its rules).
- Response: `{worn, moved}`.
  - `worn` is `worn_today(session, day)`, that day's outfit. The helper is renamed or
    gains a day argument.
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
- Response: 204.

### Concurrency (ruling by the coordinator, binding)

- A past-day backfill that runs `follow_on` goes through the locked write paths, in this
  order: `wore_lock(day)` first, then the row locks, then `store(skip_worn=True)`.
  **Today's Wore this is never overwritten by a backfill.**
- `follow_on` without a snapshot (used by the backfill, swap, apply, the queue run and the
  week job) changes in two ways:
  - Its pinned-row note write becomes a locked re-read (`FOR UPDATE`, `populate_existing`).
    The write only happens if the state and body are unchanged, as `_rewrite` does for the
    snapshot path.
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

## Gates

- From `backend/` with the venv:
  - `ruff format --check .`
  - `ruff check .`
  - `pyright --pythonpath <main>/backend/.venv/bin/python` (0 errors)
  - `pytest -n 3 tests/test_closet_*.py`
- `docs-index check`.
- No changelog entry: the UI ships in #834.
