---
type: spike-findings
status: done
issue: 934
epic: 933
mode: auto
---
# Watching spike findings: TMDB availability data and the watch log model (#934)

Card: `2026-12-14-watching-spike-card.md`. Epic #933. Brief:
`docs/planning/2026-12-13-watching-brief.md` (main checkout, not yet committed; its decisions are
quoted in the card).

## What happened

- **No key was used.** `backend/config.py:186` reads `TMDB_API_TOKEN` as optional,
  `render.yaml:194` declares it `sync: false`, and production has none by decision (#162). The
  spike created no account, requested no key and read no env file. `tests/fixtures/tmdb_movie.json`
  was recorded live once by `scripts/record_tmdb_fixtures.py` from the main checkout's
  `backend/.env`, so a local token may exist there; the spike did not look.
- **Docs pass.** TMDB's reference pages for the provider list, movie and TV watch providers,
  discover TV, TV series details, TV keywords, `append_to_response` and the FAQ. Each fact below
  names its page and whether it comes from a response example or a parameter list.
- **Keyless cross-check (provisional).** Three public `themoviedb.org/tv/<id>/watch?locale=US`
  pages and the site's US "Where to watch" filter, to see how ad tiers and add-on channels are
  labelled. The provider ids on those pages come from JustWatch click-out links, and at least one
  disagrees with TMDB's own docs (below), so none is used as a TMDB id.
- **Throwaway measurement** (scratchpad only, not committed): `pool_budget.py`, a request budget
  for the weekly pool, and five keyless round trips to `api.themoviedb.org/3/configuration` (401
  as expected) to time the network: 0.27 s cold, then 0.07, 0.07, 0.08, 0.11 s. Also a draft of
  the keyed fixture recorder the first story commits (`record_watching_fixtures.py`, modelled on
  `record_tmdb_fixtures.py`); it parses, and was never run.
- **Code pass.** As listed in the card's step 3, widened by its second opinion.

## What it shows: the TMDB facts

| #934 item | Answer | Source | Confidence |
|---|---|---|---|
| Provider ids (US) | TMDB's docs example lists **9 Amazon Prime Video** and **337 Disney Plus**; HBO Max is not in the example. The rendered watch pages give JustWatch ids: Prime Video 9, Prime Video with Ads 2100, HBO Max 1899, **Disney Plus 2706**. 337 against 2706 shows the two id spaces are not safe to mix. | [provider list](https://developer.themoviedb.org/reference/watch-providers-movie-list) (example); `themoviedb.org/tv/{100088,76479,82856}/watch?locale=US` | **Needs a TMDB key: Joey.** Read the ids from `GET /3/watch/providers/movie?watch_region=US` and `/tv` |
| Ad tiers separate? | Yes, as labels: "Amazon Prime Video" and "Amazon Prime Video with Ads" are separate providers, both under Stream (flatrate). "Amazon Prime Video Free with Ads" sits under Ads, apart from both. | rendered page for The Boys (76479); the US filter list | Provisional; confirm in the keyed provider list |
| Add-on channels separate? | Yes: "HBO Max Amazon Channel" is its own provider beside "HBO Max". Listing only the base providers leaves add-ons out with no extra rule. | rendered page for The Last of Us (100088); the US filter list | Provisional; confirm in the keyed provider list |
| "Included" monetization | `flatrate` on one of the base providers (Prime Video, Prime Video with Ads, HBO Max, Disney Plus). Not `ads` (Prime's free-with-ads catalogue is everyone's, not the subscription's), not `free`, `rent` or `buy`. | discover `with_watch_monetization_types` accepts `flatrate\|free\|ads\|rent\|buy`, comma AND, pipe OR ([discover/tv](https://developer.themoviedb.org/reference/discover-tv)); the rendered pages above | Hand check by Joey on three titles once the fixtures exist |
| Episode runtime | `episode_run_time` is an array of integers (example `[60]`). An empty array is a known case, so the parser falls back to `last_episode_to_air.runtime`, then the season's episode runtimes. | [TV series details](https://developer.themoviedb.org/reference/tv-series-details) (example) | Docs confirmed; the empty case needs a recorded fixture |
| Season and episode counts | `number_of_seasons`, `number_of_episodes`, and `seasons[]` with `season_number` and `episode_count`. Season 0 is Specials (272 episodes in the example), so counts and progress skip it. | same page (example) | Docs confirmed |
| TV keywords key | **`results`**, not `keywords` as on films (`sources/tmdb.py:124-128` reads `keywords.keywords`). Through `append_to_response` the nesting is unverified. | [TV keywords](https://developer.themoviedb.org/reference/tv-series-keywords) (example) | Key confirmed; appended form needs a fixture |
| Availability granularity | Per film and per series only; nothing per season or episode. | [TV watch providers](https://developer.themoviedb.org/reference/tv-series-watch-providers) | Docs confirmed |
| Staleness | JustWatch sends TMDB one feed a day. A change shows on TMDB after about 24 to 48 hours, sometimes more, and the API can lag behind TMDB's own site by hours. No bulk export exists. | TMDB staff on TMDB Talk: [freshness](https://www.themoviedb.org/talk/673f68df46541bbcd379ee55), [refresh schedule](https://www.themoviedb.org/talk/69a4dabadd6909ad57ccd9bf), [no export](https://www.themoviedb.org/talk/65a7c2572da84600bdaa800d) | Forum statements by TMDB staff, not reference docs |
| Leaving date | **None.** A watch-providers body holds only `link` and the provider arrays per country. The queue can only notice that a title has gone. | [movie watch providers](https://developer.themoviedb.org/reference/movie-watch-providers) (schema) | Docs confirmed |
| Credits | Watch-provider data "must attribute the source of the data as **JustWatch**". TMDB data needs "This product uses the TMDB API but is not endorsed or certified by TMDB" placed prominently, using an approved logo if a logo is used. The site carries the TMDB line nowhere today (`backend/CLAUDE.md`, the attribution note). | [movie watch providers](https://developer.themoviedb.org/reference/movie-watch-providers), [FAQ](https://developer.themoviedb.org/docs/faq) | Docs confirmed |
| Batching | `append_to_response` works on movie, TV, season, episode and person details. The docs name `videos` and `images` only, so `keywords,watch/providers` appended to TV details needs a fixture. | [append to response](https://developer.themoviedb.org/docs/append-to-response) | Partly confirmed |

### Pool budget (throwaway measurement)

Discover returns 20 per page. Discover runs **once per service and type** (Prime Video with its
ads tier, HBO Max, Disney+; films and shows), with `flatrate`. A discover result does not say
which provider matched, so a pipe-joined query cannot say which service a title is on, and
Prime's larger catalogue would crowd the other two out of a shared window. Detail calls fetch a
new candidate's snapshot. A warm week fetches only new or stale ones, assumed 15%. Serial time is
the larger of the adapter's 20/s throttle (`sources/tmdb.py:65`) and the round trip, and 0.15 s is
a conservative round trip from the timings above. `pool_budget.py` printed both tables. The first
is the pipe-joined query the first draft used, kept for comparison.

Pipe-joined (rejected):

| pages/type | discover calls | candidates | detail calls | total | serial s at 0.15 | serial s at 0.30 |
|---|---|---|---|---|---|---|
| 10 (cold) | 20 | 400 | 400 | 420 | 63 | 126 |
| 10 (warm, 15% new) | 20 | 400 | 60 | 80 | 12 | 24 |

Per service (chosen):

| pages/service/type | discover calls | candidates (max) | detail calls | total | serial s at 0.15 | serial s at 0.30 |
|---|---|---|---|---|---|---|
| **5 (cold)** | 30 | 600 | 600 | 630 | **94** | 189 |
| **5 (warm)** | 30 | 600 | 90 | 120 | **18** | 36 |
| 10 (cold) | 60 | 1200 | 1200 | 1260 | 189 | 378 |
| 10 (warm) | 60 | 1200 | 180 | 240 | 36 | 72 |

Five pages per service and type gives each service its own depth. Every build then knows exactly
which titles each service includes, with no extra detail calls. A warm week takes under a minute.
The cold first build can overrun a 300 s call at slow round trips, so the job caps detail fetches
per run (200) and finishes the rest over the following weeks; candidates without a snapshot wait.
All of this stays far below TMDB's ceiling of around 40 requests per second. `walk_stores.py`
runs every night in the 120-minute refresh step, and Mondays add `switch1`, Discover and the
closet opinion (`.github/workflows/nightly.yml:216-254`). So the call goes early in the step,
guarded by `weekly`.

## What it shows: the model

What the code says, and the decision each answer takes (auto mode, all my call):

1. **Table shape: a title row links to its item.** It is not the item standing in for the title.
   - `watch_titles` holds `media_type` (movie or tv), `tmdb_id`, a unique key on
     `(media_type, tmdb_id)`, a nullable unique `item_id` (`ON DELETE SET NULL`), title, year,
     poster, a `snapshot` JSONB (genres, keywords, runtime or episode runtime, season counts
     without specials), `rating` 1–10, `seen_before` (rated with no dated watch), `state` for a
     show (watching, finished, dropped) and `snapshot_fetched_at`.
   - `watches` holds `title_id` (cascade), `watched_on` (not null), `where_watched` (disc,
     prime, hbo_max, disney_plus, other), `minutes_in` (films only; null means finished), season
     and episode (shows only), a private `note` and `created_at`.
   - A rewatch is another row. Finishing a stopped film updates that stopped row to finished,
     so a film has at most one open (stopped) watch, kept by a partial unique index. Carry-overs
     read the open row.
   - Why: a film and a show then share one shape, and a streamed film needs no item. TMDB film and
     TV ids overlap, so a TV title in `items` would collide under `ux_items_external`
     (`models.py:174-182`). It would also need an `ItemType.TV`, which `test_strategies.py:39`
     ties to a strategy.
   - Linking: a disc item links when it has `external_source = 'tmdb'` and its id matches a
     movie title. A hand-entered movie item with no TMDB id has no title until it is matched in
     the admin item page; until then its watched state is the item's own, as today.
2. **TV is not an `ItemType`.** Shows live only in the log. The engine reads them as picker
   items of type `tv` built from log rows, scored by `score_pool` with a TV `Strategy` the queue
   module holds. That strategy is outside `STRATEGIES`, so `test_strategies.py` and the shelf
   stay as they are.
3. **One writer for "watched": `watch_log.py`.** It is the only module that writes `watches` and
   `watch_titles.state`. For a film linked to an item it keeps the item's runs in step in the
   same transaction:
   - The first finish calls `playthroughs.apply_status(item, FINISHED)` (`playthroughs.py:428`).
   - A rewatch of a film already finished calls `playthroughs.add_past` (`playthroughs.py:492`).
     `apply_status` to the status the item already has does nothing (`plan_transition`,
     `playthroughs.py:187-195`), so `times_completed` would never move.
   - For a linked movie, the item's status control and its playthrough edit routes
     (`items.py:1667-1718`) call `watch_log`, which writes the log and the runs together. It never
     calls back into those routes, so there is no loop. Item create and bulk import
     (`seed_rows`) stay as they are and link the title afterwards (decision 4).
   - No film is on the shelf today (`backend/CLAUDE.md`), so there is nothing to backfill.
4. **Rating: one value, kept in both places by one function.** `watch_log.set_rating` writes
   `watch_titles.rating` and the linked item's `rating` together. `PATCH /api/items/{id}` routes a
   linked movie's `rating` through it, so neither copy drifts. Linking a title to an item
   reconciles once: a title that already has a rating or finished watches pushes them onto the new
   item (a rating, and `add_past` runs) before the link is set. That is the common case, a film
   streamed first and the disc scanned later. The admin profile reads a linked film once, through
   its item.
5. **Public: the diary is its own page; the public set stays as it is.**
   - `public_picks` builds over public items only. Feeding log tables into `/api/public/next`
     would add them to `PUBLIC_REVISION_TABLES` with triggers (`models.py:1882-1901`), so the
     engine story extends the admin profile and the queue only.
   - The Watched diary is its own public GET, outside the public-next cache. `watch_titles` gets
     an `is_public` flag (default true). A title linked to a private item is hidden whatever its
     flag says.
   - New `/shelf/*` pages take the repo's gates: `item_slugs.RESERVED`, the `analytics.py`
     allowlist, the prerender list and its `render.yaml` rewrite, and `smoke.sh` (the new route,
     with `where_watched` and `note` in `PRIVATE_KEYS`).
6. **The weekly build runs on Render as a job route.** It is `POST /api/watching/jobs/pool`
   (story 9) and then `/api/watching/jobs/queue` (story 10), each added to `items.JOB_ROUTES`,
   `test_job_token.py`'s `EXPECTED` and its `_real_app()`.
   - `nightly.yml` calls them inside `if [ "$weekly" = true ]` (Monday 00:17 UTC, Sunday
     evening in Denver), early in the step, with a `workflow_dispatch` force input.
   - `TMDB_API_TOKEN` lives on Render alone, never in GitHub Secrets. With no token, the routes
     answer 200 `{ok: true, skipped: "tmdb not configured"}`, so Mondays stay green until Joey
     sets it.
   - Each route holds an `asyncio.Lock` (a 409 when busy) and calls `db.release_transaction`
     before TMDB calls (#645). `TmdbSource._get` gains one retry on a 429 or 5xx; it has none
     today (`sources/tmdb.py:89-94`). A failed build keeps last week's pool and queue, and swaps
     in the new rows in one transaction.
7. **The pool is stored between builds** in `streaming_pool`: a `(media_type, tmdb_id)` key, the
   snapshot, `services` (which services included it this build), `last_seen_at` and
   `detail_fetched_at`. Five discover pages per service and type. Details are refetched after 30
   days, at most 200 per run. Render's disk is ephemeral, so this is Postgres or nothing
   (`sources/tmdb.py:7-9`).
8. **Availability is checked twice.** First when the queue is built: the title is in this
   week's per-service discover result. Then when a slot is opened: one
   `/{type}/{id}/watch/providers` call. A carry-over that has lost included availability keeps
   its slot, marked "no longer on your services", and offers Swap. Progress is kept.
9. **Cold start: "rate a few", plus community score.**
   - A rated title with no dated watch (`seen_before`) becomes a picker item with status
     `finished`, so `BASE_WEIGHTS["finished"]` and `FINISHED_FLOOR` give it weight. Without that,
     `taste_weights` centres a rating on its type's mean and a few equal ratings would weigh
     nothing (`taste.py:133-160`).
   - Until the profile has references, `picker.quality` (community score, `picker.py:204`)
     carries the ranking.
   - The real blocker is facets. `FACET_MAP` holds TMDB strings from one Dune fixture, and
     `test_facets.py:83` rejects any string a recorded source response does not contain. Films
     and shows bridge to games and comics only once multi-genre film and TV fixtures are recorded
     and mapped.
   - **No TMDB similarity in this epic.** `score_pool` runs similarity for games only
     (`picker.py:550`), the reason text names IGDB (`picker.py:782`), and `similarity()` compares
     bare ids, which would let TMDB and IGDB numbers collide. `picker_routes.py:164` stays
     IGDB-only.
   - For shows: `PickerItem` gains `episodes_watched` and `episodes_total`, `taste.engagement`
     gains a `tv` branch, `dropped` maps to `abandoned`, and `TYPE_SUFFIX` gains `"tv"`.
10. **Credits.** One shared source-credit footer, built in story 3, the first page that needs
    it.
    - The TMDB line (verbatim, with a link to themoviedb.org) goes on every page that shows
      TMDB data: the log, the diary, the queue and rate-a-few.
    - "Streaming availability from JustWatch" goes on every page that shows or used provider
      data: the admin queue and the public queue, even when that shows titles only.
    - Text only, no logos, so the CSP stays as it is (`render.yaml:130` already allows
      `image.tmdb.org` for posters).
11. **Slots.** A film takes `ceil(runtime / 60)` slots, at most 3: two for 61 to 120 minutes,
    three past that. Episodes fill a slot by runtime. Progress is the highest
    `(season, episode)` logged outside season 0, not the latest row, so rewatching an earlier
    episode does not move it back. A show's snapshot is refreshed when progress reaches the
    cached episode count or the snapshot is older than 30 days.

```mermaid
erDiagram
  items ||--o| watch_titles : "disc links (item_id, nullable, unique)"
  watch_titles ||--o{ watches : "one row per watch"
  streaming_pool ||--o{ watch_queue_slots : "new picks"
  watch_titles ||--o{ watch_queue_slots : "carry-overs"
  items ||--o{ playthroughs : "kept in step by watch_log (apply_status, add_past)"
```

## Recommendation

Build it, in the order below.

- **Ship now, while the key is pending.** The log, the diary and logging films need no new TMDB
  response shapes: film search and detail already have recorded fixtures.
- **Waits on Joey.** Everything that reads provider ids, TV shapes or discover waits on one
  keyed fixture recording.
- **Shape.** Keep shows out of `items`. Keep `watch_log.py` the one writer: it keeps linked discs'
  runs in step through `playthroughs` and holds the one rating.
- **Weekly build.** Run discover per service, as Render job routes called from `nightly.yml` on
  the weekly night.

## Open questions for Joey

1. **Needs a TMDB key: Joey.** Story 1 is blocked until a token is in the main checkout's
   `backend/.env`, where `record_tmdb_fixtures.py` already reads it. Production
   (`TMDB_API_TOKEN` on Render, #162) is needed before story 9 does anything live, and before the
   Movie intake tile works for story 6. Setting it is a secret, so it is yours.
2. Which Prime tier do you have: with ads or ad-free? The plan counts both as included. Say if
   the queue should prefer the one you pay for.
3. After story 1 records the fixtures: name three titles whose status on your three services you
   can confirm in the apps, for the hand check of "included".

## Implementation stories (dependency order)

Each story is one PR and green on its own. "Blocked on Joey" means it cannot start until the key
exists.

1. **Watching: record the TMDB fixtures and pin the provider ids.** **Blocked on Joey (needs a
   TMDB key).**
   - Commit `backend/scripts/record_watching_fixtures.py`, modelled on `record_tmdb_fixtures.py`.
   - It records: the US movie and TV provider lists; TV detail with `keywords,watch/providers`
     appended; TV keywords; season 1; TV search; one discover page per service with `flatrate`;
     watch providers for three titles Joey can check by hand.
   - It also records detail for at least four multi-genre films and four shows, one of them with
     an empty `episode_run_time` if TMDB has one, for the facet story.
   - Add a `watching_providers.py` constant of base provider ids.
   - AC: a test reads each id and its provider name from the recorded provider list fixture, so
     none is typed from memory.
   - AC: add-on channels and Prime's free-with-ads are shown to be absent from the constant.
   - AC: the findings' provisional answers (ad tier, add-ons, appended keywords nesting, empty
     `episode_run_time`) are recorded as confirmed or corrected in `backend/sources/README.md`.
2. **Watching: the watch log tables and writer.** Additive migration 0044: `watch_titles` (with
   `is_public` and `seen_before`), `watches`, `ux_watch_titles_tmdb (media_type, tmdb_id)`, a
   unique nullable `item_id`, and one open film watch per title. `watch_log.py` holds pure rules
   and the one writer.
   - AC: a first finish of a linked film calls `apply_status`; a rewatch calls `add_past`, and
     `times_completed` counts both.
   - AC: finishing a stopped film closes that row.
   - AC: `set_rating` writes both copies, and `PATCH /api/items/{id}` routes a linked movie's
     rating through it.
   - AC: a linked movie's status control and playthrough edit routes go through `watch_log`.
   - AC: linking a title that already has a rating or watches pushes them onto the item.
   - AC: the migration cycle test passes, with no TMDB call.
3. **Watching: log a film by search, the admin log page, and the source credit.** Depends on 2.
   Uses the existing film search and detail, whose fixtures exist.
   - AC: search, pick, log watched or stopped (minutes in), rate, one-line note.
   - AC: a film seen before can be rated with no date.
   - AC: a shared credit component carries the TMDB line verbatim.
   - AC: an unconfigured TMDB shows the existing "needs a TMDB_API_TOKEN" reason, not an error.
4. **Watching: the public Watched diary.** Depends on 2 and 3. A public GET under `/api/public/`
   and a page under `/shelf/`, showing title, date and stars, never the service or the note.
   - AC: a title linked to a private item, or flagged not public, is left out.
   - AC: the new path is in `item_slugs.RESERVED`, the `analytics.py` allowlist, the prerender
     list and the `render.yaml` rewrite.
   - AC: `smoke.sh` checks the route, with `where_watched` and `note` in `PRIVATE_KEYS`.
   - AC: a changelog entry.
5. **Watching: TV titles and progress.** Depends on 1 and 2. Adds `TmdbSource` TV search and
   detail, parsed against story 1's fixtures.
   - AC: episode runtime falls back from `episode_run_time` to `last_episode_to_air.runtime`.
   - AC: season 0 is left out of counts.
   - AC: TV keywords come from `results`.
   - AC: a show has watching, finished or dropped.
   - AC: the next episode follows the highest `(season, episode)` logged, so a rewatch does not
     move it back.
   - AC: the snapshot refreshes at the cached episode count or after 30 days.
6. **Watching: link discs from intake.** Depends on 2. The movie intake kind and `disc_format`
   already exist (`intake/shelf_kinds.py:43,116`). This adds only the link: an item created with
   a TMDB id links to its log title, with the reconciliation from story 2.
   - AC: tests show a disc created through intake and through bulk import linking, and a
     hand-entered movie staying unlinked.
   - Loading the collection itself is Joey's sitting, once the production token is set.
7. **Watching: film and TV facets.** Depends on 1.
   - AC: `test_facets.py`'s `source_strings()` reads the new film and TV fixtures, with TV
     keywords under `results`.
   - AC: `FACET_MAP` gains TMDB genre and keyword strings found in those fixtures.
   - AC: theme and tone facets reach films and shows; form facets stay scoped to their type.
8. **Watching: films and TV in the admin taste profile.** Depends on 2, 5 and 7.
   - AC: log titles become picker items of type `movie` or `tv`, and a linked film is read once,
     through its item.
   - AC: a seen-before title counts as finished.
   - AC: `PickerItem` gains episode counts, `taste.engagement` gains a `tv` branch, `dropped`
     weighs as `abandoned`, and `TYPE_SUFFIX` gains `tv`.
   - AC: similarity stays games-only, and the public set is unchanged.
9. **Watching: the streaming pool job.** Depends on 1, and needs the production key to do
   anything live. Additive migration: `streaming_pool`. `POST /api/watching/jobs/pool` goes in
   `JOB_ROUTES` and in `test_job_token.py`'s `EXPECTED` and `_real_app()`, called from
   `nightly.yml` inside `weekly`, with a force input.
   - AC: discover runs per service and type, five pages, `flatrate`, and `services` is set from
     the result.
   - AC: at most 200 detail fetches per run; details are refetched after 30 days.
   - AC: 200 with `skipped` when TMDB is not configured; a 409 when busy.
   - AC: `release_transaction` before TMDB calls; one retry on a 429 or 5xx in `TmdbSource._get`.
   - AC: a failed run keeps last week's pool; no model call.
10. **Watching: the weekly queue build.** Depends on 8 and 9. Additive migration:
    `watch_queue_slots`. A pure packer, scoring, and `POST /api/watching/jobs/queue`, wired as in
    story 9.
    - AC: three 60-minute slots, with carry-overs first (a half-watched film, then next
      episodes).
    - AC: a film takes `ceil(runtime / 60)` slots, at most 3; episodes fill a slot by runtime.
    - AC: the workout-fit term marks down runtime misfits and subtitled titles, from
      `original_language`.
    - AC: the queue ranks on community score while the profile is empty.
    - AC: a failed build keeps last week's queue.
11. **Watching: the admin queue page.** Depends on 3 and 10.
    - AC: Watched, Stopped here (asks minutes in), Swap and Not this week, with Watched opening
      Wrap up.
    - AC: opening a slot re-checks availability; a title gone from your services says so and
      offers Swap.
    - AC: the TMDB and JustWatch credits show.
12. **Watching: the public queue view.** Depends on 4 and 10. Titles only, never a service.
    - AC: both credits.
    - AC: the same `/shelf/*` gates and `smoke.sh` checks as story 4.
13. **Watching: rate a few to start the profile.** Depends on 3, 5, 6 and 9.
    - AC: a page of popular films and shows from `streaming_pool`, plus owned discs.
    - AC: each takes a rating with no dated watch (`seen_before`).
14. **Watching: shelf views for discs.** Depends on 6 and 9.
    - AC: unwatched discs.
    - AC: DVDs worth upgrading, from `disc_format`.
    - AC: discs also included on a service, from `streaming_pool.services`.

## Second opinion

Gate: spike findings (findings and card) · Model: Gemini (Antigravity, `agy-call.sh plan`) ·
Conversation: `e4626116-3dc2-4c4f-ad8d-b93c0eb77880` · Verdict: fix first · Exit 0, no denied
actions. Every finding was checked against the files named. All ten were confirmed and accepted.
The doc above is the corrected version.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | A rewatch through `apply_status` is a no-op on a finished item (`playthroughs.py:187-195`); the item playthrough routes and hand-entered movies bypass the log | Critical | **Accepted.** Decision 3: `add_past` for a rewatch; linked movies' status and playthrough routes go through `watch_log`; hand-entered movies stay unlinked until matched |
| 2 | The one-way rating mirror drifts on `PATCH /api/items/{id}`, and linking a disc later loses a streamed rating | Critical | **Accepted.** Decision 4: `set_rating` is the one function; PATCH routes through it; link-time reconciliation |
| 3 | TMDB similarity contradicts `picker.py:550,782` and risks id collisions | Critical | **Accepted.** Similarity stays games-only; dropped from story 8 |
| 4 | A pipe-joined discover cannot say which service a title is on, and Prime crowds the others | Critical | **Accepted.** Discover runs per service; budget re-measured (`pool_budget.py`, second table); detail fetches capped per run |
| 5 | Broken dependencies (stories 3, 4, 6 on 2; 11 on pool, discs, queue); facet fixtures missing from story 1; `source_strings()` loader | Important | **Accepted.** Dependencies fixed, credit component moved to story 3, fixtures and loader added |
| 6 | Story 6 duplicated shipped intake code; story 10 too big; "over 60 takes two" wrong past 120 | Important | **Accepted.** Story 6 trimmed to linking; queue split into build, admin page, public view; `ceil(runtime / 60)`, at most 3 |
| 7 | Public diary ignored item privacy and the `/shelf/*` gates (`RESERVED`, analytics, prerender, smoke) | Important | **Accepted.** `is_public` plus the private-item rule; gates in stories 4 and 12 |
| 8 | Weekly job fails without the prod key; no lock, retry or `_real_app` wiring; `walk_stores` runs nightly and `closet-week` has no weekly guard | Important | **Accepted.** Decision 6: 200 skipped when unconfigured, lock, retry, `weekly` guard, force input; the nightly text corrected |
| 9 | Rating-only titles weigh nothing; `tv` lacks `PickerItem` fields, `TYPE_SUFFIX` and a strategy path | Important | **Accepted.** Seen-before counts as finished; TV fields, `dropped`→`abandoned`, `TYPE_SUFFIX`; the queue holds its own TV `Strategy` |
| 10 | Watch-row lifecycle, progress ordering, snapshot refresh, nullability unspecified | Minor | **Accepted.** Decisions 1 and 11 |
