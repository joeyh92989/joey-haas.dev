---
type: design
status: done
issue: 1066
epic: 933
kind: feature
pr: 1243
mode: auto
---
# Watching: film and TV facets (#1066)

Story 7 of the Watching epic (#933). Findings: `2026-12-14-watching-spike-findings.md`.

## Scope

Backend only. `shelf/facets.py` and `tests/test_facets.py`. No change to `sources/tmdb.py`
(story #1064 owns it), no migration, nothing user-visible.

## Decisions

- `facets_of` already ignores item type, so films (`movie`) and shows (`tv`) reach theme and
  tone facets once TMDB strings are in `FACET_MAP`. Form facets are stored `<type>:form:<x>`, so
  they stay scoped with no code change.
- `source_strings()` reads `detail_movie_*`, `detail_tv_*`, `tv_detail_appended` and
  `tv_keywords`. Keywords: `keywords.keywords` (film), `keywords.results` (TV detail),
  `results` (bare TV keywords). This is test-side parsing; tmdb.py is untouched.
- Map only strings present in those fixtures, to existing facets (no new facet words).
- `Sci-Fi & Fantasy` maps to `science fiction` only, because a row maps to one facet; fantasy
  shows are read as science fiction as a result. `War & Politics` maps to `war`. `Action & Adventure` maps to the
  `adventure` form. `based on comic` and `based on video game` map to the `licensed` form,
  matching IGDB's `based on - ...`.
- Left unmapped on purpose: Action, Drama, Family, Animation (no facet), and keywords that name
  no existing facet (multiverse, relationships, plot words).

## Tests

- `source_strings()` extended (the existing ratchet now holds the new rows to fixtures).
- A show and a game share only theme and tone facets; a film and a show share themes; forms
  stay `tv:form:` scoped.
