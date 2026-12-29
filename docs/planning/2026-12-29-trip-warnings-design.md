---
type: design
status: done
pr: 1356
issue: 1291
epic: 814
kind: feature
mode: auto
---

# Closet trips: wet, snow, too-cold and laundry warnings

Story #1291, change 2 of `2026-12-21-closet-trips-brief.md`.

## Problem

The trip planner treats every day as dry, never says when a packed piece is not
warm enough, and ignores the hamper.

## Scope

In: rain and snow on each trip day, a too-cold warning for shoes and outer
layers, a "Needs washing" mark on the packing list.
Out: fetching the forecast (#848), Today and Week, the sandbox answers file, a
migration.

## Solution

```mermaid
flowchart LR
  F[Form: rain, snow per day] --> J[days JSON]
  J --> P[plan_trip: boot on snow, warm enough first]
  P --> S[stored plan]
  S --> R[read: cold slots per day, needs_washing per piece]
  H[garments: hamper stamp and wears] --> R
```

- **Storage.** `wet` and `snow` are written on a `days` entry and a plan day only
  when true, beside `pack_light`. A trip saved before has neither, compares
  equal and is not stale. Changing either makes the plan stale.
- **Planner.** `TripDay` gains `wet` and `snow`, both false by default, and
  passes them to the typed `WeatherRead`. Scoring (`closet/domain.py`) is
  untouched.
- **Snow.** A snow day's shoe pool is narrowed to boots when it holds one, so
  set cover must pack a boot for that day.
- **Warm enough first.** Shoe and outer pools are narrowed to pieces warm
  enough for the day when any is, so a warning means the fitting pool had
  nothing warm enough. Swaps still choose from the full `day_pool`.
- **Too cold.** Computed at read from the effective outfit (swaps applied):
  `target - warmth >= 2` for shoes, `>= 1` for outer. A piece with no warmth
  never warns. `day_plans[].cold` lists the slots.
- **Needs washing.** Computed at read: the hamper stamp or the derived wear
  count (`derived_dirty`). `packing[].items[].needs_washing`.

## Decisions (my calls)

1. **Rain changes no pick.** The day says "Rain" and the value is kept for the
   forecast story. No garment records water resistance, so guessing it from
   names would be unreliable, and scoring is shared with Today and Week.
2. **Warm enough first, in the planner.** Without it set cover can pack light
   sneakers on summed score and then warn about them while boots sit at home.
   The cost: a re-plan of a cold trip may pick different shoes or outer layer.
3. **Boot before warmth on a snow day** when both cannot be had.
4. Warnings and the wash mark are read from the current closet, never stored, so
   a swap or a wash clears them without a re-plan.
5. **An explicit swap wins** over a day later marked snow; the row says
   "Swapped".
6. **A piece with no warmth tag never warns.**
7. **The pool reaches past the strict rules for a boot or a warm pair.** A
   sneaker inside the formality band would otherwise keep a warm boot just
   outside it, or missing a tag, out of the plan and the swap sheet, with no way
   to clear the warning.
8. **A trip planned before this change can show a warning** although a re-plan
   would pick a warmer piece. A re-plan or a swap clears it. Such plans are not
   marked out of date: the acceptance criterion forbids that.

## UI

Mockups: `mockups/2026-12-29-trip-warnings/` (not in git). Chosen:
`a-ruled-lines.html` (my call). It reuses the Days tab's note lines and one mono
line, so it adds no new class shape to contrast-test.

Rejected: `b-boxed-words.html` (boxes, a card edge and a shaded row). It scans
faster but needs new styles and a new tint, and wraps the phone day header.

- Form: native "Rain" and "Snow" checkboxes in a "Weather" column, stacked under
  High on a phone.
- Day header: "Rain" / "Snow" as mono words after the temperatures.
- Cold day: a note line under the slots and a "Not warm enough" line under the
  piece.
- Packing: one line per cold slot at the top; a "Needs washing" line under the
  name.

## Sources

`backend/closet/trip.py`, `backend/closet/trips_routes.py`,
`backend/closet/domain.py` (`score`, `targets`, `SNOW_BOOT_BONUS`),
`backend/closet/wardrobe/wash.py` (`derived_dirty`),
`docs/planning/2026-12-23-trip-variety-plan.md`.

## Open questions

None.

## Smoke check

Deploy API smoke; no public route changes. The static site can deploy before the
API, so the page treats a missing `cold`, `wet`, `snow` or `needs_washing` as
empty or false.

Second opinion: not run (low-risk, admin only).

## Tasks

1. **Backend** (`closet/trip.py`, `closet/trips_routes.py`,
   `closet/trips_schemas.py`, their tests, `backend/CLAUDE.md`). Accept: a
   non-boolean `wet` or `snow` is a 422; both round-trip through create, patch,
   plan and read, with `pack_light` kept; a trip stored without them opens,
   swaps and re-plans and is not stale; a snow day wears a boot when one fits;
   a -10 to 5 day with only sneakers has `cold: ["shoes"]` and a swap to a warm
   pair clears it; a hampered or worn-out piece is packed with
   `needs_washing`, cleared by a wash.
2. **Frontend** (`AdminClosetTripForm.jsx`, `AdminClosetTrip.jsx`,
   `ClosetTripDays.jsx`, `ClosetTripPacking.jsx`, `lib/closetTrips.js`,
   `content/adminCopy.js`, tests, `e2e/closet-mocks.js`, closet specs,
   `changelog.md`, `frontend/CLAUDE.md`). Accept: matches the chosen mockup at
   400px and desktop, light and dark; day one's rain and snow flow to unchanged
   days; a shoe or outer warning shows on the day and at the top of the packing
   list. Starts after the branch of PR #1351 is merged in.

Ship notes: no migration.
