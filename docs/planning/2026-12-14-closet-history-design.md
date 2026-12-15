---
type: plan
status: done
issue: 834
pr: 1148
epic: 808
kind: feature (admin page, route)
mode: auto
---

# Closet looks: History page and the Closet More sheet (#834, epic #808)

Design: `docs/planning/2026-12-10-closet-looks-design.md` (D5, story 2). Builds on the backfill
plan `docs/planning/2026-12-14-closet-wore-backfill-plan.md` (#833, merged: `POST /api/closet/wore`
takes `day`, response has `moved`; `DELETE /api/closet/wore/{day}`). The repo is public, so tests
use made-up garment names.

## Goal

See past wears and fix them. A History page lists worn days newest first with Edit, and "Add a
missed day" within the last 14 days. A More button in the Closet strip holds Profile and History.

## Design (sdlc-design, auto mode)

Mockups (gitignored, in the folder): `docs/planning/mockups/2026-12-14-closet-history/index.html`.

- **My call: direction A, "Flat ledger"** (`direction-a.html`). One dated list in the Week
  ledger's row look, an Edit per day, a primary "Add a missed day" in the header opening a
  full-outfit editor sheet; More is the Shelf `NavSheet` pattern listing Profile and History.
  Why: nearly every part exists already (no new calendar component, no change to shared nav
  sheets) and a whole-day Save makes one `POST /wore` per edit instead of one per swap.
- **Rejected:** B, two-week calendar: best at spotting gaps, but needs a new calendar
  component and changes to the shared `NavSheet`/`TabSheet`. C, months edited in place: reuses
  `SwapSheet`, but every swap is its own `POST /wore` (several follow-on runs, several 409
  chances) and the bottom More sheet breaks the Shelf precedent. Both stay in the folder.
- **Screens and states:** History (worn days; empty via `EmptyState`; loading/error via
  `LoadState`), editor sheet (Add and Edit; per-slot pickers in the `SwapSheet` style; "Undo this
  wear" confirmed in place; 409 as an `admin-error` alert inside the sheet with choices kept and
  the primary reading "Try again"), More sheet (Profile, History). Days older than 14 days have
  no Edit and a line says why.
- **Responsive:** phone strip is Today, Week, Closet, Add, Review, More. On desktop Profile and
  History sit in the Closet page list, as Shelf does. Light and dark via tokens.
- **A11y:** sheets are the existing `Sheet` dialog (focus return, Escape); one primary per view.
- **Components:** new `AdminClosetHistory` page and a history editor sheet; existing `Sheet`,
  `NavSheet`, `PageHeader`, `EmptyState`, `LoadState`, `Button`, swatches, `SwapSheet` classes.
- Acceptance: matches `direction-a.html` at 400px and desktop, light and dark.
- Window: History covers the 14 days before today (`WORE_DAYS_BACK` in the backend allows
  today too). Today is left to the Today page: History shows no Edit on it and the missed-day
  picker starts at yesterday.

## Backend

`GET /api/closet/history?limit=&offset=` (limit 1-100 default 30, offset >= 0): worn days,
newest first, from `outfits` + `outfit_garments`, one item per `worn_on`. Item: `day`,
`occasion`, `bike`, `source`, `garments` (the same per-garment shape `WornOut` uses),
`editable` (day within today minus 14 and not after today). Envelope: `days`, `total`, `limit`,
`offset`. Admin-auth like its closet siblings. Response model required. No migration.

## Frontend

- `adminAreas.js`: Closet area keeps Today, Week, Closet, Add, Review as strip segments; a
  `subnav` sheet (Shelf precedent) holds Profile and History. `adminAreas.test.js` updated.
- Route `closet/history` in `App.jsx`; page `AdminClosetHistory.jsx`.
- API helpers for history, wore with `day`, and delete (in `lib/closet.js`).
- Cleanup: drop the `'No colour listed'` shim in `lib/fitCheck.js:64-66` and its test case in
  `fitCheck.test.js` (backend sends "No color listed" since #1142, deployed).
- Changelog entry in `frontend/changelog.md`.

## Allowlists and pins

- `backend/tests/test_closet_response_models.py` asserts a route count (`seen == 54`): bump it.
  `test_rest_response_models.py` needs nothing (the route has a model).
- `scripts/smoke.sh` deep-link and 401 lists: add `/admin/closet/history` and
  `GET /api/closet/history` (401). `frontend/e2e/admin-closet.spec.js` ROUTES gets
  `/admin/closet/history`; line ~597 expects the strip's current label to contain "Profile" on
  `/admin/closet/profile`, which changes (Profile moves behind More): update that check.
  This PR changes the nav smoke/e2e pin; no title or header changes.

## Tasks (TDD, Sonnet implementers, one at a time)

1. Backend: `GET /closet/history` with tests (order, paging, editable flag, auth, empty), response
   model count bump, smoke.sh entries.
2. Frontend nav: `adminAreas.js` More sheet + `adminAreas.test.js`, AdminShell wiring, e2e pin
   updates.
3. Frontend History page: list, load more, empty/loading/error, routing, API helpers, tests.
4. Frontend editor sheet: Add a missed day and Edit with pickers, 409 and undo, tests.
5. Cleanup (No colour listed), changelog entry, docs touch (frontend CLAUDE.md if nav rules
   mention Profile in the strip).

## Verification

`cd backend && ./.venv/bin/pytest` on the touched files; `cd frontend && npm test`; build; e2e
admin-closet if feasible locally; read CI.

## Second opinion

Plan gate: skipped (quota: Gemini five-hour quota at 0%, resets 2026-12-15T08:24Z; wrapper did not call).

## Follow-ups

- A "Put it back" action after an undo (the mockup shows one); skipped for now.
- Add does not prefill from the day's plan.
- Add shows occasion chips the mockup lacks.

Final review (Gemini, B-tier: 5+ code files): skipped (quota: Gemini five-hour quota at 0%, resets 2026-12-15T08:24Z).

## Review record (Opus whole-branch)

| Finding | Severity | Disposition |
|---|---|---|
| Failed undo turned the primary into "Try again" that re-saved | Important | accepted: error kind, undo retry stays on the undo button |
| Today offered in picker and Edit (mockup leaves today to Today page) | Minor | accepted |
| No "Put it back" / focus lost after undo | Minor | focus accepted; "Put it back" noted as follow-up |
| List collapse and duplicate keys after save; re-read failure silent | Minor | accepted |
| Picker only active pieces; 422 generic message | Minor | accepted |
| Untested one-per-day dedupe; invalid mock source; fixed ids; separator li; README routes | Minor | accepted |
| Add has no plan prefill; extra occasion chips | Minor | noted (follow-ups) |
