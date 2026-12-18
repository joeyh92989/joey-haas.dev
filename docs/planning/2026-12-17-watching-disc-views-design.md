---
type: plan
status: done
pr: 1250
issue: 1073
epic: 933
kind: feature
mode: auto
---

# Watching: shelf views for discs (#1073, epic #933)

Gemini plan gate skipped: weekly quota exhausted until 2026-12-21; owed (logged in `~/.claude/docs/planning/gemini-owed.md`).

## Problem

Joey owns movie discs and the log now knows what he has watched and what his streaming
services carry (`streaming_pool`). Spike story 14 asks for three views over the discs: unwatched
discs, DVDs worth upgrading (from `disc_format`), and discs also included on a service (from
`streaming_pool.services`).

## Scope

In: one admin read route, `GET /api/watching/discs?view=unwatched|upgrade|on_service`, the page
`/admin/watching/discs`, tests, an admin-area link. Out: any public surface, any migration, any TMDB
call at request time, writing anything, the queue stories, the rate-a-few page (#1072, its own PR).

## Solution

```mermaid
flowchart LR
  I[items: movies on the shelf] --> V[GET /api/watching/discs]
  W[watch_titles via item_id: watches, seen_before] --> V
  P[streaming_pool: services] --> V
  V --> Page[/admin/watching/discs/]
```

A disc is a movie `Item` that is on the shelf (owned: `owned_format` not null, the way the
shelf's want-list rows are told apart; the implementer confirms against `shelf/models.py` and
`core/item_helpers.py` and records the rule in the route docstring). The route returns, per view,
the rows plus counts for all three views, so the tabs show counts from one call.

- **unwatched**: no finished watch, one rule for every disc. Watched means `times_completed > 0`,
  or a finished playthrough on the item (a dateless finished run has no `watches` row), or a linked
  title with a `watches` row with `minutes_in IS NULL` or `seen_before` true. A disc rated seen-before counts as watched.
- **upgrade**: `disc_format = 'dvd'`. The only signal is the format, so there is no price or
  availability claim: copy says "DVD, a Blu-ray or 4K copy would be a step up".
- **on_service**: the disc's linked title (`item_id` to `watch_titles`, media_type movie) has a
  `streaming_pool` row with a non-empty `services`; the row carries those service keys
  (`prime`, `hbo_max`, `disney_plus`). Discs without a TMDB link cannot join; the response carries
  `unlinked_count` so the page says how many were skipped. `pool_empty` is true when the pool has no
  rows (the weekly build has not run).
- Row fields: `item_id`, `title`, `year`, `poster_url`, `disc_format`, `services` (on_service
  only), `slug`/admin path data the page needs to link to the item's admin page. Sorted by title.
  No pagination (a collection of discs is small); a hard cap of 500 rows with `truncated: true`.
  Public-facing fields never include `services`; admin only.

## Design

Mockups (out of git): `docs/planning/mockups/2026-12-17-watching-disc-views/`. Chosen direction: A, tabs with counts over one list (below).

## Decisions and tradeoffs (my call, auto)

1. **Admin only.** Service availability is private (the spike: never a service on a public page), and
   public visibility is never widened. So no `/shelf/*` gate changes, no `smoke.sh` change, no public
   changelog line.
2. **One route, three views**, so counts come from one query set and tabs switch without refetching.
3. **Reads stored rows only**; availability is as fresh as the weekly pool. The page says when the
   pool was last built (`max(last_seen_at)`) so a stale answer is visible.
4. **No migration.**
5. **JustWatch credit** shows on the page (provider data), with the TMDB credit.

## Mockup and direction

- **Chosen (my call): `a-tabs.html`**: the design system's `Tabs` (counts in each tab, arrow/Home/End
  roving focus) over one list of rows in the Film log's 45rem column; the row matches Rate a few's
  without the scale. Each view answers a different question, so one at a time costs little.
- Rejected: `b-one-table.html` (dense 75rem table, filter buttons instead of tabs; shows overlap but
  is heavy on a phone); `c-board.html` (three panels: narrow rows, long phone page).
- Row: poster, title (the link to the disc's admin page, one tab stop, 44px on phone), year, format
  `Badge` (DVD, Blu-ray, 4K UHD as `lib/intake.js` words), service pills on the service tab. The
  mockup's invented row details ("Added Oct 2026", "Watched 8/10") are dropped unless the route
  already has the data cheaply; do not add queries for them. Upgrade note is said once above the list.
- States: loading, per-view empty sentence, pool-empty (service tab only: "The streaming pool is
  empty. The weekly build has not run yet, so no disc can be checked against a service." with a link to
  Jobs), error through `LoadState`/`content/status.js`. View 3 ends with a disclosure "N discs are
  skipped: no TMDB link", each linked. Footer: TMDB credit then "Streaming availability from JustWatch".
- Acceptance: matches `a-tabs.html` at 400px and 1280px, light and dark; tokens only; phone tabs in
  three equal columns with the count under the label. Confirm the real admin item route for the link.

## Tasks

Single Sonnet implementer, test first. Rebase onto main after #1072 merges (shared files:
`App.jsx`, `adminAreas.js` and its test, `lib/watch.js`, `backend/main.py`, `backend/CLAUDE.md`).

1. **Backend** `backend/watch_disc_routes.py` + `backend/tests/test_watch_disc_routes.py`, registered in
   `main.py`, admin guard as siblings. AC: each view's membership, counts, unlinked count, pool-empty,
   a wanted (not owned) movie excluded, a seen-before disc not unwatched, a disc with a finished watch
   not unwatched, 401/403, any route-inventory test updated. pyright clean.
2. **Page** `frontend/src/pages/WatchDiscs.jsx` (+ components, `lib/watch.js` call), route
   `/admin/watching/discs`, admin-areas link and test. AC: matches the chosen mockup at 400px and
   1280px; keyboard tabs with counts; empty, pool-empty, error, loading states; both credits; tests,
   lint, build.
3. Docs: backend/CLAUDE.md watch section updated.

## Ship notes

No migration. Admin routes only. Deploy API run, then `./scripts/render-logs.sh 30 error`.

## Smoke check

`./scripts/smoke.sh https://joey-haas.dev https://api.joey-haas.dev` green; the route answers 401
signed out.
