---
type: plan
status: done
issue: 846
pr: 1151
epic: 814
kind: feature (additive migration + admin routes)
mode: auto
---

# Closet packing: saved trips and routes (#846, epic #814)

Design: [`2026-12-10-closet-packing-design.md`](2026-12-10-closet-packing-design.md) (D2, D4). Solver:
`backend/closet_trip.py` (#845, PR #1141) with strict cover pools
([`2026-12-14-capsule-strict-pools-design.md`](2026-12-14-capsule-strict-pools-design.md), #1143).
Backend only; the Trips page is #847. The repo is public: no real garment names or destinations in
tests or fixtures.

## Problem

A trip is planned days ahead and checked off on a phone. The solver is pure and stores nothing, so
nothing survives a reload. This story saves trips and adds the routes: CRUD, plan and re-plan,
swap a day's piece, check items off.

## Scope

In:
- Migration `0046` (head is `0045`; if another lane lands a `0046` first this becomes `0047`
  on top of it): `CREATE TABLE closet_trips`. Additive, no child table.
- `ClosetTrip` model; `closet_trips_schemas.py`, `closet_trips_routes.py`; wiring in `main.py`.
- One public pure helper in `closet_trip.py` for a day's eligible pool (the swap route needs it).
- Tests, `backend/CLAUDE.md` bullet, `backend/README.md` line, allowlists, schema-check head pin.

Out: the page (#847), fetched forecasts (deferred), any change to the solver's choices.

## Solution

```mermaid
flowchart LR
  P["POST /trips/{id}/plan"] --> L["load_pieces (active garments)"] --> S["plan_trip (pure)"] --> J["closet_trips.plan JSONB (ids only)"]
  W["PUT .../swaps"] --> V["day_pool check"] --> J2["closet_trips.swaps JSONB"]
  K["PUT .../checked"] --> J3["closet_trips.checked JSONB"]
  J & J2 & J3 --> R["read: join garments, apply swaps, group by slot"]
```

### Table (D2)

`closet_trips`: `id uuid pk`, `name varchar(80) not null`, `starts_on date not null`, `ends_on date
not null` (check `ends_on >= starts_on`), `days jsonb not null` (`[{day, occasion, low, high}]`),
`laundry_every int null` (check null or `>= 1`), `plan jsonb null`, `swaps jsonb not null default
'{}'`, `checked jsonb not null default '[]'`, `created_at timestamptz default now()`; index
`ix_closet_trips_starts_on (starts_on)`. No foreign keys: JSON holds garment ids, so a hard-deleted
garment cannot cascade into a trip; the read shows such a piece as `available: false` (named only by id)
instead of breaking the trip. Downgrade drops the table.

Shapes (stored ids only, so a rename or a new photo shows up on the next read):
- `plan`: `{"laundry_every": int|null, "days": [{day, occasion, low, high, outfit: {slot: garment_id},
  relaxed: {slot: [step]}, gaps: [slot]}], "capsule": [{slot, id, days: [iso]}]}`.
  `plan` is null until the first plan.
- `swaps`: `{iso_day: {slot: garment_id}}`.
- `checked`: `[garment_id]`.

### Routes (admin only, `/api/closet`, `response_model` on all)

| Route | Does |
|---|---|
| `GET /trips` | summaries, `starts_on` desc: counts of days, packed, checked, gaps; `planned`, `stale` |
| `POST /trips` | create (201), unplanned. Body `name, starts_on, ends_on, days, laundry_every` |
| `GET /trips/{id}` | full read |
| `PATCH /trips/{id}` | any of the create fields; row `FOR UPDATE`; the plan is kept and the read says `stale` |
| `DELETE /trips/{id}` | 204 |
| `POST /trips/{id}/plan` | plan or re-plan (below), returns the read |
| `PUT /trips/{id}/swaps` | `{day, slot, garment_id}`; `garment_id: null` clears that swap |
| `PUT /trips/{id}/checked` | `{garment_id, checked: bool}` |

Validation (all plain 422 messages, loose write bodies like `closet_looks_schemas.py`): name 1..80;
`days` is exactly one entry per date from `starts_on` to `ends_on`, in order, at most 31 days;
occasion in `closet.OCCASIONS`; integer `low <= high` within -60..130 F; `laundry_every` null or
1..31. A swap needs a planned trip, a day in the plan, a slot in that day's slots, and a piece that is
active and in the day's eligible pool for that slot. A check needs a garment that is on the packing list.

### Plan and re-plan (D1, D2)

`POST /trips/{id}/plan`: lock the trip row `FOR UPDATE` (`populate_existing`), read the pieces with
`closet_today_routes.load_pieces` (active garments, one pass), `plan_trip(pieces, days, laundry_every)`,
write `plan`. Pure compute, no HTTP or model call, so no transaction release is needed (#645).
It then keeps what still holds:
- **swaps**: kept when the day is still in the trip and the swapped piece is still active and in that
  day's eligible pool for the slot; dropped otherwise.
- **checked**: kept for garments still on the new packing list; dropped otherwise.

"Still packed" is judged on the packing list, not the solver's capsule alone: a swapped-in piece is
packed because the owner chose it, so a kept swap keeps its piece packed.

**Packing list** (read time, not stored): the pieces in the *effective* outfits (plan outfit with swaps
applied), grouped by slot in `SLOT_ORDER`, each with the days it is worn and its `checked` flag. A piece
swapped out of its last day drops off the list. `checked` stays stored until the next re-plan so a swap
back restores the tick; the read shows ticks only for listed pieces.

**stale**: true when the stored `plan` was made from other `days` or `laundry_every` than the trip now
holds (compared field by field). The page can offer Re-plan.

### D4 and "never packed"

The trip routes import neither `make_plan`, `store`, `make_week` nor any Review write, and write only
`closet_trips`. They never set `garments.status`, so no piece becomes `packed`. Tests: snapshot
`outfit_plans`, `wears`, `garments` (status and every column) and `garment_decisions` before and
after create, plan, re-plan, swap and check, and assert equality; assert no garment is `packed` after
a plan; an import-level test that `closet_trips_routes` does not import the plan writers.

### Locking (backend/CLAUDE.md conventions)

Trip writes (`PATCH`, `DELETE`, plan, swap, check) read the trip row `FOR UPDATE` with
`populate_existing=True`, so two phones checking items off serialise and neither loses a tick (a JSON
column is replaced whole). The garments are read-only inputs here; there is no FK, so nothing to hold
`FOR SHARE`. The routes take neither `job_lock` nor `wore_lock`: they touch no plan row and no wear, so
they cannot race Wore this or the week planner (#1027, #1123).

## Decisions (my call, auto)

- **D1:** create is separate from plan. A saved-but-unplanned trip is a valid state (days typed first,
  planned later), and re-plan is the same call as the first plan.
- **D2:** `plan` stores ids and the solver's output, not names, so the read is always current.
  Rejected: storing the full tile bodies (stale names, bigger rows).
- **D3:** swap eligibility is the solver's own pool for that day and slot (strict for cover slots,
  relax-to-3 for tops, as `plan_trip` builds it), exposed as `closet_trip.day_pool`. Rejected: any
  active piece of the category (would allow a winter coat on a hot day).
- **D4:** swaps and checks are keyed by ISO day and garment id in JSON, not rows: a trip is under ~31
  days and one owner; a child table would add locks for nothing.
- **D5:** no `updated_at`: nothing reads it, and the design's column list stands.

## Tasks (one Sonnet implementer at a time, TDD)

1. **Migration and model.** `0046_closet_trips.py` (docstring as `0044`), `ClosetTrip` in `models.py`,
   head pin in `tests/test_schema_check.py`, a `0046` cycle test in `tests/test_migrations.py` in the
   style of the `0045` one (upgrade, columns and checks, downgrade drops only this table), and the
   autogenerate-drift entries `test_migrations.py` needs for a new table.
2. **Pool helper.** `closet_trip.day_pool(pieces, trip_day, slot) -> list[Scored]` (neutralise as
   `plan_trip` does, same pool and rank as `_build_day`; raises `ValueError` for a slot the day lacks).
   Refactor `_build_day` to share it. Tests in `tests/test_closet_trip.py`: parity with `plan_trip`'s
   ranked pool, determinism, purity gate still green.
3. **Schemas and CRUD.** `closet_trips_schemas.py`, `closet_trips_routes.py`
   (`create_closet_trips_router(factory)`): list, create, get, patch, delete, with the read builder
   (unplanned read first; planned read in task 4), `main.py` include, and the allowlists
   (`test_closet_response_models.py` router tuple and route count, `test_rest_response_models.py` if it
   lists routers). Tests `tests/test_closet_trips.py`: validation 422s, 404s, list order, lock on patch.
4. **Plan and re-plan.** `POST /trips/{id}/plan`, the packing-list read, `stale`, swap and check
   carry-over on re-plan. Tests: plan stores ids, gaps reported, re-plan keeps a still-valid swap and
   tick and drops an invalid one, `stale` after a PATCH of days.
5. **Swap and check, D4.** `PUT /swaps`, `PUT /checked`, the D4 invariance test, the never-packed test,
   the import test, a concurrency test that two check calls both land. Docs: `backend/CLAUDE.md` bullet
   next to "Trip capsule solver" (and edit that bullet's "no routes yet"), `backend/README.md` line.

Acceptance: the issue's four boxes; `pytest` for the new and touched test files, the full backend
suite once, `tests/test_migrations.py`; `ruff check`, `ruff format --check`, pyright on touched files.

Ship notes: one additive migration (CREATE TABLE only; nothing dropped or rewritten, so no data stop).
It runs on deploy through the repo's usual migration step. Smoke check: none, admin-only routes. A PR
that changes `smoke.sh`-pinned output: none.

## Second opinion

Plan gate (`gemini-4-carbon-medium`): skipped (quota, resets 08:24Z), wrapper exit 5.

### Catch-up review, 2026-12-21

Gate: final review (catch-up 2026-12-21, PR #1151 merged as 00c97d4b). Model: gemini-4-neon-high. Conversation: cda26eb6-3dad-4450-a309-542e220a9d26 (batched: PRs #1151, #1232). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed. Both migrations (0046, 0047) only create tables; no finding concerns data loss or a migration fault.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `kept_swaps` on re-plan keeps a swap that now equals the new plan's own piece | Important (Gemini); Minor (verified in `trips_routes.py`: a swap shows as swapped, nothing breaks) | noted |
| 2 | `load_pieces` runs four extra queries under the `FOR UPDATE` trip lock | Important (Gemini); Minor (verified: single-user admin table) | noted |
| 3 | `session.refresh(trip)` after commit adds a query and can 500 on a racing delete | Important (Gemini); Minor (verified: single owner) | noted |
| 4 | The plan's swap-pool rationale is partly wrong; `min_pool=1` is strict for cover slots | Important (Gemini); Minor (verified: a design choice, no data risk) | noted |
| 5 | `plan_json()` stores `capsule`, which nothing reads | Minor | noted |
| 6 | A piece that changed category can appear under two slots | Minor | noted |
| 7 | PATCH validates before the lookup, so 422 vs 404 differs by payload | Minor | noted |
| 8 | Test gaps in the signed-out 401 test and one tautological assert | Minor | noted |
| 9 | No `jsonb_typeof` or span bounds in 0046; index order differs from the list sort | Minor | noted |

Bugs filed: none.

## Final review

Opus whole-branch review (dispatched from Sonnet). Verdict: ready after one Important fix; no Critical findings.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | A real city and a near date in the 0046 migration test | Important | accepted: neutral name and date |
| 2 | D4 test did not assert status codes, plan result or DELETE | Important | accepted: every call asserted, DELETE added |
| 3 | D4 snapshot missed tables the plan path reads | Important | accepted: row count and hash of every table but `closet_trips` and `alembic_version` |
| 4 | Gaps stale after a swap fills one | Minor | accepted: `day_gaps` |
| 5 | A tick on a swapped-out piece could not be removed | Minor | accepted: unticking allowed for any stored tick |
| 6 | Swap to the plan's own piece stored as a swap | Minor | accepted: the swap is dropped |
| 7 | Non-list `days` got a pydantic 422 | Minor | accepted: plain 422 |
| 8 | `clean_date` accepted ISO-week dates | Minor | accepted |
| 9 | Concurrent-check test may not prove the lock | Minor | noted: the SQL-capture tests are the guard |
| 10 | Carry-over test covered one drop reason | Minor | accepted: pool-miss case added |
| 11 | Docs drift | Minor | accepted |
| 12 | Hand-seeded swap the API cannot create | Minor | accepted |

Gemini final review (B-tier: migration and data access, `gemini-4-neon-high`): skipped (quota, resets 08:24Z), wrapper exit 5.
