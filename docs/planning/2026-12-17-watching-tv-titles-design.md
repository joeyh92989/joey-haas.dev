---
type: design
status: done
issue: 1064
pr: 1242
epic: 933
kind: feature
mode: auto
---

# Watching: TV titles and progress (#1064, epic #933, story 5)

## Scope

`TmdbSource` TV search and detail parsed against the recorded fixtures, and the pure rules for a
show's progress and snapshot, plus a state writer. No routes, no UI, no migration, no change to
`_get` (retry belongs to the pool story).

## Decisions

- TV parsers are pure functions in `sources/tmdb_tv.py`; `TmdbSource.search_tv` and `fetch_tv`
  call them. Movie code is untouched.
- Detail is fetched with `append_to_response=keywords`. Keywords read from `results`, standalone
  or appended (both confirmed in the fixtures); absent rather than empty when none.
- Season 0 (specials) is dropped from `seasons`, `number_of_seasons` and `number_of_episodes`
  (recomputed from `seasons[]`; matches TMDB's own total, which already omits specials, in all four
  fixtures).
- Episode runtime: `episode_run_time[0]`, else `last_episode_to_air.runtime`, else the median of
  a season payload's episode runtimes (the caller supplies season 1 when the first two are empty).
  All four recorded shows have an empty `episode_run_time`.
- `watch_log` pure rules: `check_state`, `next_episode` (highest `(season, episode)` outside
  season 0, rolling to the next season at the season's episode count; None when caught up),
  `progress_count`, `snapshot_refresh_due` (progress >= cached episode count, or older than 30
  days, or never fetched). Writer: `set_state` (shows only).

## Files

`backend/sources/tmdb_tv.py`, `backend/sources/tmdb.py`, `backend/watch_log.py`,
`backend/tests/test_sources_tmdb_tv.py`, `backend/tests/test_watch_log.py`,
`backend/sources/README.md`.

## Tests

Parsers against `tv_search.json`, `tv_detail_appended.json`, `tv_keywords.json`,
`tv_season_1.json`, `detail_tv_*.json`; pure rules; `set_state` against the database.
