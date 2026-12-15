---
type: design
status: planned
kind: feature (pure solver + admin routes + admin page), additive migration
mode: gated
---

# Closet trip packing planner (epic #814, spike #815)

Decisions from spike #815. Line numbers are from `main` at `ef17ed80`. The repo is public:
no real garment names or destinations in this doc, tests or fixtures. (Not to be confused
with the dark Travel log being removed under #818; this is the Closet's `travel` occasion.)

## Problem

The Week engine spreads wear out (`repeat_top_days`, `repeat_outfit_weeks`). Packing wants
the opposite: the fewest bottoms, shoes and layers that dress every day of a trip in its
weather and occasions.

## What exists

- Slots are `garment_category`: outer, mid, top, bottom, shoes, accessory. Core slots are
  top, bottom, shoes. `LAYER_RULES` (`closet.py:109-113`) adds mid and outer from the
  morning low; a big day swing adds a mid (`SWING_LAYER`).
- `closet.py` is pure (in `PURE_MODULES`, `tests/test_physical_imports.py`). `candidates`,
  `slot_pool`, `targets`, `layer_slots`, `template` work on `Piece` lists and a `Request`.
- Repeat rules come in through `Request`, not the profile: `repeat_top_days=0` and
  `repeat_outfit_weeks=0` turn them off, and `Piece(last_worn=None, wears_30=0)` keeps home
  history out of scoring.
- What-if (`GET /api/closet/whatif`) already plans from a typed `WeatherRead(typed=True)`
  and stores nothing.
- `weather.py` takes any coordinates but is NWS (US only) with storage keyed to the home
  gridpoint, and there is no geocoding anywhere.
- Marking pieces `packed` drops them from home plans (`load_pieces` loads active only).

## Decisions

### D1. A pure capsule solver in `closet_trip.py`

Per trip day: build a neutral `Request` (the day's occasion, bike false, repeat rules off,
nothing excluded) and a typed read; take each slot's eligible pool from `slot_pool`.
The cover slots use strict pools and relax only an empty one, only until it holds a piece
(the first relax step that adds one; `min_pool=1`, amended by #1143); tops keep relax-to-3.

Then, per reusable slot (bottom, shoes, mid, outer, in that order), choose a capsule by
greedy set cover: a piece covers the days whose pool contains it; repeatedly take the
piece covering the most uncovered days, ties broken by the existing candidate sort (score,
then name, then id). Tops are one per day by default; with "laundry every N days" set, tops
are reused after N days, so a 10-day trip with laundry every 4 packs 4 tops.

Finally assemble each day with `template` restricted to the capsule. Deterministic for the
same inputs. A day the capsule cannot dress (a slot short even after relaxation) is
returned as a named gap, never silently dropped.

Why greedy and not an exact solver: trips are under ~3 weeks and pools are small; greedy set
cover is near-optimal here, explainable ("these shoes cover 9 of 10 days") and testable by
hand. Cost: it can pack one piece more than optimal in a contrived case.

### D2. Trips are saved

`closet_trips` (id, name, starts_on, ends_on, days JSONB `[{day, occasion, low, high}]`,
laundry_every int NULL, plan JSONB, swaps JSONB, checked JSONB, created_at). Additive
migration. Saved because the epic needs checkmarks and manual swaps to survive a reload on a
phone, and a trip is planned days before it starts. A re-plan keeps swaps and checkmarks
for pieces still in the capsule.

### D3. Temperatures are typed per day; fetched forecasts are deferred

Each day takes a low and high (prefilled from the first day for the rest). NWS covers only
the US, needs a geocoder this repo doesn't have, and forecasts reach about a week, shorter
than the planning lead. Fetching is filed as a `deferred` story, not built.

### D4. Home history is untouched

The solver and routes never call `make_plan`, `store`, `make_week` or a Review write, and
never change `garments.status` (no `packed`). Pieces actually worn on the trip are logged
with Wore this (and, once #808 ships, backfill). A test asserts `outfit_plans`, `wears` and
`garments.status` are unchanged after planning a trip.

### D5. UI

`/admin/closet/trips` and `/admin/closet/trips/:id`: a form (name, dates, per-day occasion
and low/high, laundry every N), then the day-by-day outfits and the packing list grouped by
slot with checkboxes, and a per-slot swap from the day's eligible pool. Reached from the
Week page header ("Plan a trip") and, once #808's More sheet exists, from there.

## Stories (sub-issues of #814, in build order)

1. **Closet packing: capsule solver** — `closet_trip.py`, added to `PURE_MODULES`; tests for
   coverage, determinism, laundry interval, layer days, a gap day, and no home history.
2. **Closet packing: saved trips and routes** — migration, CRUD, plan/re-plan, swap, check
   items; the "home history unchanged" route test. Waits on 1.
3. **Closet packing: Trips page** — create/edit form, day outfits, checklist, swaps, the Week
   header link. Changelog entry. Waits on 2.
4. **Closet packing: fetched destination forecast** (`deferred`) — geocode a destination
   and prefill lows/highs inside the forecast horizon; US-only caveat. Not scheduled.

## Ship notes

One additive migration (story 2). Closet epics #806, #808 and #810 also add migrations;
take the next free number at build time.

## Smoke check

None: admin-only routes.
