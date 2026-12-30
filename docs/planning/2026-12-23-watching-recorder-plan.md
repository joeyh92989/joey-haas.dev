---
type: plan
status: done
pr: 1323
issue: 1284
epic: 933
kind: bug
mode: auto
---

# Watching: record movie discover and Apple TV, with the source's own query (#1284)

Epic #933. Second opinion: not run (low-risk).

## Problem

`scripts/record_watching_fixtures.py` never records `/discover/movie`, so the film side of the
parser is tested only on a TV page re-keyed by hand. Its service names for Apple do not match
TMDB's US name (`Apple TV`, id 350), and its discover calls omit `include_adult`, `sort_by` and
`page`, so a recording is not the request production sends.

## Change

1. `backend/sources/tmdb.py`: move the discover query into `discover_params(provider_ids, page)`;
   `TmdbSource.discover` calls it. No behaviour change.
2. `backend/scripts/record_watching_fixtures.py`: build both discover calls from
   `discover_params`; name Apple's service `Apple TV`; record one `/discover/movie` page (Netflix,
   id resolved by name from the US movie provider list); add `--only <pattern>` so new fixtures
   can be written without rewriting the others.
3. Record `discover_movie_netflix.json` and `discover_tv_apple_tv.json` only.
4. `backend/tests/test_tmdb_discover.py` (and the pool test that imports its movie page) read the
   recorded film page; fix any parser fault the real response shows.
5. Update `backend/scripts/README.md`, `backend/sources/README.md` and the docstrings that say
   movie discover is not recorded.

## Out of scope

Re-recording the existing fixtures. Anything under `watch_log.py`, `watching_queue*.py` or
`watch_rate_routes.py` (PR #1313).

## Verification

Tests first for the parameters, the recorder's selection and the film parse. Targeted pytest,
`ruff`, the CI type check, `docs-index.py check`, and a scan of the new fixtures for tokens or
personal data.
