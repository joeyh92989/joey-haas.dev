---
type: plan
status: active
issue: 847
epic: 814
kind: UI/UX feature (frontend only)
mode: auto
---

# Closet packing: Trips page (#847, epic #814)

Parent design: [`2026-12-10-closet-packing-design.md`](2026-12-10-closet-packing-design.md) (D5). Backend:
[`2026-12-14-closet-saved-trips-design.md`](2026-12-14-closet-saved-trips-design.md) (#846, PR #1151). API shapes:
`backend/closet_trips_schemas.py`, `backend/closet_trips_routes.py`.

## Problem

The trip planner has routes and no UI. Trips are planned days ahead and checked off on a phone while packing, so
the screen must be phone-first.

## Scope

In: `/admin/closet/trips` (list), `/admin/closet/trips/new`, `/admin/closet/trips/:id` (detail), `/admin/closet/trips/:id/edit`
(form page); a `closetTrips` API client; "Plan a trip" in the Week header; Trips in the Closet More sheet; changelog;
registries (adminAreas, e2e ROUTES, smoke deep link, prerender unlisted list, design-system status table).
Out: backend changes (none expected), the 3D shelf, per-trip sharing, anything in the epic's out-of-scope list.

## Solution

```mermaid
flowchart LR
  Week[Week header: Plan a trip] --> New[/trips/new/]
  More[More sheet: Trips] --> List[/trips/]
  List --> New
  List --> Detail[/trips/:id/]
  Detail --> Edit[/trips/:id/edit/]
  Detail -->|Plan / Re-plan| API[(POST /plan)]
  Detail -->|tick| Checked[(PUT /checked)]
  Detail -->|swap sheet| Swaps[(PUT /swaps)]
```

- **List:** upcoming then past; each row has name, dates, status word (Not planned / Planned / Needs re-plan) and
  "x of y checked". Primary button "Plan a trip". Empty state.
- **Form page (new and edit):** name, start, end, laundry every N (optional), per-day rows (occasion select, low, high).
  Editing day one flows into every untouched day (prefill); changing dates rebuilds the rows keeping edited days. Delete lives in
  the edit page behind `ConfirmDelete`. API errors (422 `detail`) shown in an `admin-error` alert.
- **Detail:** header with dates and a Plan / Re-plan button; stale notice line; pinned progress bar. Two tabs:
  Packing list (default; checkbox rows grouped by slot, days worn under each name, deleted piece shown without a
  checkbox and flagged "No longer in the closet"), and Days (one card per day: occasion, temps, outfit by slot with a Swap button
  per slot opening a sheet of that day's pool, `swapped` marker, gaps listed). Ticks are optimistic with rollback; each write returns a
  full `TripOut` that replaces local state.
- Wording: the word "packed" already means a garment in storage, so ticks are "checked" (matches the API field) and the progress reads "x of y checked".

## Design

Mockups (out of git): `docs/planning/mockups/2026-12-15-closet-trips/` with `index.html`; chosen file
`direction-a-packing-checklist.html`. Rejected: `direction-b-day-board.html` (tile board; four pieces per phone screen, hides re-wear across days)
and `direction-c-one-page.html` (long phone page, new desktop-only table to build).

**My call: A, with two grafts.** Packing on a phone is the job that matters, and A makes it the plainest and closest to the
existing Closet looks (ledger rows like History). Grafts: C's pinned progress bar on the detail page; the form is a page,
not a sheet (up to 31 day rows, date pickers and keyboard are awkward in a bottom sheet, Back works).

**My call: Trips lives in the More sheet**, beside Profile and History, not the phone strip. The strip already holds Today, Week, Closet,
Add, Review and More; Trips is a planning screen used a few times a month. It is also in the desktop area page list and reachable from the Week header.

Acceptance: matches `direction-a-packing-checklist.html` at 400px and 1100px, dark and light. Components: `Sheet` (swap),
`AdminPageHeader`, `LoadState`, `EmptyState`, `ConfirmDelete`, `DATA_CHECKBOX`, `FORM_GRID`, `btn()`; new page classes in `closetClasses.js`
(or a `closetTripsClasses.js` added to the collision test's chunk lists). All copy in `content/adminCopy.js` (`closetTrips`), voice per `docs/voice.md`.

## Decisions and tradeoffs

- Pages not modals for the form: more code than a sheet, but long forms behave on a phone.
- Server is truth: every write replaces state with the returned `TripOut`; no client-side solving.
- Re-plan keeps still-valid swaps and ticks (backend behaviour); the button copy says so only if verified in the API tests.
- Detail route `/trips/:id` is link-only (like `closet/insights`): needs `UNLISTED_ADMIN_ROUTES` in `scripts/prerender-lib.mjs`.
- `/trips/new` must be declared before `/trips/:id`.

## Tasks (TDD; Sonnet implementers, one at a time)

1. **API client** `frontend/src/lib/closetTrips.js` + test: list, get, create, update, remove, plan, setSwap, setChecked, one function
   per route, `apiFetch`, reads throw `Error('HTTP n')`, writes return `{ok, status, trip?, detail?}`. Plus pure helpers: `buildDays(start, end, prev, dayOne)`,
   `tripStatus(trip)`, `groupByUpcoming(trips, today)`. Tests cover helpers (prefill, date change keeps edited days, 31-day cap).
2. **List page** `pages/AdminClosetTrips.jsx` + test; routes, lazy import, adminAreas (`pages`, More `sheet`), `closetStyle.test.js` FILES,
   adminCopy keys, adminCopyBaseline untouched (0). "Plan a trip" in the Week header (`AdminClosetWeek.jsx`) + its test.
3. **Form page** `pages/AdminClosetTripForm.jsx` (new and edit) + test: prefill, validation messages, create then navigate to detail, delete confirm.
4. **Detail page** `pages/AdminClosetTrip.jsx` + `components/ClosetTripSwapSheet.jsx` + tests: plan/re-plan, stale notice, tabs, tick (optimistic, rollback on failure),
   swap sheet, deleted piece, gaps, unplanned state.
5. **Registries and docs:** e2e `ROUTES` in `frontend/e2e/admin-closet.spec.js` (not the 3D shelf section of `admin-site.spec.js`), e2e fixtures if needed,
   `scripts/smoke.sh` deep link 200 + noindex loop, `UNLISTED_ADMIN_ROUTES`, `docs/design-system.md` status table, `frontend/changelog.md`
   ("Closet: a Trips page plans a packing list for a trip."), `docs/planning/INDEX.md`.
6. **Visual check:** screenshots of built UI vs the chosen mockup at 400px and 1100px, fix mismatches.

Gates: `npm test` (vitest) incl. spaceScale, typeScale, tapPhoneBreakpoint, adminCopyScan, adminFeedback, classCollisions, adminAreas; lint; build; e2e closet spec.

## Ship notes

No migration. Frontend only. Smoke: deep link `/admin/closet/trips` returns 200 and is noindex.

## Smoke check

`scripts/smoke.sh` deep-link 200 for `/admin/closet/trips`; the API 401 checks already exist (#846).

## Sources

`docs/design-system.md`, `frontend/CLAUDE.md`, `docs/voice.md`, `frontend/src/components/adminAreas.js`, `HistoryEditorSheet.jsx`, `NavSheet.jsx`, #834.

## Open questions

None blocking. Whether a day may omit a slot without it being a gap is read from the API fixtures during task 4.

## Second opinion

Second opinion: skipped (quota, resets 2026-12-15T08:24Z). Plan gate, model gemini-4-carbon-medium.
