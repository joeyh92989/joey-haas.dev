---
type: spike-card
status: done
issue: 934
epic: 933
mode: auto
---
# Watching spike card: TMDB availability data and the watch log model (#934)

Epic #933 (Watching). Brief: `docs/planning/2026-12-13-watching-brief.md` (in the main
checkout, not yet committed; its decisions are quoted in epic #933's body).

## Question

Can the Watching epic be cut into one-PR stories now? That needs two answers:

1. **TMDB facts.** For Prime Video, HBO Max and Disney+ in the US: the provider ids, whether ad
   tiers and add-on channels are separate providers, which monetization types mean "included
   with the subscription", the TV detail fields the design needs (episode runtime, season and
   episode counts, the TV keywords response key), how stale availability is, and whether any
   leaving date exists. Also where the JustWatch credit goes.
2. **The watch log model.** Table shape (titles and watches; how an owned disc relates), the
   one writer for "watched", which rating the engine reads, where the weekly queue build runs,
   how the streaming pool is sized and cached, and the cold-start path.

## Constraint found before starting

There is no TMDB key the spike may use. `backend/config.py:186` reads `TMDB_API_TOKEN` as
optional and `render.yaml:194` declares it `sync: false`; production has none by decision
(#162, `2026-11-15-movie-source-disabled-design.md`). Creating an account or a key, or
setting one, is Joey's (a secret is an always-stop). So the TMDB facts are answered from
TMDB's official public documentation, and from TMDB's public, keyless title pages where they
show the same JustWatch data, with every source cited. Anything only a keyed call can settle
becomes an open question for Joey, and the first story that needs the key is marked blocked
on him.

## Decisions the spike builds on (Joey, 2026-12-13, from the brief and epic #933)

- Two lanes: the gym queue is streaming only; Watch next at home stays owned, unwatched discs.
- Slots default to 60 minutes; something longer takes more than one slot.
- Only titles included with Prime Video, HBO Max and Disney+. No rentals, purchases or add-on
  channels.
- Streaming watches are not shelf items; they go in a watch log. `OwnedFormat.SUBSCRIPTION`
  is not used.
- Watches are logged by hand (one tap from the queue, plus search). No import.
- TV is in, as a watching list with progress, not a collection.
- No model call on the recommendation path.

## Approach

1. **Docs pass.** Read TMDB's reference pages for the provider list, watch providers
   (movie and TV), discover (movie and TV), TV series details, TV keywords, and attribution.
   Record each fact with its URL and whether the page shows a response example or only
   parameters. Name the failure cases the docs imply: an empty `episode_run_time`, season 0
   (specials), the TV keywords key, a carry-over that loses included availability.
2. **Keyless cross-check, provisional only.** Open a few public `themoviedb.org/.../watch`
   pages to see how Prime's ad tier and add-on channels are labelled. Anything read this way
   is marked provisional and is never coded against: the repo tests every adapter against
   recorded real responses (`backend/sources/README.md`, the BGG section).
3. **Code pass.** `playthroughs.py`, `models.py` (Item and its `ux_items_external`,
   Playthrough, PlaySession, Recommendation, `PUBLIC_REVISION_TABLES`), `taste.py`
   (`engagement`, per-type rating means), `facets.py` and `tests/test_facets.py` (the TMDB
   strings in `FACET_MAP`), `strategies.py` and `tests/test_strategies.py`,
   `picker_routes.py` (`external_id` for non-IGDB items), `public_picks.py`,
   `public_outputs.py`, `intake/shelf_kinds.py`, `sources/tmdb.py`,
   `scripts/record_tmdb_fixtures.py`, `.github/workflows/nightly.yml`, `items.JOB_ROUTES` and
   `tests/test_job_token.py`, and the attribution notes in `backend/CLAUDE.md`.
4. **Throwaway measurement** (scratch folder, never committed): the weekly pool's request
   budget, as a table: discover pages per service and type, detail calls with
   `append_to_response`, serial time at the adapter's 20/s throttle, against the Monday
   nightly step's existing load. Plus the exact keyed probe (an extension of
   `record_tmdb_fixtures.py`) that records the fixtures the stories need, for Joey to run
   once a key exists. No slot packer: the brief settles its rules, and it has no technical
   unknown.
5. **Decide** each model question (auto mode: "my call"), and write the stories as
   ready-to-file specs (title, acceptance criteria, blocker).

## What result answers it

- Every TMDB acceptance item in #934 is either confirmed from an official page (URL cited)
  or listed as "needs a TMDB key: Joey" with the exact call that settles it.
- Each model question has one decision and its reason, checked against the code it touches.
- A story list in dependency order, each one PR and independently green, with the first
  story that needs a live key marked blocked on Joey.

## Timebox

2 hours of work. Past that, stop and write up what is known.

## Out of scope

Building any of it; setting or creating `TMDB_API_TOKEN`. Filing the stories is #934's last
acceptance item; the caller files them from the findings, so #934 stays open until then.

## Second opinion

Gate: spike card · Model: Gemini (Antigravity, `agy-call.sh plan`) · Conversation:
`280a0739-5f98-484f-8e66-e5ec605ec6a0` · Verdict: fix first · Exit 0, no denied actions.
Every finding was checked against the files named.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Provider ids and ad-tier splits cannot be settled from docs or rendered pages; a filter coded against doc-shaped payloads breaks the repo's recorded-fixture rule (`sources/README.md` BGG section) | Critical | **Accepted.** Step 2 is now provisional only, never coded against; the doc-shaped filter is dropped; the keyed probe for Joey replaces it |
| 2 | `FACET_MAP` holds only TMDB strings from one Dune fixture and `test_facets.py` forbids unrecorded strings; `picker_routes.py:164` drops non-IGDB `external_id` | Critical | **Accepted.** Code pass widened; facet coverage for films and TV becomes a story blocked on recorded fixtures |
| 3 | TMDB movie and TV ids collide under `ux_items_external`; no `ItemType.TV` while `test_strategies.py` pins strategies to `ItemType`; new public tables need `PUBLIC_REVISION_TABLES` triggers | Critical | **Accepted.** All three are decision points in the findings |
| 4 | Existing movie paths (item status through `playthroughs.py`, item rating, intake, `watch_next`, `taste.engagement`) | Important | **Accepted.** Added to the code pass and the decisions |
| 5 | Slot packer is over-built; the pool budget must cover detail calls, serial throttle, Monday nightly load | Important | **Accepted.** Slot packer removed; step 4 is now the budget table |
| 6 | Card depended on an uncommitted brief and said filing was out of scope | Important | **Accepted.** Brief decisions quoted above; filing is the caller's, #934 stays open until then |
| 7 | TMDB's own verbatim attribution is missing site-wide, and the CSP `img-src` matters | Important | **Accepted.** Attribution covers TMDB and JustWatch in the findings |
| 8 | TV failure cases: empty `episode_run_time`, season 0, keywords key, carry-over losing availability | Important | **Accepted.** Named in step 1 and answered in the findings |
| 9 | `test_job_token.py` pins `JOB_ROUTES`; keep `TMDB_API_TOKEN` on Render only | Minor | **Accepted.** In the code pass; the queue build runs as a Render job route |
