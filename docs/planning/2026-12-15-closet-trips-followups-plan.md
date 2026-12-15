---
type: plan
status: done
issue: 1160
pr: 1162
epic: 814
kind: UI/UX fix (frontend)
mode: auto
---

# Closet packing: Trips page follow-ups (#1160, epic #814)

Follow-up to [`2026-12-15-closet-trips-page-design.md`](2026-12-15-closet-trips-page-design.md) (final review
records G1, G7, G9, N2, N4 and the deferred row). No new trip features and no new UI: each item reuses what ships.

## Items

1. **e2e STATES.** Add "Trip days" (the Days tab) and "Trip swap sheet" to `STATES` in
   `frontend/e2e/admin-closet.spec.js` (focus rings and screenshots), plus an axe test over both at the phone and
   desktop widths. Baseline PNGs are made only by the `update-visual-baselines` workflow, and the Closet is not in
   `visual.spec.js`, so no PNG is needed or made locally.
2. **Session-ended banner** on the trip form moves from above the form to the action row, next to Save, where the
   failed save happens.
3. **One write queue.** Plan and swap writes join the tick queue in `AdminClosetTrip.jsx`, so a write never overlaps
   another. Test: a plan sent while a tick is in flight waits for it.
4. **Non-string 422 `detail`.** `write()` in `closetTrips.js` turns a FastAPI validation list into a readable line
   (the first item's `msg` and field) instead of dropping it.
5. **Trip ids URI-encoded** in every path `closetTrips.js` builds.

## Tests

Vitest first, red before green: `closetTrips.test.js` (items 4 and 5), `AdminClosetTripForm.test.jsx` (item 2: the
alert is in the form's action row), `AdminClosetTrip.test.jsx` (item 3). Item 1 is Playwright, run by CI.

## Changelog

One bullet on 2026-12-15 (the date the Trips entry already holds, so no new day heading for the home baselines).
