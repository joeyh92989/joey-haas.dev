---
type: plan
status: done
pr: 1147
issue: 1062
epic: 933
kind: feature (admin page, backend routes, one shared component)
mode: auto
---

# Watching: log a film by search, the admin log page, and the source credit

## Problem

Story 3 of the Watching epic (#933). #1061 (PR #1139) shipped the `watch_titles` / `watches` tables and the one
writer, `backend/watch_log.py`, but no route calls `log_watch` and no page exists. Joey needs an admin page to search
a film, pick it, log it watched or stopped, rate it and leave a one-line note, plus a shared TMDB credit
component. Two follow-ups recorded in `2026-12-14-watch-log-tables-plan.md` belong here.

Acceptance criteria (issue):

- [ ] search, pick, log watched or stopped (minutes in), rate, one-line note.
- [ ] a film seen before can be rated with no date.
- [ ] a shared credit component carries the TMDB line verbatim.
- [ ] an unconfigured TMDB shows the existing "needs a TMDB_API_TOKEN" reason, not an error.
- [ ] matches `docs/planning/mockups/2026-12-14-watch-log-page/direction-a-steps.html` at 400px and desktop, light and dark.

## Design (sdlc-design, auto)

Three directions, in `docs/planning/mockups/2026-12-14-watch-log-page/` (git-ignored; `index.html` links them):

| Direction | What | Why not / why |
|---|---|---|
| **A: Steps** | One reading-width column. "Find the film" panel, picking collapses it to a one-line summary and opens "Log it"; the diary sits below. | **Chosen.** |
| B: Split desk | Find and Log side by side, sticky Recent panel. | Rejected: the form column is no roomier than the phone form, a long stack on phones, densest to build and test. Its one real gain (results stay after Save) is a minor loss for a single-user log. |
| C: Diary first | Diary table with an inline add-row combobox and figure tiles. | Rejected: needs full listbox keyboard handling and a table-to-stack reflow, and renames the page after the list, not the action. Figures can come with the public diary stories. |

**My call: A**, because it is the Tool page type in `docs/design-system.md` as written (header, one card of controls, one
primary button), it is the same layout at every width, and it has the least new interaction to build and keep
accessible.

Spec of the chosen direction:

- Page `Film log` (route `/admin/watching/log`), a **Tool** page: `PageHeader`, then panel 1 "Find the film"
  (search `Input`, results list), then, once a film is picked, the panel collapses to a one-line summary with a
  "Change" button and panel 2 "Log it" opens. The recent log is a list under the panels. The credit is the last
  thing on the page.
- Nav: a new admin area "Watching" with one page, per the mockup (`adminAreas.js`), so `ADMIN_ROUTES`, its pins in
  `adminAreas.test.js` and `App.test.jsx` follow.
- Form: radio chips "How it went" (Watched / Stopped / Seen before), "Where" (disc, Prime, HBO Max, Disney+, other),
  "Rating" 1 to 10, each with a visible label. Watched: Date (default today) and Where. Stopped: Minutes in (with
  "of N min" when the detail has a runtime) and Where, no date field (the day is today). Seen before: rating only,
  no date, no note. A one-line Note for Watched and Stopped. One primary button, Save; disabled with a reason beside
  it ("Enter the minutes in.", "Pick a rating.").
- States: empty (no log yet: `EmptyState`), results, picked + form, saved (status line with Undo, the new row
  tinted), TMDB not set (the API's reason as plain muted text, not `role="alert"`; the log still shows), search
  error (`LoadState` words and Try again).
- Delete of an entry: inline `ConfirmDelete`, never `window.confirm`.
- Responsive: 44px targets, 16px field text at 900px and below; themes by tokens (light and dark).
- Components: new `WatchLog` page, `TmdbCredit` (shared; used again by the public diary stories); reuse `PageHeader`,
  `Input`, `Button`, `EmptyState`, `LoadState`, `ConfirmDelete`. A stopped state pill reuses `StatePill` looks.
- Assumptions taken from the designer's list: Stopped has no date; rating is optional on Watched and Stopped and
  required on Seen before; the diary result rows show "logged Dec 12" for a film already in the log.

## Credit text (verbatim)

"This product uses the TMDB API but is not endorsed or certified by TMDB", linked to themoviedb.org, 12px, once, at
the end of the page (`docs/design-system.md` "The source line"). `TmdbCredit` owns the string; a test pins it.

## How it works today (verified by research)

- No route calls `watch_log.log_watch` or `link`. `set_rating` is called from `items.py` (PATCH rating).
- Film search: `GET /api/items/search-metadata?type=movie` (`items.py`, 503 when `SourceNotConfigured`); detail:
  `TmdbSource.fetch`; fixtures `backend/tests/fixtures/tmdb_search.json`, `tmdb_movie.json`. The not-configured
  reason is `tmdb.py:46` (short) and the `SourceNotConfigured` text (`tmdb.py:70-72`).
- Routers are factories taking a session factory, admin-only by a router-level `Depends(require_admin)`
  (`items.py:1058`, `intake/routes.py`), mounted in `main.py`. Every route needs a `response_model` or an entry in
  `NO_JSON_MODEL` (`tests/test_rest_response_models.py`).
- `seen_before` is never written by anything today.

## Decisions (my call, auto)

- **New router `backend/watch_routes.py`**, `create_watch_router(session_factory)`, prefix `/api/watch`, admin-only:
  - `GET /api/watch/search?query=` → `{state: ok|not_configured|failed, reason, results[]}`, always 200 for
    not-configured and failed, so the page shows a reason, not an error. Reuses `TmdbSource.search` and its fixture
    shape; no new HTTP client.
  - `GET /api/watch/log?limit=` → recent watches with their title (newest first), plus the title's rating and
    seen-before flag.
  - `POST /api/watch/log` `{tmdb_id, title, year, poster_url, mode: watched|stopped|seen_before, watched_on?,
    where?, minutes_in?, rating?, note?}` → find or create the title (lock, below), then `log_watch` for watched and
    stopped, `set_rating` when a rating is given, and `seen_before = true` for a seen-before log (rating only, no
    watch row). 422 for a `WatchLogError`. The title snapshot is not fetched here (detail fetch stays with the
    stories that need runtime); the request carries the search result's fields. Runtime for "of N min" is skipped
    in the form unless the search result has it.
  - `DELETE /api/watch/log/{watch_id}` → deletes a watch row that has no run (a run-linked watch is refused with
    422: delete the run on the item).
- **Concurrency (follow-up 2).** The log routes lock the title row: `SELECT ... FOR UPDATE` on the
  `(media_type, tmdb_id)` row; a missing title is created inside a savepoint and a unique-violation loser re-selects
  and locks. Two concurrent stops or finishes on one title serialise, and the loser sees the first one's row.
  `link` locks the title row the same way. Test: two concurrent POSTs for one title (two sessions) never raise a
  unique violation, and one stop plus one stop answers the second as a refusal, not a 500.
- **`link` follow-up 1.** `link` today only pushes the title's pending watches onto the disc. It also: (a) creates a
  `disc` watch for each finished disc run that no watch points at (`watched_on` = the run's finish), and (b) matches a
  pending watch to an existing unlinked finished run on the same day instead of adding a second run, so the finish
  is counted once. Tests in `test_watch_log.py` for both, plus a mixed case.
- **Frontend client** `frontend/src/lib/watch.js` over `apiFetch`; state is local to the page (no cache layer).
- **Kind:** feature on an architecture the spike settled; no `sdlc-architecture` phase. Not B-tier by the
  architecture clause, but the diff will touch 5+ code files, so Gemini final review applies.
- **No migration** is planned; any needed would be 0046 on 0045, additive. No env var or secret is read or added.
- **Smoke check:** no public field, no public route; none changes.

## Plan

1. **`link` follow-up** (`watch_log.py`): tests first, then the two behaviours and the title lock helper
   `lock_title(session, media_type, tmdb_id, ...)`.
2. **Routes** (`watch_routes.py`, `main.py` mount): TDD per route with the TMDB fixtures and a stub source; not-configured
   and failed states; concurrency test; add to `test_rest_response_models.py` as needed (response models, so
   normally no entry).
3. **`TmdbCredit`** component + test (verbatim string and link).
4. **`lib/watch.js`**, **`WatchLog` page** + `WatchLog.test.jsx`, route in `App.jsx`, area in `adminAreas.js` and
   its pins; `designConsistency` rules pass; `frontend/e2e/admin-watch-log.spec.js` against the admin fixtures
   (search, pick, log, not-configured state, 320 to 1440 no sideways scroll, axe both themes).
5. **Docs**: `backend/CLAUDE.md` (the routes, the lock), `docs/design-system.md` (the credit rule points to
   `TmdbCredit`; Film log under Tool pages), `frontend/changelog.md` entry for 2026-12-14 (admin feature, ships
   visible to Joey only: one bullet).
6. **Finish**: screenshots against the mockup, Opus whole-branch review, Gemini final.

## Second opinion

Plan gate: skipped: quota (Gemini five-hour quota at 0%, resets 2026-12-15T08:24Z; exit 5). The Gemini final review is also expected to be skipped for the same reason unless it has reset by then.

## Finish review

- Opus whole-branch review: no Critical. Important 1 (the film log and the disc item's routes took different locks) fixed: one order everywhere, item then title, a changed link answers 409. Important 2 (Undo could delete a reused stopped row, failed on a linked film, left the rating) fixed: `created` flag on the POST response, Undo offered only for a fresh unlinked row, the saved line says the rating stays. Minors 1 to 9 fixed (date blocker, year and tmdb_id bounds, rating checked before writes, tighter concurrent-stops test, always-mounted status region, focus after delete, `role="list"`, JSDoc types). Minor 10 (a seen-before film is not in the recent log, which lists watch rows) is a known gap for Joey: the later diary stories can list titles.
- Weak spots the fixer flagged: the lock-order race test guards against hangs and 500s but does not fail if the item-route lock lines are reverted; the status-region test only checks the role exists.
- Gemini final review: skipped: quota (exit 5, resets 2026-12-15T08:24Z).
- Screenshots of the built UI (400 and 1280, light and dark) match direction A; the "of N min" hint is not shown because search results carry no runtime.
