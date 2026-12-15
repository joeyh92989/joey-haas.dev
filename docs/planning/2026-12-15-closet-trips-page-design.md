---
type: plan
status: done
issue: 847
pr: 1158
epic: 814
kind: UI/UX feature (frontend, plus one small read route)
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
Backend: one additive read route, `GET /api/closet/trips/{id}/pool?day=&slot=` (task 0), because the swap sheet needs the day's eligible
pool and no route exposes it (found by the plan gate). Out: any other backend change, the 3D shelf, per-trip sharing, anything in the epic's out-of-scope list.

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
  Detail -->|swap sheet| Pool[(GET /pool)]
  Detail -->|pick| Swaps[(PUT /swaps)]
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
- `/trips/:id` and `/trips/:id/edit` are link-only and never prerendered; the fixed `/trips/new` goes in `UNLISTED_ADMIN_ROUTES` (`frontend/scripts/prerender-lib.mjs`).
- A new read route rather than client-side solving: the swap route only accepts pieces from `day_pool`, so the sheet must show exactly that pool.
- `/trips/new` must be declared before `/trips/:id`.

## Tasks (TDD; Sonnet implementers, one at a time)

### Task 0: Backend pool route
 (`backend/closet_trips_routes.py`, `closet_trips_schemas.py`, test in `backend/tests/`): `GET /trips/{id}/pool?day=YYYY-MM-DD&slot=<slot>`
   returns `list[PoolPiece]` (`id, name, image, primary_hex, available`) from `closet_trip.day_pool` + `_piece_fields` (the same pool the swap route
   validates against, so every offered piece is accepted). 404 no trip, 422 for a day not in the plan, a bad slot, an unplanned trip, or a slot the
   day lacks (`ValueError` from `day_pool`). Response-model allowlist test like the other trip routes. Targeted pytest only.
### Task 1: API client
 `frontend/src/lib/closetTrips.js` (starts `// @ts-check`, passes `npm run typecheck` and knip; no unused exports) + test: list, get, create,
   update (**PATCH**), remove, plan, pool, setSwap, setChecked, one function per route, `apiFetch`, reads throw `Error('HTTP n')`, writes return
   `{ok, status, trip?, detail?}`. Pure helpers: `buildDays(start, end, prev, dayOne)`, `tripStatus(trip)`, `groupByUpcoming(trips, today)`.
   Dates: UTC date math, `formatDate.js` for display (no inline `Intl.DateTimeFormat`/`toLocaleDateString`), today from `ownerDay()` (Denver);
   a trip with `ends_on >= today` is Upcoming (in progress counts). Tests cover prefill, date change keeps edited days, 31-day cap.
### Task 2: List page
 `pages/AdminClosetTrips.jsx` + test; routes in `App.jsx` (`closet/trips`, `closet/trips/new` declared **before** `closet/trips/:id`, then
   `closet/trips/:id/edit`; `:id` and `:id/edit` wrapped in `Keyed*` wrappers like the other `:id` admin routes, the form keyed on `id ?? 'new'`),
   lazy imports, `App.test.jsx` `TITLES` row for each route as it lands, adminAreas (`pages`: Trips in the Closet area and More `sheet`;
   `also: ['/admin/closet/trips/new']`; update `adminAreas.test.js` where it pins the label list), `closetStyle.test.js` `FILES` (all four new `.jsx`
   files as they land), adminCopy keys, adminCopyBaseline untouched (0). "Plan a trip" in the Week header (`AdminClosetWeek.jsx`, `btn('plain', 'sm')`
   in `WeekLedger`'s `AdminPageHeader`, check it wraps at 320px) + its test.
### Task 3: Form page
 `pages/AdminClosetTripForm.jsx` (new and edit) + test: `/trips/new` seeds name empty, start today, end start + 2, 60 to 75 F, occasion
   from the first of the API's list; on edit every loaded day starts as edited (only newly added dates copy day one); validation messages, 422
   `detail` in an `admin-error` alert, create then navigate to detail, delete behind `ConfirmDelete`. No real city or garment names in tests,
   fixtures or placeholders (public repo).
### Task 4: Detail page
 `pages/AdminClosetTrip.jsx` + `components/ClosetTripSwapSheet.jsx` + tests: plan/re-plan, stale notice, tabs, tick, swap sheet (pool from the
   new route), unplanned state, unavailable pieces, gaps. Rules settled by the plan gate:
   - Day slots render from `day_plan.outfit` plus `day_plan.gaps` only, in `SLOT_ORDER` (`outer, mid, top, bottom, shoes, accessory`). A slot a day
     omits that is not in `gaps` is not drawn and has no Swap button (the swap route 422s it: the day has no such slot). A gap row says what is
     missing. `relaxed` is shown with the existing `adminCopy.closetWhatIf`-style line (`Few {slot} fit, so {steps}.`, step phrases reused).
   - Ticks: optimistic per garment with a request sequence number so only the latest response replaces state; a failure rolls back only its own
     tick. 401/403 end the page via `LoadState ended`; 404 and a malformed id show a "No such trip" state; reads use `withDeadline` like the
     other Closet pages.
   - `available: false` is not always deleted: `name` may be null (show a neutral label, "A piece"), the reasons include storage and listed
     (`status`), and the row says "Not in the closet now" with the status word where known. An unavailable piece that is ticked keeps an
     untick control so the checked count can be corrected; an unavailable unticked piece has none.
   - Tabs: Packing list and Days. "Hide checked" is not built (not in the plan).
### Task 5: Registries and docs:
 e2e `ROUTES` in `frontend/e2e/admin-closet.spec.js` (not the 3D shelf section of `admin-site.spec.js`), trip mocks in
   `frontend/e2e/closet-mocks.js` (an unknown `GET /api/closet/*` answers `{}`, which crashes a list page), `scripts/smoke.sh`: `401` checks for
   `GET /api/closet/trips` and a trip detail route (#846 added none), and `/admin/closet/trips/` and `/admin/closet/trips/new/` in the noindex loop
   (a bare 200 proves nothing: the SPA catch-all always answers), `frontend/scripts/prerender-lib.mjs` `UNLISTED_ADMIN_ROUTES` gets
   `/admin/closet/trips/new` only (the test derives fixed paths from `App.jsx`; `:id` routes are never prerendered), `docs/design-system.md` status
   table, `frontend/changelog.md` ("Closet: a Trips page plans a packing list for a trip."), `docs/planning/INDEX.md`. A new class module, if any, is added to
   `ADMIN_CLASS_CHUNKS` in `frontend/scripts/check-entry-chunk.mjs`.
### Task 6: Visual check:
 screenshots of built UI vs the chosen mockup at 400px and 1100px, dark and light, fix mismatches. Deviations from the mockup
   (explicit): form is a page, progress bar sticky, "checked" not "packed", no "Hide checked" chip, no gap shown for a slot the day lacks.

Gates: `npm run typecheck`, `npm run knip`, `node scripts/check-entry-chunk.mjs`, `npm test` (vitest) incl. spaceScale, typeScale, tapPhoneBreakpoint, adminCopyScan, adminFeedback, classCollisions, adminAreas; lint; build; e2e closet spec.

## Ship notes

No migration. Frontend plus one additive read route. Smoke: `/admin/closet/trips/` and `/admin/closet/trips/new/` are noindex; the trips API answers 401 signed out.

## Smoke check

`scripts/smoke.sh`: noindex loop entries for the two prerendered pages and 401 checks for the trips API (none existed).

## Sources

`docs/design-system.md`, `frontend/CLAUDE.md`, `docs/voice.md`, `frontend/src/components/adminAreas.js`, `HistoryEditorSheet.jsx`, `NavSheet.jsx`, #834.

## Open questions

None blocking. Resolved by the plan gate: a day omits slots it does not need (`closet.day_slots`); only `gaps` are missing pieces.

## Second opinion

Plan gate, model gemini-4-carbon-medium, conversation 44590ef5-d000-4f1e-8b6b-3b174d37c811. Verdict: fix first.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | No route returns a day's swap pool; "no backend changes" contradicts the swap sheet | Critical | accepted: task 0 adds `GET /trips/{id}/pool` (verified: only `day_pool` inside the swap route) |
| 2 | UNLISTED / adminAreas wiring: path is `frontend/scripts/`, `:id` routes excluded by the guard regex, `/trips/new` needs listing | Critical | accepted: tasks 2 and 5 reworded (verified in `prerender-lib.test.mjs`) |
| 3 | `App.test.jsx` TITLES rows; `Keyed*` wrappers for `:id` routes | Important | accepted: task 2 |
| 4 | Mockup contradicts plan; omitted slot is not a gap; no fixtures exist | Important | accepted: task 4 render rule, task 6 deviation list |
| 5 | Unavailable pieces: null name, inflated checked count, not only deleted | Important | accepted: task 4 |
| 6 | Optimistic tick races; 401/403/404 states; `withDeadline`; e2e mock default `{}` | Important | accepted: tasks 4 and 5 |
| 7 | smoke.sh has no trips 401 checks; bare 200 proves nothing | Important | accepted: task 5 (verified, none in smoke.sh) |
| 8 | `@ts-check`, knip, entry-chunk check, date helpers, Denver today | Important | accepted: task 1, gates |
| 9 | Edit-form touched days, `/new` defaults, no real city names in fixtures | Minor | accepted: task 3 |
| 10 | Week header button size; `closetStyle.test.js` FILES for all four files | Minor | accepted: task 2 |

### Final review (whole branch)

Claude (Opus): ship, 0 Critical or Important, 8 Minor. Gemini final (gemini-4-neon-high, conversation 1218422c-b12f-4e6e-8db5-3b9cea09c0de, no denied actions): fix first.
One fix wave followed, then a scoped re-review (one regression found and fixed: swap-sheet pool refetch on parent render).

| # | Finding | Severity | Disposition |
|---|---|---|---|
| G1 | Tick races: server lock order, rollback of a superseded tick, late tick overwrites plan or swap | Critical (Gemini) | accepted: writes serialized, rollback only when not superseded, epoch bumped on plan and swap; tests rewritten |
| G2 | Form edit with a malformed id got a retry state | Important | accepted: UUID check, 422 treated as missing |
| G3 | Swap sheet: no deadline, 401/403 swallowed, detail dropped, closable while saving | Important | accepted |
| G4 | Day fields had no visible labels; `inputMode` hid the minus key on iOS | Important | accepted |
| G5 | 24px checkbox, name not tappable | Important | accepted: full-row label, 44px on phone |
| G6 | Double tap on Plan | Important | accepted: guard plus disabled state |
| G7 | h3 under h1, tab aria wiring, `/edit` not in e2e ROUTES, no STATES for Days and swap sheet | Important | accepted except the STATES entries (noted) |
| G8 | Pool test passes against a naive query | Important | accepted: ineligible same-slot pieces and order asserted |
| G9 | Ended banner above long form; dead copy keys; delete text with a cleared name | Minor | accepted except banner placement (noted) |
| G10 | Active tab lost its indicator | Minor | accepted |
| O1 | Late tick can overwrite a newer plan or swap | Minor | accepted (same fix as G1) |
| O2 | Raw status enum shown for an unavailable piece | Minor | accepted: plain words |
| O4 to O7 | Pool read deadline and 401/403, 422 detail, form 422, plan double tap | Minor | accepted (G3, G2, G6) |
| O7 | Gap copy "No shoes fits this day" | Minor | accepted |
| O8 | frontend/CLAUDE.md missing Trips | Minor | accepted |
| N1 | Re-review: pool refetched on every parent render | Medium | accepted: fixed |
| N2, N4 | Plan and swap not queued with ticks; closure read of `planning` | Low | noted |
| deferred | Non-string 422 detail, ids not URI-encoded, duplicated pool validation, mockup extras (breadcrumb, chip, section cards) | Minor | noted |
