---
type: brief
status: planned
issue: [1290, 1291, 848]
epic: 814
---

# Closet Trips: outfits worth packing (brief)

Date: 2026-12-21 · Repo: joey-haas.dev · Reviewed against `main` at
`a2218df5`. For Claude Code to turn into stories under the packing epic
(#814). UI design happens in the planning session.

The repo is public: this brief names no destination or garment. Keep it that
way in stories, tests and fixtures.

## Problem

Trips shipped on 2026-12-15 (#845, #846, #847) and has not been used yet. On
the first real trip, five cold days, a dry run of the planner gave a list I
would not pack: the same sweater and trousers every day. It packs the fewest
pieces that cover the forecast. I also want outfits I would choose to wear.

## What was found (2026-12-21)

The dry run used a scratch copy of `plan_trip` with the closet's real tags,
leaving out the shorts. Nothing was saved. The typed days had lows of 21 to
32°F and highs of 23 to 55°F.

1. **One piece per slot for the whole trip.** With mixed occasions, all five
   days got the same outer, mid, bottom and shoes. Only the top changed. With
   every day set to weekend, it was fleece joggers and one zip fleece for
   five days. `_cover` in `backend/closet/trip.py` stops when every day is
   covered, so one piece that fits every day is always enough. This is the
   behaviour the 2026-12-10 design asked for; the goal needs to change.
2. **Poor tops fill the last days.** Tops go one per day in score order, so
   the weekend run reached a summer tee on day four and a graphic tee on day
   five. The graphic penalty in `score` applies to office only.
3. **Too cold is never reported.** Warmth only affects the score. At a low of
   -10°F and a high of 5°F the plan used warmth-2 sneakers and a warmth-4
   jacket against a target of 5, with no gap and nothing relaxed.
4. **Every trip day is dry.** `_day_inputs` sets `wet=False, snow=False`, so
   the snow boot bonus can never apply. `wet` is not used in `score` at all.
5. **The hamper is wiped.** `_neutral` sets `in_hamper=False`. In a test with
   the chosen bottom and mid marked in the hamper, both were still packed,
   and nothing said they needed washing.
6. **Temperatures are typed for each day.** The forecast story was deferred
   in the 2026-12-10 design (story 4).

## Proposed changes, in order

```mermaid
flowchart LR
  F[Typed or fetched weather per day] --> P[Pools per day and slot]
  P --> C[Capsule with repeat limits]
  C --> O[Outfit per day]
  O --> W[Warnings: too cold, needs washing]
  W --> L[Packing list]
```

### 1. Variety

- Limit how many days one mid or one bottom is worn. Proposed defaults: 2
  days for a mid, 2 for a bottom. Outer and shoes stay unlimited, because
  they are the bulky pieces and people expect to repeat them.
- Do not put the same mid and bottom together on consecutive days when the
  capsule allows another pairing.
- Prefer an in-season top worn twice over an out-of-season or graphic one
  worn once.
- When the closet cannot meet a limit, repeat the piece and say so. Never
  leave a gap because of a limit.

Tradeoff: a fuller bag. On a five-day trip the proposed limits mean three
mids and three bottoms instead of one of each. A "Pack light" choice on the
trip form could keep today's behaviour for carry-on trips.

### 2. Real conditions and warnings

- Add wet and snow to each trip day, typed for now, and pass them to the
  read. Decide what wet should change; the rule scoring ignores it.
- When the best piece in a slot is well under its warmth target, show it on
  the day and at the top of the packing list, for example "Nothing here is
  warm enough for Thursday". Start with two steps under for shoes and one for
  outer, then adjust.
- Mark pieces in the hamper "Needs washing" on the packing list. Do not
  exclude them: a trip is planned days ahead and there is time to wash.
  Read the hamper state when the page loads, so the mark clears after a wash.

### 3. Forecast fill-in

- Enter a destination, fetch its forecast, and prefill low, high, wet and
  snow for the days it covers. Every value stays editable, and each day says
  whether it was fetched or typed.
- It needs a city lookup, which the repo does not have, and NWS covers the US
  only. Trips abroad keep the typed fields.
- **Do not store trip hours in the home weather cache as it works now.**
  `hours_for_day` in `backend/weather.py` reads whichever gridpoint was
  fetched last, so a trip fetch would replace home weather on Today and Week.
  Its day window is also fixed to Denver time.

Order: variety fixes the reason the list was unusable and is pure solver
work. Warnings need new inputs and some UI. The forecast is the largest piece
and only saves typing.

## Out of scope

- Reading trips from email or the calendar.
- Changing Today or Week.
- A model call for trips. See if the rules are good enough first.

## Must stay true

- Planning a trip writes only to `closet_trips` (D4,
  `tests/test_closet_trips_d4.py`).
- The solver stays pure and gives the same answer for the same inputs.
- A re-plan keeps swaps and ticks that still hold.

## Acceptance

- [ ] Five cold days, with at least three suitable mids and bottoms: no mid or
      bottom is worn more than two days.
- [ ] With too few pieces, every day is still dressed and the page says which
      limit was missed.
- [ ] A graphic or out-of-season top is used only when no suitable top can be
      worn again.
- [ ] A day at -10 to 5°F with only sneakers shows a shoe warning.
- [ ] A snow day prefers a boot when the closet has one.
- [ ] A packed piece in the hamper is marked, and the mark clears after it is
      washed.
- [ ] Fetching a trip forecast leaves Today and Week weather unchanged.

## Open questions

- **Are the 2-day limits right?** Recommended: start there and make them
  constants. Add a setting only if they need changing often.
- **Colour.** Trip outfits are not checked for colours that work together.
  Recommended: a later story, after variety has been used on a real trip.
- **Pack light.** Recommended: include it in story 1 if it is a single
  toggle, since the current solver already does it.

## Pointers

- `backend/closet/trip.py`: `_neutral`, `_day_inputs`, `_cover`, `_tops`,
  `plan_trip`.
- `backend/closet/domain.py`: `score`, `targets`, `warmth_for`, `slot_pool`,
  `template`.
- `backend/closet/trips_routes.py`: `clean_days`, `plan_json`, `is_stale`.
  Stored days hold only day, occasion, low and high (`DAY_KEYS`), so new
  fields must work for trips saved without them.
- `backend/weather.py`: `fetch_hourly` (takes any coordinates),
  `hours_for_day`, `day_window`.
- `frontend/src/pages/AdminClosetTripForm.jsx`, `AdminClosetTrip.jsx`,
  `frontend/src/components/ClosetTripPacking.jsx`, `ClosetTripDays.jsx`.
- Designs: `2026-12-10-closet-packing-design.md`,
  `2026-12-14-closet-saved-trips-design.md`,
  `2026-12-15-closet-trips-page-design.md`.
