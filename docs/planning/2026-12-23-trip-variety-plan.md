---
type: plan
status: planned
issue: 1290
epic: 814
kind: feature (pure solver, admin routes, admin page), no migration
mode: auto
---

# Closet packing: outfit variety on trips (#1290, epic #814)

Change 1 of [the trips brief](2026-12-21-closet-trips-brief.md). It changes the reuse-first goal of
[the packing design](2026-12-10-closet-packing-design.md) (D1): the trade is a fuller bag.

Second opinion: not run (low-risk). No migration, admin routes only.

## Decisions (my calls)

### Pack light (my call: include it)

One checkbox on the trip form. On, the solver runs today's code unchanged (set cover for bottoms,
shoes, mids and outers; today's top order). Off is the new default.

Stored without a migration, as `"pack_light": true` on each entry of the trip's existing `days` JSON,
written only when on. `days` entries are read through `DAY_KEYS`, so the extra key is ignored
elsewhere. A trip saved before this change has no key and reads as off. The stored plan records
`"pack_light": true|false`; a plan without the key was made before this change.

### Old trips (my call)

They open as stored and are not marked stale. A re-plan gives them the new variety behaviour, since
the old behaviour is the problem this story fixes. Swaps and ticks that still hold are kept. The
owner can turn Pack light on to get the old behaviour.

### Wearing a top again (my call)

A top is **suitable** for a day when it is in that day's pool, in season for the day's month, and not
graphic (on every occasion, not only the office).

A suitable top can be worn again while it has fewer than `TOP_WEAR_LIMIT = 2` wears since its last
wash.

- **No laundry interval:** there is no wash on the trip, so each top is worn on at most 2 days.
- **Laundry every N days:** a top last worn N or more days ago is washed, and its count starts again.

Order for each day:

1. A washed suitable top already packed (laundry set only).
2. A suitable top not yet packed, in rank order.
3. A packed suitable top with a wear left, least recently worn.
4. A graphic or out-of-season top, in the same three steps.
5. When every top in the pool is at its limit, suitable first, then least recently worn. This is a
   missed limit.

### Mids and bottoms

- `MID_DAY_LIMIT = 2` and `BOTTOM_DAY_LIMIT = 2` days per trip. A laundry interval does not change
  them.
- Days are assigned by bipartite matching with a capacity per piece (augmenting paths), the days with
  the fewest choices first, so the limit is met whenever the pools allow it. A day prefers a piece
  already packed, then rank order. The bag is kept small, though not guaranteed smallest.
- A day that cannot be matched takes the least-worn piece in its pool. No gap comes from a limit.
- Then an arranging pass removes the same mid and bottom on consecutive days, by exchanging pieces
  between days or moving a day to a piece with a wear left. It never pushes a piece over its limit.
- Outer layers and shoes keep today's set cover and may repeat every day.

The solver stays pure and deterministic.

### Missed limits

Computed when the trip is read, from the effective outfits (swaps applied), for plans made with
`pack_light: false`. `TripOut.missed` is a list of `{slot, limit}` in slot order for `mid`, `top` and
`bottom`. Old plans and Pack light plans give an empty list. The top count honours the plan's laundry
interval.

## API

- `TripIn` and `TripPatch` take `pack_light` (boolean; anything else is a 422). A patch that omits it
  keeps the trip's value, including when it replaces `days`.
- `TripSummary` adds `pack_light: bool`. `TripOut` adds `missed`.
- `is_stale` is also true when the plan's `pack_light` differs from the trip's.
- `day_pool`, the swap route and the pool route do not change.

## Page

**Trip form.** Under the laundry field, a checkbox with the existing checkbox style. Unchecked by
default; an edited trip shows its stored value.

- Label: `Pack light`
- Note: `Packs the fewest pieces. The same bottoms and mid layers can repeat every day.`

**Trip page.** Below the stale notice, one plain line per missed limit, in the same text style. Hidden
when `missed` is empty or absent.

- `mid`: `A mid layer is worn on more than 2 days. Not enough of them fit this trip.`
- `top`: `A top is worn more than 2 times without a wash. Not enough of them fit this trip.` with a
  laundry interval, and `A top is worn on more than 2 days. Not enough of them fit this trip.` without.
- `bottom`: `A bottom is worn on more than 2 days. Not enough of them fit this trip.`

The number comes from `limit`. A swap can also cause one of these, so when a swap is the cause the
second sentence is still shown; it is accepted as close enough for an owner-only page.

## Tasks

1. **Solver** (`backend/closet/trip.py`, `backend/tests/test_closet_trip.py`): constants,
   `plan_trip(..., pack_light=False)`, matching, arranging pass, top rule, a pure `missed_limits`
   helper. Test-first.
2. **Routes and schema** (`backend/closet/trips_routes.py`, `trips_schemas.py`,
   `backend/tests/test_closet_trips*.py`): storage, stale, read, plan. Depends on 1.
3. **Page** (`AdminClosetTripForm.jsx`, `AdminClosetTrip.jsx`, `content/adminCopy.js`, their tests,
   `e2e/closet-mocks.js`, `frontend/changelog.md`). Depends on 2.

## Out of scope

Weather warnings, wet and snow, laundry marks (#1291), forecasts, colour matching, Today and Week.
