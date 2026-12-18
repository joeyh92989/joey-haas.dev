---
type: plan
status: done
pr: 1249
issue: 1072
epic: 933
kind: feature
mode: auto
---

# Watching: rate a few to start the profile (#1072, epic #933)

Gemini plan gate skipped: weekly quota exhausted until 2026-12-21; owed (logged in `~/.claude/docs/planning/gemini-owed.md`).

## Problem

The taste profile has nothing to weigh until Joey has rated some films and shows. He has seen
many of them long before the log began. Spike story 13: an admin page that lists popular titles
from `streaming_pool` plus the discs he owns, and takes a 1-10 rating on each with no dated
watch (`seen_before`).

## Scope

In: two admin routes (`GET /api/watching/rate`, `POST /api/watching/rate`), the page
`/admin/watching/rate`, an admin-area link, tests, no public changelog line (admin-only; see Decisions).

Out: the queue stories (#1069-#1072 lane), the disc shelf views (#1073), any public surface, any
migration, any model call, any TMDB call at request time (the page reads stored rows only).

## Solution

```mermaid
flowchart LR
  P[streaming_pool rows] --> L[GET /api/watching/rate]
  D[movie items with a TMDB id] --> L
  T[watch_titles: rated or seen_before] -. excluded .-> L
  L --> Page[/admin/watching/rate/]
  Page -->|POST rating| W[watch_log.mark_seen_before]
  W --> T
```

- **List.** `GET /api/watching/rate?kind=all|movie|tv|disc&page=0`, 24 cards a page, admin only.
  Candidates: pool rows (ordered by snapshot `popularity` desc, then `tmdb_id`) and owned movie
  items with `external_source = 'tmdb'` and `owned_format` NULL or not `none` (a want-row is not a
  disc; ordered by title). A candidate is left out when its
  `watch_titles` row already has a `rating` or `seen_before`, or has any `watches` row (it is
  already in the log). A pool row that is also an owned disc appears once, as a disc, carrying
  its services. `kind=all` interleaves discs first, then the pool. Each card: `media_type`,
  `tmdb_id`, `title`, `year`, `poster_url`, `source` (`pool` or `disc`), `services` (pool only),
  `disc_format` (discs only: dvd, bluray or uhd), `item_id` (discs only). A response also carries `has_more` and
  `pool_empty` (true when `streaming_pool` has no rows, so the page can say the weekly build has not
  run). Titles with no stored title in the snapshot are skipped.
- **Rate.** `POST /api/watching/rate` `{media_type, tmdb_id, title, year, poster_url, rating}`:
  `watch_log.lock_title` (lock order as `watch_routes.log`: the linked disc item first), then
  `mark_seen_before` (writes the rating on the title and its linked item, sets `seen_before`, writes no
  watch). A rating of null clears it (undo): `set_rating(None)` and `seen_before = False`, but only
  for a title that has no watches. Returns the `TitleOut` shape plus `undoable`. Refusals are 422.
  A show can be rated (the film log route is film-only, so this is its own route).
- **A disc not yet linked.** A disc with a TMDB id and no linked title (no row, or a row with no disc) is linked through the
  existing `watch_log.link` path inside the same transaction, so the rating lands on the item too
  (`set_rating` writes both copies). `link` can add dated `disc` watches from the disc's finished
  runs; a title that then has any watch is rated with `set_rating` only (never `seen_before`) and the
  answer carries `undoable: false`, so the page hides Undo.
- **Skip** is client-only: the page drops the card for the session. Nothing is stored.

## Design

Chosen direction: A, a list with the 1-10 scale in every row (see Mockup and direction).

## Decisions and tradeoffs (my call, auto)

1. **Admin only, reads stored rows.** Public data is never widened; no new `/shelf/*` page, so no
   `RESERVED`, analytics, prerender or `smoke.sh` change. No public changelog line: the changelog
   is for public changes and this page is admin-only.
2. **Own POST route, not the film log's.** `/api/watch/log` takes films only and carries watch
   fields. A thin route over the same writer keeps one rule for "seen before".
3. **Undo only while no watch exists.** Clearing a rating on a title with watches would orphan the
   log's meaning, so the route refuses (422) and the page offers undo only on cards it just rated.
4. **No migration.** Everything reads existing tables.
5. **Pool order is `popularity`**, a field every pool row has from discover (`tmdb_discover.py`
   `snapshot()`), so it needs no detail fetch.
6. **Pool may be empty** until the weekly build runs; `pool_empty` makes the page say so plainly
   and still list discs.

## Mockup and direction

Mockups (out of git): `docs/planning/mockups/2026-12-17-watching-rate-a-few/` (index.html).

- **Chosen (my call): `a-list.html`**, a list with the 1-10 scale in every row. One tap rates, which
  suits sitting down and rating forty titles in a row; a list also reads best next to the existing
  admin log page. Rated rows collapse to their score with Undo; Skip drops the row for the session.
- Rejected: `b-grid.html` (poster grid, rating sheet: two taps per title and a sheet to dismiss);
  `c-one-at-a-time.html` (a card at a time: slow for bulk rating, no overview of the page).
- Acceptance: the built page matches `a-list.html` at 400px and 1280px, light and dark; tokens only
  (no raw hex), keyboard reachable scale (radio-group semantics), 44px touch targets on phone,
  states: loading, empty, pool-empty, saving, error. Accessibility per `frontend/CLAUDE.md` (jsx-a11y,
  contrast checks). Reuse `AdminPageHeader`, `Panel`, `TmdbCredit`, `FilmPoster`; the scale and
  row are new components under `components/watch/`.

## Tasks

Single implementer (one at a time), Sonnet, test first.

1. **Backend routes** `backend/watch_rate_routes.py` (new, `install(app, deps)` like
   `watching_pool_routes.py`, registered in `main.py`, admin guard at the router), tests
   `backend/tests/test_watch_rate_routes.py`. AC: list excludes rated, seen-before and logged titles;
   pagination and `has_more`; kind filter; disc de-dupes the pool row and carries services; empty pool
   flag; rate a pool film, a pool show and an unlinked disc (item rating written too); clear a rating;
   refuse clearing with watches; 401/403 without admin (as the sibling route tests do); pool rows are
   built from `backend/tests/fixtures/watching/` discover rows, no TMDB call. `pyright` clean.
2. **Page** `frontend/src/pages/WatchRate.jsx` (+ components under `components/watch/`, client calls
   in `lib/watch.js`), route `/admin/watching/rate` in `App.jsx`, link in `adminAreas.js`
   (and its test). AC: matches the chosen mockup at 400px and 1280px; filter chips; rating control
   by keyboard and touch; saving/error/empty/pool-empty states; skip; undo on a just-rated card;
   `TmdbCredit` footer; component and lib tests; `npm test`, `VITE_DAILY_SALT=local npm run build`.
3. **e2e** a short admin e2e (`frontend/e2e/`, follow the existing admin watching spec if there is
   one) that rates a card. If the existing admin e2e harness cannot seed a pool row cheaply, cover
   with the component tests and note it.

## Ship notes

No migration. Public smoke unchanged (admin routes only; confirm `smoke.sh` `PRIVATE_KEYS` stay
green). Deploy API run then `./scripts/render-logs.sh 30 error`.

## Smoke check

`./scripts/smoke.sh https://joey-haas.dev https://api.joey-haas.dev` green; the admin route answers
401 signed out.
