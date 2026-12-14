---
type: plan
status: done
kind: feature (admin API)
mode: auto
---

# Closet laundry: hamper and laundry-day routes (#830)

Story 2 of epic #806. Design D6:
[`2026-12-10-closet-laundry-design.md`](2026-12-10-closet-laundry-design.md). Builds on #829
(migration 0038, `garments.in_hamper_since` / `last_washed_on`, merged in #880).

## Scope

**In:** four admin routes and a hamper count on the garments list. **Out:** UI (#831),
thresholds (#832).

## Decisions (my call, auto mode)

- **Routes live in `backend/closet_routes.py`** beside the other `/garments/{id}` writes.
  All admin-only (the router's existing `require_admin`), none in `JOB_ROUTES`
  (`tests/test_job_token.py` pins that list: it must not change).
- `POST /api/closet/garments/{id}/hamper` sets `in_hamper_since = now()` if null (idempotent:
  already in the hamper keeps its time), answers the garment (`GarmentOut`). 404 unknown id;
  409 when the garment is not `active` or `packed` (a listed/gone piece has no laundry).
  `DELETE` clears it (idempotent), answers the garment. Neither touches `last_washed_on`.
- `GarmentOut` gains `in_hamper_since` and `last_washed_on` (read-only; `GarmentPatch` must
  not accept them, so a PATCH cannot sneak a value).
- **Undo is server-side**, like Review's (`closet_settings["review.undo"]` pattern), so the
  client never sends timestamps: `POST /api/closet/laundry` locks the hamper rows
  (`FOR UPDATE`), records `{washed_on, pieces: {id: {in_hamper_since, last_washed_on}}}`
  under `closet_settings["laundry.undo"]`, clears `in_hamper_since`, sets
  `last_washed_on = owner_today()`, and answers `{ids, washed_on}`. An empty hamper answers
  `{ids: [], washed_on}` and leaves any earlier undo record alone.
- `POST /api/closet/laundry/undo` takes `{ids}` (the ids the laundry call answered). It
  restores only ids that are in the stored record **and** still read as that laundry left
  them (`in_hamper_since` null and `last_washed_on == washed_on`): a piece put back in the
  hamper since, or washed again, is skipped. Answers `{restored: [ids], skipped: n}`, then
  clears the record. No record → 409 "Nothing to undo". This is the "partial set" case.
- **Hamper count:** `GarmentCountsOut` gains `in_hamper` (active and packed pieces with
  `in_hamper_since` set), computed in the same counts query `list_garments` already runs.
- Owner's day comes from `owner_today()` (as feedback does); tests freeze that one function.

## Tasks

1. **Schemas** (`closet_schemas.py`): `GarmentOut` fields, `GarmentCountsOut.in_hamper`,
   `LaundryOut {ids, washed_on}`, `LaundryUndoIn {ids}`, `LaundryUndoOut {restored, skipped}`.
   Frontend fixtures that pin `GarmentOut`/counts shapes get the new keys if a test asserts
   them (grep `frontend/src/testing` and `backend/tests/fixtures`).
2. **Hamper routes + tests** (new `backend/tests/test_closet_laundry.py`): set, idempotent
   set keeps the time, clear, 404, 409 for listed/gone, PATCH ignores the fields.
3. **Laundry + undo + tests:** clears all and sets `last_washed_on`; answers ids; empty
   hamper; undo restores both columns exactly; undo after a partial set (one piece back in
   the hamper, one washed again) skips them; second undo 409; the record is per laundry
   run (a second laundry replaces it).
4. **Counts + test:** `in_hamper` on `GET /garments`.
5. **Preflight:** `test_closet_laundry.py`, `test_closet_routes*.py` / whatever covers
   `/garments`, `test_job_token.py`, `test_public_outputs.py` (closet is admin, but run it),
   ruff; frontend vitest on any fixture touched.

## Ship notes

No migration (0038 is live). Admin only: no smoke, no changelog (that comes with #831).

## Smoke check

None.
