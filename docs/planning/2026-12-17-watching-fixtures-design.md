---
type: plan
status: active
issue: 1060
epic: 933
kind: feature
mode: auto
---

# Watching: record the TMDB fixtures and pin the provider ids (#1060, epic #933)

Gemini plan gate skipped: weekly quota exhausted until 2026-12-21; owed.

## Problem

The Watching spike (`2026-12-14-watching-spike-findings.md`) left several TMDB answers
provisional because they need a keyed call: the US provider ids, whether ad tiers and add-on
channels are separate providers, how `keywords` nests when appended to TV detail, and whether
`episode_run_time` is ever empty. Every later Watching story reads these shapes, so they must be
recorded from the live API, not typed from memory.

## Plan

1. `backend/scripts/record_watching_fixtures.py`, modelled on `record_tmdb_fixtures.py` (same
   `TMDB_API_TOKEN` read from the main checkout's `backend/.env`, never printed, token scrubbed
   from any error text). It uses `TmdbSource._get` and writes sorted, indented JSON to
   `backend/tests/fixtures/watching/`:
   - US movie and TV provider lists (`watch/providers/{movie,tv}?watch_region=US`)
   - TV detail with `append_to_response=keywords,watch/providers`; TV keywords; season 1; TV search
   - one `discover/tv` page per base service with `with_watch_monetization_types=flatrate`
   - watch providers for three titles Joey can check by hand
   - detail for at least four multi-genre films and four shows, one show with an empty
     `episode_run_time` if TMDB has one
2. `backend/sources/watching_providers.py`: constant of base provider ids (Prime Video, Prime
   Video with Ads, HBO Max, Disney Plus), ids taken from the recorded list.
3. `backend/tests/test_watching_providers.py`: reads each id and name from the recorded provider
   list fixture; shows add-on channels and Prime's free-with-ads are absent from the constant.
4. `backend/sources/README.md`: the four provisional answers recorded as confirmed or corrected.

## Safety

The fixtures hold response bodies only. Before commit: grep fixtures for `api_key`, `Bearer`
and the token's shape. No `.env` is read by the agent; the script reads the variable itself.

## Not in scope

The other Watching stories (epic #933).

## Second opinion

Gate: final review (catch-up 2026-12-21, batched with PRs #1245, #1247, #1239). Model: gemini-4-neon-high. Conversation: 9d1531bd-ffa9-4cdd-a047-6eeea4611984. Verdict: fix first. No denied actions. Gemini could not run pytest, alembic or reach TMDB, so migration behavior and live movie discover were not checked. Dispositions were verified by reading main (a2218df5); nothing was reverted or fixed in this run.

| Finding | Severity | Disposition |
|---|---|---|
| Recorder never records `/discover/movie`, omits `include_adult`, `sort_by`, `page`, and uses the wrong TV detail params | Important | accepted: bug #1284 |
| Add-on test filter `"Channel" in n` misses lowercase `... Apple TV channel` names | Important (Gemini), Minor (checked) | noted: the assertion still holds for the base ids; two names affected |
| `SERVICE_NAMES` lacks TMDB's `Apple TV`, so no Apple discover fixture is recorded | Important | accepted: bug #1284 |
| Token loading ignores `os.environ`, prints failures to stdout; token never in a fixture (24 files scanned, none leaked) | Important (Gemini), Minor (checked) | noted: the error text already masks the token; no secret exposure found |
| `backend/sources/README.md` misdescribes the Last of Us flatrate entry | Minor | noted |
| Fixture bloat (Dune duplicates `tmdb_movie.json`), private `_get` use, plan doc frontmatter | Minor | noted |
