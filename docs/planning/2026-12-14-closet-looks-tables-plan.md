---
type: plan
status: done
issue: 835
pr: 1134
epic: 808
kind: feature (admin routes), additive migration
mode: auto
---

# Closet saved looks: tables and routes (#835, epic #808)

Design: `docs/planning/2026-12-10-closet-looks-design.md`, decisions D1 and D2. The repo is
public, so tests and fixtures use made-up garment names only.

## Goal

The owner can save an outfit as a look, list, rename and delete looks, and apply a look to
a stored day. Applying builds every tile, pins the day and moves later days that now
repeat. This story ships no UI; that is #836.

## Scope

- In:
  - Migration `0044` (additive): `looks`, `look_garments`.
  - Models.
  - A new router module `closet_looks_routes.py` for CRUD.
  - The apply route in `closet_today_routes.py`, beside `swap_plan`, because it needs
    `job_lock`, `_tile`, `follow_on` and the repeat notes.
  - Its schemas in a new `closet_looks_schemas.py`.
  - Wiring in `main.py`.
  - Tests.
- Out:
  - The UI (#836).
  - The ranking prompt (#837).
  - Backfill (#833).
  - Who calls apply from Today ("Wear it today" is apply plus Wore this, both in the UI).
- Files lane I owns and this story must not touch: `frontend/src/pages/Admin/Closet*` and
  `closet_fitcheck_*`.

## Data (D1)

Migration `0044_closet_looks.py`: CREATE TABLE only. Nothing existing is altered.

`looks`:

| column | type |
|---|---|
| `id` | uuid PK |
| `name` | varchar(80), not null |
| `occasion` | varchar(20), null |
| `bike` | bool, not null, default false |
| `note` | varchar(500), null |
| `created_at` | timestamptz, not null, default now() |
| `last_applied_on` | date, null |

Index `ix_looks_last_applied` on `(last_applied_on DESC NULLS LAST, created_at DESC)`. This
is the list order, and #837's "most recently applied" order.

`look_garments`:

| column | type |
|---|---|
| `look_id` | uuid, FK `looks.id` ON DELETE CASCADE |
| `slot` | existing `garment_category` enum, `create_type=False` |
| `garment_id` | uuid, FK `garments.id` ON DELETE CASCADE |

- PK is `(look_id, slot)`, so a look has one piece per slot.
- Index `ix_look_garments_garment` on `garment_id`, for the cascade and #837.
- A hard garment delete removes that slot from every look (D1).

Downgrade drops `look_garments`, then `looks`, and nothing else. Models `Look` and
`LookGarment` go in `models.py` beside `Outfit`, with a docstring naming migration 0044.

## Routes

All routes are admin-only, like the rest of `/api/closet` (`require_admin`), and all
declare a response model.

### CRUD (`closet_looks_routes.py`, `create_closet_looks_router(factory, today=owner_today)`)

- **`GET /api/closet/looks`:** every look, ordered by `last_applied_on DESC NULLS LAST,
  created_at DESC`.
  - Each look has `id`, `name`, `occasion`, `bike`, `note`, `created_at`,
    `last_applied_on`, `garments` and `available`.
  - `garments` are in slot order (outer, mid, top, bottom, shoes, accessory). Each one has
    `slot`, `id`, `name`, `status`, `image`, `primary_hex` and `available`, where
    `available` means the garment is `active`.
  - The look-level `available` is true when every garment is active and the core slots
    (top, bottom, shoes) are all there.
  - Built in a constant number of statements: looks, then their garments joined to
    garments with the has-photo flag, as `load_pieces` does. No per-look query.
- **`GET /api/closet/looks/{id}`:** one look in the same shape; 404 if unknown.
- **`POST /api/closet/looks`:** 201. The body is `{name, occasion?, bike?, note?,
  garments: [{slot, id}]}`. Validation, each a 422 with a plain message:
  - `name` is stripped and must be 1-80 characters.
  - `occasion` is null or one of `OCCASIONS`.
  - `note` is at most 500 characters; blank becomes null.
  - `garments`: each slot at most once, and top, bottom and shoes are required. Each
    garment must exist and its category must equal the slot.
  - Any status may be saved. A look saved from a past wear can hold a packed piece; it
    just cannot be applied until the piece is back.
- **`PATCH /api/closet/looks/{id}`:** any of `name`, `occasion`, `bike`, `note`, `garments`.
  The same validation applies to the fields given. `garments`, when given, replaces the
  whole set. 404 if unknown.
- **`DELETE /api/closet/looks/{id}`:** 204; 404 if unknown.

### Apply (D2): `POST /api/closet/plans/{day}/look {look_id}`, in `closet_today_routes.py`

This is modelled on `swap_plan`: the same locks and refusals, in the same order.

1. `_check_override_day(day)`: 422 outside today..+14.
2. If `job_lock` is busy, 409 "Planning is already running". Then `async with job_lock:`.
3. Read the effective row `FOR UPDATE` + `populate_existing`, as swap does. That way a
   concurrent Wore this (under `wore_lock`) is read or waited for, never overwritten.
   - 404 "No plan for that day" if there is no row.
   - 409 "That outfit was worn" if the row is worn.
4. Load the look and its garments. 404 "No such look" if unknown.
   - If a core slot is missing (a hard delete dropped it): 422 "The look has no
     {slot}".
5. Check each piece in slot order. The first failure is a 422 naming the slot:
   - not `active`: "The {slot} is {status}"; for an untagged piece, "The {slot} is
     untagged".
   - turned down for that day and occasion (`feedback_in_force`): "The {slot} is turned
     down for that day".
   - in the wash (`in_hamper_since` or `derived_dirty`): "The {slot} is in the wash".
     Swap exempts the plan's lock from both of the last two checks, and so does apply when
     the lock piece is in the look.
6. Build the lead:
   - `garments`: `_tile(slot, piece, day, bike, photos, rows)` for every look slot, from
     `load_pieces(day)` with the projection, as swap does.
   - `reason`: `Your saved look "{name}"`.
   - `look_id`: the look's id.
   - `ranked_by`: kept from the old lead, or `"template"` if there was none.
   - `swaps` / `swapped` removed.
   - The plan's `alternatives` stay. `lock` is cleared if that piece is not in the look.
7. Notes: recompute the repeat and weather notes exactly as swap does. Then set the body,
   set state `pinned`, set `look.last_applied_on = today()` and commit.
8. Run `follow_on(session, profile, [mine], week_span(...) + 6 days, after=day)` when the
   day's outfit changed, as swap does.
9. Response: the swap body shape `{day, occasion, bike, state: "pinned", plan, moved}`.
   Reuse swap's response model.

The look's own `occasion` and `bike` do not limit where it can be applied. They are tags,
for #837's matching and the UI. Applying an "office" look to a weekend day is allowed.

## Decisions and tradeoffs

| Decision | Why | Cost if wrong |
|---|---|---|
| CRUD in a new module, apply in `closet_today_routes.py` | Apply needs that factory's `job_lock`, `_tile`, `follow_on` and notes. CRUD needs none of them. Backend packaging story 13 splits the today module later anyway. | Apply moves with story 13, as swap does |
| Core slots required at save | A look is a whole outfit. Apply would refuse a partial one anyway. | A partial look cannot be saved; easy to relax |
| Any garment status at save, only active at apply | D1: a look with a packed piece stays saved | None |
| Apply refuses a piece in the wash | Swap does, and D2 says "same refusals as swap" | The owner un-hampers it first, or picks another look |
| `last_applied_on` = the date of applying, not the target day | "Most recently applied" (#837) means recency of the owner's choice | #837 can order by the target day instead if wanted |
| No smoke-check change | Admin-only routes | None |

## Tests (TDD), in `backend/tests/test_closet_looks.py`

- **Migration:** `tests/test_migrations.py` runs upgrade, downgrade, upgrade over the new
  revision (existing test; run it locally). A model/migration parity test exists if the
  repo has one; keep it green.
- **CRUD:**
  - create returns 201 and the body;
  - list is in order and counts its statements (constant for 1 and 5 looks);
  - get; patch renames; patch replaces the garments;
  - delete returns 204 and later lookups 404;
  - each validation 422: blank or long name, bad occasion, duplicate slot, missing core
    slot, category mismatch, unknown garment.
- **Availability:** pack one piece and the list shows it `available: false` with its status,
  and the look `available: false`. Hard-delete a garment and its slot is gone from the
  look; if that was a core slot, the look is unavailable and apply returns 422 "The look
  has no …".
- **Apply:**
  - happy path: the row is pinned, the lead is the look's tiles, the reason names the
    look, `last_applied_on` is set, and a later day that now repeats the top moves (seed a
    week the way the swap tests do);
  - 404 with no row; 404 for an unknown look;
  - 409 when worn; 409 while `job_lock` is held;
  - 422 for a day outside the window;
  - 422 for a packed, untagged, turned-down or in-the-wash piece, each naming the slot;
  - the lock is cleared when not in the look;
  - the row is read `FOR UPDATE` (the statement probe pattern from
    `test_closet_backend_sweep.py`).
- **Route count:** `test_closet_response_models.py`'s route census goes up by the new
  routes (it counts `/api/closet` paths on the routers it builds). Add the looks router to
  its list and pin the new count.

## Gates

- From `backend/` with the venv:
  - `ruff format --check .`
  - `ruff check .`
  - `pyright --pythonpath <main>/backend/.venv/bin/python` (0 errors)
  - `pytest tests/test_migrations.py`
  - `pytest -n 3 tests/test_closet_*.py`
- `python3 scripts/docs-index.py check` at the root.
- CI's `neon-rehearsal` comment on the PR is read, and its schema diff must show only the
  two new tables and their indexes.
- No changelog entry: nothing visible ships until #836.

## Plan

1. Task 1 (sonnet): migration, models and migration test. Then CRUD routes, schemas,
   wiring and tests.
2. Task 2 (sonnet): the apply route and its tests.
3. Finish: Opus whole-branch review, `/code-review high`, Gemini final.
4. PR with "Closes #835". Status In review.

Separate commit, already made: `backend/CLAUDE.md`'s Closet notes are brought up to date
with #1123's rules (folded in at the coordinator's request; the file was free once #1127
merged).

## Changes from the plan gate (binding; where they differ, they win over the text above)

1. **Apply clears `alternatives`.** The owner replaced the whole outfit. `names_inactive`
   also checks alternatives on pinned rows, so a stale alternative would later unpin the
   look. Test: apply onto a day whose alternative names a packed piece. `GET /today` and
   `GET /week` must keep the day pinned and not stale.
2. **Apply locks and re-checks.**
   - Lock order: the plan row `FOR UPDATE`, then the look `FOR UPDATE`, then the look's
     garments `FOR SHARE ORDER BY id`.
   - Step 5 also checks `garment.category == slot`, with a 422 "The {slot} is no longer a
     {slot}".
   - After `load_pieces`, a missing piece is a 422 naming the slot, as swap guards it.
   - The lock exemption covers only the plan's lock piece itself
     (`str(garment.id) == str(plan.get("lock"))`), never the rest of the look.
   - `lead["look_id"]` is `str(look.id)`.
3. **Migration test parity.** In `tests/test_migrations.py`'s `_diff_against_models`, add a
   `version < "0044"` carve-out for the `looks` / `look_garments` tables and indexes, the
   same way earlier additions are carved out. Add a `0044` cycle test:
   - upgrade;
   - a garment delete cascades its look slot;
   - downgrade leaves `garment_category` and every other table in place.
4. **Route census.**
   - `DELETE /looks/{id}` declares `response_model=None` and goes in `NO_MODEL`.
   - The looks router joins the census list.
   - The pinned count becomes 47 + 6 = 53.
5. **CRUD concurrency.**
   - `PATCH` and `DELETE` read the look `FOR UPDATE`.
   - `POST` / `PATCH` catch `IntegrityError` at commit (a garment deleted mid-request),
     roll back, and answer 422 "A piece of that look is gone".
   - `PATCH` with garments deletes the old slots and inserts the new ones in that one
     locked transaction.
6. **Migration and model details.**
   - The migration uses `postgresql.ENUM(..., name="garment_category", create_type=False)`,
     and downgrade never drops the type.
   - `bike` has `server_default="false"` in both the model and the migration.
   - `slot` is part of the PK: extend `_enum_column` to pass `primary_key`, or declare it
     directly.
   - **No `ix_looks_last_applied` index.** The table holds tens of rows, and a
     `NULLS LAST` index invites false `compare_metadata` diffs. The list orders in SQL
     without it.
7. **Serialization and validation.**
   - `LookGarmentOut.name` is `str | None`.
   - `PATCH` uses `model_fields_set`: an explicit null clears `occasion` and `note`; an
     explicit null for `name`, `bike` or `garments` is a 422.
   - A garment is `available` only when it is active *and* its category equals the slot.
8. **Factory signature.** `create_closet_looks_router(factory)` takes no `today`. The has-photo
   flag comes from an `exists()` column on the garments query, so the list is 2 statements
   whatever the number of looks. The test pins that.
9. **Downstream.**
   - `swap_plan` pops `lead["look_id"]` when the piece actually changes.
   - Each garment in a look body carries `in_wash` (`in_hamper_since` set, or
     `derived_dirty`; batched for the list, not per garment), so #836 can grey a piece
     before the owner taps Apply.
   - The look-level `available` stays status, category and core slots only. Laundry is
     shown, not blocking, in the list.
10. **More tests.**
    - The lock exemption.
    - Apply keeps or recomputes the repeat and weather notes as swap does.
    - A real concurrent Wore this survives an apply, modelled on
      `test_a_wore_during_a_swap_is_kept`.
    - Signed-out requests get 401 on all six routes.
    - `PATCH` null handling; note length and blank normalization; cross-occasion apply.
    - The `neon-rehearsal` diff may carry the known
      `ALTER DEFAULT PRIVILEGES … neon_superuser` noise hunk (`backend/migrations/README.md`).
      Anything else beyond the two tables is a stop.

## Second opinion

Plan gate: Gemini via Antigravity, conversation `1d73b4ef-e58d-4b4d-926a-49aa27164528`.
Verdict **fix first**, 10 findings, all accepted. They are
folded in above as changes 1-10; finding 6's index point is accepted as "drop the index".
No denied actions.

## Execution notes

- Two sonnet tasks. Task 1 (migration, models, CRUD) had a sonnet task review: approved,
  with minors carried into the fix wave. Task 2 (apply) had no separate task review; the
  Opus whole-branch review read it in full.
- `GET /looks` takes 4 statements, not 2: `in_wash` (change 9) needs `derived_dirty`'s
  profile read and its grouped wear count. The count is still constant in the number of
  looks, and a test pins it.
- When a look's piece is missing after `load_pieces`, apply answers 422 "The {slot} is not
  available".

## Finish review

- **Opus whole-branch review:** approve with minor.
  - It read apply next to `swap_plan` in full: same guards in the same order, same piece
    checks, same notes and `follow_on`.
  - No lock cycle against Wore this, swap, look PATCH/DELETE, the garment routes or
    laundry.
  - Migration purely additive, with an empty model diff at 0044. It reverted the
    alternatives clear and two tests failed.
  - Important: no `backend/CLAUDE.md` entry (fixed, F2).
  - Minors: a PATCH-versus-garment-delete deadlock that would surface as a 500 (fixed,
    F3); the column assertion in the migration test (F5); the missing-piece 422 untested
    (F5); the Task 1 carry-overs (F4, F5).
- **`/code-review high`:**
  - Important: apply left the replaced plan's metadata in place (`shared_top`, `short`,
    the model note), so the UI would describe an outfit the planner never chose. Fixed, F1.
  - Nits: `look_id` is not restored when a swap goes back to the look. **Rejected**:
    `look_id` is documented as a hint (F2), and #837 orders by `looks.last_applied_on`, not
    by plan bodies.
  - Nits fixed: strict write types giving list-shaped 422s (F4); no module docs (F2); a
    PATCH category race (F3).
- **Gemini final review:** **skipped, quota.** The five-hour quota was at 4% against a 10%
  minimum, resetting 2026-12-15T01:36Z. The plan gate's ten findings were all folded in
  before building.
- **`/security-review`:** not run. These are admin-only routes behind `require_admin` with
  no new auth, secret or deploy surface; 401 when signed out is tested on every route.
- **Fix wave (F1-F5):** four commits. A scoped sonnet re-review found all five addressed
  and no new breakage. Notes:
  - F1 keeps `funnel`, `photos`, `ranked_by`, `picked_by` and `answered_by`, because
    Insights reads stored funnels. After an apply they describe the planner's pool for that
    day, not the look.
  - A non-bool `bike` still gets pydantic's list-shaped 422.
