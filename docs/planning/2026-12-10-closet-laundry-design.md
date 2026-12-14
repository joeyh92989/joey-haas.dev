---
type: design
status: done
kind: feature (backend rule + admin UI), additive migration
mode: gated
---

# Closet laundry state (epic #806, spike #807)

Decisions from spike #807. Line numbers are from `main` at `ef17ed80`. The repo is public,
so no real garment names appear in this doc, the tests or the fixtures.

## Problem

A garment in the hamper stays eligible for Today, Week, SwapSheet and the nightly week
plan. The only way to keep it out is a per-day "Not today", repeated every morning until
laundry day. `GarmentStatus` (`backend/models.py:912-918`) is where a garment *is*
(active, packed, listed, gone); nothing says whether it is clean.

## Scope

**In:** a hamper flag per garment; a picker rule that keeps hamper pieces out of every
pool; "Needs wash" on Today and on the garment page; a hamper count and a one-tap
"Did laundry" with Undo; a stale label for planned days that name a hamper piece;
per-category wears-before-wash thresholds (last story, optional).

**Out (epic):** care labels, wash-cycle reminders, dry-cleaning costs.

## Decisions

### D1. A nullable column, not a new `GarmentStatus` value

`garments.in_hamper_since timestamptz NULL` (null means clean) and
`garments.last_washed_on date NULL`. Migration is additive (next free number at build
time; 0038 today).

Why: clean/dirty is orthogonal to where a garment is. A packed shirt can be dirty. A new
enum value would change every `status == active` branch: Review's cull and tiles,
`require_active` (Wore this would refuse a dirty piece), `HAND_STATUSES`,
`GarmentCountsOut`, the frontend filter, table and form, plus an `ALTER TYPE` in an
autocommit block. Two columns touch `load_pieces`, one rule row and `read_row`.

Cost: "dirty" is one more thing a reader of `Garment` must know about besides `status`.

### D2. A `laundry` row in `closet.RULES`, right after `turned_down`, never relaxed

Not a pre-filter in `load_pieces` the way `packed` is. As a rule row, the funnel shows it
as a stage with counts ("3 in the wash"), so a short slot explains itself, and
`slot_pool`, `funnel`, `candidates`, SwapSheet and the nightly job (#560) all pick it up
with no second change. It joins `turned_down`, `held`, `bike` and `repeat` as never
lifted by `_relax`.

Two places that test exclusions by hand must learn it too, or they drift: the footnote's
`skipped` count (`closet.py:586-600`) and `adminCopy.js:368-380` (the rule label map).

### D3. Planned days: a `laundry` stale label, handled like `inactive` but worded for it

- `read_row` gains `stale: "laundry"` when a stored row names a hamper piece.
- Projected rows: re-planned like any stale row (nightly job and `GET /today` both do
  this already through `keeps_valid` / `read_row`).
- Pinned rows: **not** unpinned on the Week page; the day shows "A piece is in the wash"
  so the owner can wash it in time or swap. On `GET /today` a pinned row with a hamper
  piece is unpinned and re-planned with its own note ("Unpinned: a piece is in the
  wash"), not `UNPINNED_NOTE`, which says the piece left the closet.
- Worn rows: never stale (unchanged).

### D4. Wore this still accepts a hamper piece

The owner knows what they put on. `require_active` is unchanged; wearing does not clear
the hamper flag.

### D5. v1 is manual; thresholds come last and are derived, not stored

Stories 1-3 ship "Needs wash" and "Did laundry" only. Story 4 adds
`closet_profile.wears_before_wash` (JSONB keyed by category, like `sizes`) and derives
dirty at read time in `load_pieces`: wears since `last_washed_on` (or ever, if null) ≥ the
category's threshold. A derived piece counts as in the hamper everywhere D2 and D3 apply.
Changing a threshold then needs no backfill. A category with no threshold never goes in
by itself.

### D6. "Did laundry" clears everything in one tap, with Undo

`POST /api/closet/laundry` clears `in_hamper_since` and sets `last_washed_on = today` on
every hamper piece, returning the ids it changed. Undo posts those ids back
(`POST /api/closet/laundry/undo`), restoring the previous `in_hamper_since` and
`last_washed_on`. No browser confirm (lint-enforced); the Undo is the safety net, as in
Review.

## Stories (sub-issues of #806, in build order)

1. **Closet laundry: hamper columns and the laundry rule** — migration, `load_pieces`,
   `RULES` row, footnote `skipped`, rule label, `read_row` stale label, Today's unpin
   note. Backend only, plus the `adminCopy` label. Tests: a hamper piece is in no pool, the
   funnel shows the stage, the footnote counts it, a projected row with one is stale, a
   pinned one is unpinned on Today only.
2. **Closet laundry: hamper and laundry-day routes** — `POST`/`DELETE
   /api/closet/garments/{id}/hamper`, `POST /api/closet/laundry`, `POST
   /api/closet/laundry/undo`, hamper count on the garments list. Waits on 1.
3. **Closet laundry: Needs wash and Did laundry in the admin** — "Needs wash" beside "Not
   today" on Today's slot rows and on the garment page; hamper badge on Closet tiles and a
   hamper filter; "Did laundry (N)" with Undo on the Closet page; Week's "A piece is in the
   wash" stale copy. Changelog entry. Waits on 2.
4. **Closet laundry: wears-before-wash thresholds** — profile field, derivation in
   `load_pieces`, Profile page inputs per category, a "goes in the wash after N wears"
   hint on the garment page. Changelog entry. Waits on 3.

## Ship notes

One additive migration (story 1); story 4 adds one more profile column. No data is
dropped or rewritten. The backlog's Closet epics #808 and #810 also want a migration in
the same weeks: take the next free number at build time.

## Smoke check

None: admin-only routes. `smoke.sh` needs no change.
