---
type: plan
status: done
issue: 1280
pr: 1320
epic: 366
kind: fix
mode: auto
---

# Public site stats never name a private list or a hidden Kitchen page (#1280)

## Problem

`public_path_filter` (`backend/analytics/routes.py`) drops a path only when `ITEM_PATH` matches it and the item
is not public. Every other stored path is kept, so `/shelf/lists/<slug>` of a private or unknown list, and
`/kitchen` and `/kitchen/<slug>` while Kitchen is hidden, can be named by `GET /api/public/site-stats`.

## Design

The public filter becomes an allowlist: a path is listed only when a rule accepts it, so a path shape added
later stays unnamed until someone decides otherwise. The rule is a pure function in `analytics/domain.py`;
`analytics/routes.py` only loads the public item keys and public list slugs for it. The beacon, the admin read,
the rollup, the stored rows and the view totals do not change. No migration.

| What `normalise_path` accepts | Public read |
|---|---|
| `_EXACT_PATHS` except `/kitchen` | Listed: fixed page names from the code, no caller text |
| `/kitchen` | Listed only while Kitchen is shown |
| `/shelf/<id or slug>` | Listed only while the item is public (unchanged) |
| `/shelf/<id or slug>/<part>` | Same, through the item (unchanged). The part is digits, `ed-<n>-<n>[-<n>]` or `vol-<n>`: numbers only |
| `/shelf/lists/<slug>` | Listed only while a list with that slug exists and is public |
| `/kitchen/<slug>` | Listed only while Kitchen is shown and the slug is a recipe |
| `/shelf/year/<4 digits>` | Listed: digits only, names nothing |
| `/shelf/journal/<4 digits>-<2 digits>` | Listed: digits only, names nothing |

Rows stored before the `/spine` to `/shelf` rename are no longer accepted by the beacon but can still be in the
data: `/spine/<id or slug>` follows the item rule (unchanged), and `/spine`, `/spine/next`, `/spine/how`,
`/spine/year`, `/spine/year/<y>`, `/spine/journal/<m>` stay listed. The beacon also once counted the fixed pages
of since-removed sections, `/blog`, `/til`, `/travel` and `/denver`: those names are fixed text from the code and
are on the public page list today, so they stay listed. Their slug pages (`/blog/<slug>`, `/til/<slug>`,
`/travel/<slug>`) stay unnamed, because the slug was caller text that nothing can now verify. Anything else is
left out of the page list.

### Kitchen is a build setting

Its visibility is `kitchen.enabled` in `frontend/src/content/kitchen.js`, and the recipes are JSON files under
`frontend/src/content/recipes/`. The API service has `rootDir: backend`, so it cannot read them at runtime. The
backend keeps two constants (`KITCHEN_ENABLED`, `KITCHEN_RECIPES`), and a test compares them with the frontend
files, as `tests/test_analytics.py` already does with `App.jsx`. Flipping the flag or adding a recipe without
the backend constant fails CI. A change to it ships as a deploy, which restarts the API and empties the cache.

### Cache

`shelf/lists.py` gains `ListsDeps(on_visibility_change)` and `install(app, deps)` (ADR 0012), as
`shelf/items_routes.py` has. It runs after a commit that changes a list's `is_public` or `slug`, or deletes a
list. `main.py` passes `summary_cache.clear` and installs at the same line, so the route order is unchanged.

No changelog entry: a fix with nothing new to see.

## Tasks

One Sonnet implementer at a time, test-first.

1. **Filter.** `backend/analytics/domain.py` (the rule and constants), `backend/analytics/routes.py`
   (`public_path_filter`), `backend/analytics/README.md`, `frontend/src/content/kitchen.js` (re-enable steps
   name the backend constant; comment only), `backend/tests/test_analytics.py`,
   `backend/tests/test_analytics_routes.py`, `backend/tests/test_item_slugs.py` only if it needs it.
2. **Cache.** `backend/shelf/lists.py`, `backend/main.py`, `backend/shelf/README.md`,
   `backend/tests/test_analytics_routes.py`, `backend/tests/test_shelf_lists.py`.

## Known limit

The static site keeps `/snapshot/site-stats.json` from its last build, so a page hidden since then stays in that
file until the next build, as item pages do.

The route also sends `Cache-Control: public, max-age=300`, so a browser or edge cache can show a just-hidden
name for up to five minutes.

## Second opinion

Gate: final review. Model: `gemini-4-neon-high`. Conversation `79003b34-4982-43e6-9a47-606f707120ed`. Verdict:
fix first. No denied actions reported.

| Finding | Severity | Disposition |
|---|---|---|
| `Cache-Control: max-age=300` keeps a hidden name up to five minutes | Important | accepted: documented under Known limit; item pages share the window |
| The nightly snapshot compare loop omits `site-stats` and `lists`, so a static snapshot can stay old until another change rebuilds the site | Important | rejected for this change: it predates it, concerns the static snapshot and the nightly workflow, not the public read; left as a follow-up for Joey |
| Deploy snapshot wait and `smoke.sh` cannot detect a stale or leaking site-stats body | Important | rejected for this change: a check of the deploy pipeline, not a fault in the read; left as a follow-up for Joey |
| Tests cover only the 30-day range and raw rows | Important | accepted: `all` range and rolled-up rows now tested |
| Impossible months such as `2026-99` can be named | Minor | noted: digits only, names nothing |
| Publishing on create does not clear the cache; `{"slug": null}` clears it needlessly | Minor | noted: both err on the safe side |
| Kitchen drift test would fail if every recipe were removed | Minor | noted: it fails loudly, at the time of that change |
| Stale comment in `test_item_slugs.py` | Minor | accepted: reworded |
