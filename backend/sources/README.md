# `sources/` — metadata adapters

One module per external catalogue, behind a common interface.

## What this is and why

The tracker needs the same two things from every catalogue: find candidates for
a title, then fetch the details of one. The catalogues themselves have almost
nothing in common — JSON and XML, four different authentication schemes, wildly
different throttles, and one that is not open at all. Everything specific to a
source stays behind `SourceAdapter`, so the metadata picker
(`shelf/items_routes.py`), the photo importer (`importer.py`), and the bulk enrichment step
never learn which API they are talking to.

That boundary is what makes the rest testable. Resolution is a pure function of
a title and a list of candidates, so `shelf/matching.py` and the importer are covered
without a single network call or model call.

## The interface

```python
class SourceAdapter(Protocol):
    source_name: str  # "tmdb", stored in Item.external_source
    item_type: ItemType  # which media type this source answers for

    def configured(self) -> bool: ...
    async def search(
        self, query: str, year: int | None = None
    ) -> list[SourceResult]: ...
    async def fetch(self, external_id: str) -> SourceDetail: ...
```

`SourceResult` is one picker row: `external_id`, `title`, `year`,
`thumbnail_url`, plus `publisher` and `issue_count` (ComicVine only, else
`None`) so same-titled series can be told apart. `SourceDetail` is the full
record, mapped onto the columns `Item` actually has plus a `source_metadata`
snapshot.

Errors are typed (`sources/base.py`):

| Exception | Means | Becomes |
|---|---|---|
| `SourceNotConfigured` | No credentials on this deploy | 503 on the picker; `unresolved` in an import |
| `SourceRateLimited` | Refused for rate reasons, after retries | 429 |
| `SourceUnavailable` | Timeout, dropped connection or 5xx: transient (IGDB so far) | 502; stops a resolve batch |
| `SourceError` | Anything else | 502 |

`SourceNotConfigured` is deliberately not a failure. It means the feature was
never enabled here, so the right response is to disable that media type — not
to retry, and not to alert.

## Configuration is checked lazily, never at boot

`config.py` fails fast on the values the service cannot run without. Source
keys are **not** among them, and must not be added to `_REQUIRED`. Running
without a `SESSION_SECRET` is unsafe; running without a ComicVine key just
means comic lookups are unavailable. Requiring them would mean a deploy of the
film feature could not boot without a board-game registration.

The cost is that a mistyped key surfaces at first use rather than at boot.
`main.py` logs the configured sources at startup to close that gap:

```
INFO:main:metadata sources configured: comicvine, igdb, tmdb
```

If a source you expect is missing from that line, its variable is wrong.

## Throttling is per source

Each adapter owns a `Throttle`. A single global limiter set to the slowest
source's pace would make a shelf of films resolve at board-game speed. The
importer groups detections by source and runs the groups concurrently, serially
within each group, so a mixed batch is only as slow as its slowest rows — and
only those rows.

## The sources

| Source | Type | Auth | Throttle | Status |
|---|---|---|---|---|
| TMDB | `movie` | v4 Bearer token | 20 req/s | Working |
| IGDB | `game` | Twitch client-credentials token, cached | 4 req/s | Working |
| ComicVine | `comic` | `api_key` query param | ~1 req/s | Working |
| BGG | `boardgame` | Registered app + token | — | **Blocked** |
| Open Library | none (ISBN lookup) | none | 1 req/s | Working, see below |
| Metron | none (a trade's contents) | `METRON_TOKEN` Bearer | 1 req/s + its headers | Working, see below |

### TMDB — `TMDB_API_TOKEN`

themoviedb.org → Settings → API → request a developer key. Free for
non-commercial use. Both the v3 `api_key` parameter and the v4 token grant
identical access; the token is used because it works across both API versions.

Rate ceiling is around 40 requests/second and TMDB says it may change, so 429
is handled rather than designed around.

**Attribution is required** wherever this data is shown: "This product uses the
TMDB API but is not endorsed or certified by TMDB", plus a link to
themoviedb.org. It is on the collection page.

The detail call is `/movie/{id}` with `append_to_response=credits,keywords`
(`DETAIL_PARAMS`), still one request. Keywords land in
`source_metadata.keywords` by name, every one of them, and the key is absent
when the film has none; the recommendation engine reads them as facets.
The TMDB genre and keyword strings in the film and TV fixtures
(`tests/fixtures/watching/`) are mapped in `shelf/facets.py`'s `FACET_MAP`, and
`tests/test_facets.py` holds each to a fixture. A show's keywords sit under
`results`, not `keywords`, so facet code that reads a TV response must look there.
`scripts/record_tmdb_fixtures.py` records the fixture.

#### Watching: confirmed from recorded fixtures (2026-12-17)

`scripts/record_watching_fixtures.py` records live responses into
`tests/fixtures/watching/`. The spike's provisional answers, checked against
them (`tests/test_watching_providers.py` pins each one):

- **Provider ids (corrected).** From `provider_list_tv_us.json` and
  `provider_list_movie_us.json`: Netflix 8, Amazon Prime Video 9, Amazon Prime
  Video with Ads 2100, HBO Max 1899, Disney Plus 337, Hulu 15, Apple TV 350.
  Disney Plus is 337; the spike read 2706 from a rendered page; it is not a
  provider id in the recorded TMDB US lists. The constant is
  `watching_providers.BASE_PROVIDER_IDS`.
- **Ad tier is separate (confirmed).** `providers_the_boys.json` lists 9 and
  2100 under `flatrate` and 613 ("Amazon Prime Video Free with Ads") under
  `ads`. Only 9 and 2100 are base services.
- **Add-ons are separate providers (confirmed).** "HBO Max Amazon Channel"
  (1825) is its own provider and is the `flatrate` entry for The Last of Us in
  `providers_the_last_of_us.json`. Add-on channels are not in the constant.
- **Appended TV keywords nest under `results` (confirmed).** In
  `tv_detail_appended.json` it is `keywords.results`, the same key as the
  standalone `tv_keywords.json`, not `keywords.keywords` as movies use.
  Appended `watch/providers` is `watch/providers.results[region]`.
- **`episode_run_time` can be empty (confirmed).** It is `[]` in all four
  recorded shows (`detail_tv_andor.json`, `detail_tv_severance.json`,
  `detail_tv_the_boys.json`, `detail_tv_the_last_of_us.json`), so the parser
  must fall back when it is empty.

### IGDB — `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET`

A Twitch account with 2FA → dev.twitch.tv/console → register an application.

`api-docs.igdb.com` was unreachable (403) when this was written, so everything
here was confirmed against the live API instead:

- The client-credentials grant returns a `bearer` token with `expires_in` of
  about 65 days. It is cached on the adapter and refreshed on a 401.
- Queries are Apicalypse bodies POSTed to `/v4/games`.
- No rate-limit headers come back, so the documented 4 req/s is unverified.
- **`first_release_date` is a Unix timestamp, not a date string.** The shared
  `year_from_date` helper reads `1559001600` as the year 1559 — plausible
  enough to survive review, and it would then filter the candidate list in
  `shelf/matching.py` and hide the right game. `year_from_unix` exists for this.

`creator` is the developer, not the publisher.

No attribution required; credited anyway.

**Batched fetch and time to beat (E7b).** `fetch_many(ids)` answers the bulk
refresh (`POST /api/items/refresh-metadata/bulk?type=game`): one `/v4/games`
query per 100 ids, with an explicit `limit 100;` because the default is 10,
plus one `/v4/game_time_to_beats` query per batch. `_query(body, endpoint)`
names the `/v4` resource and shares the token and the 4-per-second throttle.
Time to beat comes back in seconds and is stored in hours to one decimal. A
game with no submissions is absent from that endpoint, so its snapshot has
no `time_to_beat` key; zeros are never stored. `game_status` replaced the
deprecated `status`: the snapshot's `release_status` stores it as returned,
and 0 means released, so it is never tested for truthiness.

**Comics and movies refresh too.** The same route takes `type=comic` and
`type=movie` ("Refresh comic metadata" and "Refresh movie metadata" on
`/admin/collection`). Neither Comic Vine nor TMDB has a batched detail call,
so those go one `fetch` per linked item; a failed fetch counts as `failed`
and the rest still land. A comic keeps its pull-list issue snapshot
(`issues`, `released`, `ongoing`, `fetched_on`). Other types answer 422. The
route is admin-session only and not in `JOB_ROUTES`.

These shapes are pinned by fixtures recorded from the live API with
`scripts/record_igdb_fixtures.py` (see `scripts/README.md`). Re-record when
`FIELDS` changes.

### ComicVine — `COMICVINE_API_KEY`

comicvine.gamespot.com/api → free account → key. Tracked at the **volume**
(series) level: a shelf is organised by series, so the row is "Saga", not
"Saga #17".

Two things their documentation does not tell you, both confirmed live:

- **A custom `User-Agent` is required.** With a default HTTP client agent
  ComicVine answers `403 Anonymous Bot or Scraper Blocked`.
- **Errors arrive inside a 200 body.** A status check alone reads
  `{"error": "Invalid API Key"}` as an empty result set.

Their docs state no rate limits at all — the 200-per-hour figure repeated
elsewhere is not theirs — so this throttles at ~1 req/s and never fans out.
`/search` cannot exceed `limit=10`, which their docs do say.

ComicVine exposes no community rating, so `source_metadata` has no
`community_score` key rather than a null one implying the field exists.

The detail call (`fetch`) asks for `VOLUME_FIELD_LIST`: the search fields
plus `characters`, `concepts`, `teams` and `locations`. Each is stored as a
list of names, the first `CV_TAG_LIMIT` (25) of them, and left out when the
volume lists none (Saga lists no teams). Search keeps the short
`FIELD_LIST`. The recommendation engine reads these as a comic's facets.

**Issues** are read only for the pull list (`fetch_issues`): one
`/issues/?filter=volume:{id}&sort=store_date:desc&limit=10` call per series,
mapped onto `source_metadata.issues` with `released`, `ongoing` and
`fetched_on` worked out in `comics.comic_snapshot`. An answer holding any
other volume's issue is refused whole, so an ignored filter can never fill a
row with the catalogue's newest issues. Which issues I own stays range text
on the row; there is no issue table. `search_volumes` is the pull list's
series search: the picker's rows plus publisher and issue count.

**Issue pages** read a whole volume, for the public issue pages:
`fetch_issue_page(volume_id, offset)` is
`/issues/?filter=volume:{id}&sort=id:asc&limit=100&offset=N` with
`ALL_ISSUES_FIELD_LIST`, which includes `description` (confirmed on the list
endpoint, so a volume costs `ceil(n / 100)` calls). It returns only the whole
numbers `comics.issue_number` accepts (`#0`, `#1.MU` and `#½` are listed by
Comic Vine and dropped here), the cover as `image.medium_url` and the large
cover as `image.super_url`, and refuses a foreign volume like `fetch_issues`.
`fetch_issue(cv_id)` is one `/issue/4000-{id}/` for an edition's link: any
number, `None` when Comic Vine has none (it answers an unknown id with a 200
and `"error": "Object Not Found"`, raised as `SourceNotFound` and caught
there; every other error raises). `search_issues(query)` is `/search/` over
`resources=issue`. Descriptions are cleaned by `cv_text.paragraphs` (stdlib
parser: paragraphs only, tables and scripts dropped). Probe and fixtures:
`scripts/probe_comicvine_issues.py`.

Strictly non-commercial; a personal portfolio qualifies. **A link back to Comic
Vine is required** where its data is shown.

### Open Library — ISBN lookup, no key

`sources/openlibrary.py`, for the intake's ISBN box and barcode scan (story
#336). **Not a `SourceAdapter`**: it answers "what is this ISBN", not "find a
title", so it has no item type and is not in the registry; `intake/isbn_route.py`
calls `lookup(isbn)` directly. Comic Vine has no ISBN field on anything; Google
Books needs a key; ISBNdb is paid; WorldCat Classify is retired.

`GET https://openlibrary.org/api/books?bibkeys=ISBN:<isbn13>&jscmd=data&format=json`.
Confirmed live (2026-11-18, fixtures recorded with curl):

- The answer is an object keyed `ISBN:<isbn13>`; **a book Open Library does not
  have is `{}` with a 200**, never a 404, so a miss is `lookup` returning `None`.
- It has `title`, `subtitle`, `publishers[].name`, `publish_date` (free text:
  read the four-digit year), `number_of_pages` and `cover.{small,medium,large}`.
  **No series and no volume number**: "Volume One" arrives in the subtitle, so
  `parse_volume_number` reads "Volume One", "Vol. 2", "Book Three" (and
  nothing else, never a guess). Open Library data is also uneven: a random valid
  ISBN usually exists, with whatever a contributor typed.
- `normalize_isbn` runs first: hyphens and spaces dropped, ISBN-10 (with `X`)
  checked and converted to 13, ISBN-13 must start 978/979 and pass its check
  digit. A bad code raises `InvalidIsbn` and no request is made.
- Rate limit 1 request a second, 3 with an identifying `User-Agent`
  (https://openlibrary.org/developers/api): `USER_AGENT` names joey-haas.dev,
  and the adapter throttles at 1 a second. `TIMEOUT` is 10 s.
- Errors: 429 is `SourceRateLimited`, a timeout, dropped connection or 5xx is
  `SourceUnavailable`, anything else `SourceError`. The route turns all of
  them into `found: false` with a `reason`.
- **Covers are linked, never copied** (the Internet Archive asserts no
  proprietary rights over the data, https://openlibrary.org/developers/licensing,
  but a hot-linked image is the lighter choice); only bibliographic facts are
  kept.

Fixtures: `tests/fixtures/openlibrary_saga.json` (9781607066019) and
`openlibrary_miss.json` (`{}`, recorded for 9789999999995) are real; the 429,
timeout and 5xx cases in `tests/test_sources_openlibrary.py` are hand-written
fakes of the HTTP client and say so.

### Metron — `METRON_TOKEN`, a trade's contents (#337)

`sources/metron.py` (client, reprint reader) and `comics/metron.py` (the search
and ranking). **Not a `SourceAdapter`**: it answers "which issues does this
trade collect" for the volume page's Find contents button, not "find a title".
Design: `docs/planning/2026-11-18-metron-contents-design.md`. Auth is
`Authorization: Bearer <token>` (an account's API Tokens page, free). **The
token is optional config, read lazily** (`config.metron_token`, never in
`_REQUIRED`; without it the route answers `status: not_configured`). It is sent
in one header and never logged: the log lines name the path only, errors carry
the exception class not the request, and the HTTP loggers stay at WARNING.

Confirmed live (2026-11-18, real fixtures `tests/fixtures/metron_*.json`):

- `GET /api/issue/?series_name=Saga&number=1` matches the name as a
  **substring**: 34 rows, alphabetical, "Clone Saga" first and the Saga trade
  24th. So `comics.metron.pick_rows` keeps only rows whose series name equals the
  title (`comics.contents.normalize_name`), trade-labelled rows first, at most 5
  detail calls. There is **no ISBN filter**, so the ISBN is a match check only.
- `GET /api/issue/{id}/` has `isbn`, `title`, `page`, `resource_url`,
  `series.series_type.name` and `reprints`. **On a trade `reprints` is its
  contents** (`Saga TPB (2012) #1`: Saga (2012) #1 to #6); **on a single issue
  it is the trades that reprint it**. Only a collected series type (Trade
  Paperback, Hardcover, Omnibus, Graphic Novel, ...) with reprints is proposed.
- `parse_reprint` reads `"Name (2012) #1"`; `entries_from_reprints` groups by
  series and year, merges consecutive numbers (`#1-6`, `#1-2, #4`), keeps a
  non-whole number (`#1AU`) in the text and an unreadable line whole as the
  series name with no issues, never dropped. Metron rows are text only, never
  linked.
- Limits come as `X-RateLimit-Burst-*` and `X-RateLimit-Sustained-*` headers
  (seen: burst 20, sustained 5000; not hard-coded) and a 429. After a response
  with `Burst-Remaining` of 1 or less, the next call waits for `Burst-Reset`
  (epoch seconds, at most 10 s, else `MetronRateLimited`). A 429 is
  `MetronRateLimited` (carries `retry_after`); 401 and 403 are
  `MetronUnauthorized`; a timeout or 5xx is `SourceUnavailable`. The route turns
  every one into a `status` and a sentence, never a 500. `User-Agent` names
  joey-haas.dev, `TIMEOUT` 15 s, throttle 1 call a second.
- Not done: `If-Modified-Since` re-checks (nothing is stored per candidate to
  re-check) and the per-issue `resource_url` on the public credit (no column;
  the credit links metron.cloud).
- **Licence: CC BY-SA 4.0.** The public volume page credits "Contents from
  Metron (metron.cloud), CC BY-SA 4.0, reformatted into issue ranges" with both
  links wherever a collects row has source `metron` (`metron_credit` is in the
  body only then). Those entries are the only part of the site under that
  licence.

Fixtures are real except where a test says FAKE (401, 429, 5xx, timeout, the
rate-limit headers). Re-record with `zsh -ic 'curl -H "Authorization: Bearer
$METRON_TOKEN" ...'` straight into a file, then check it holds no token.

### BGG — blocked

BGG's XML API is no longer open. Verified 2026-09-01: `xmlapi2` and the older
`xmlapi` both return

```
401 Unauthorized. See https://boardgamegeek.com/using_the_xml_api
```

for every request, under a custom User-Agent, a browser User-Agent, and none at
all. BGG began requiring registered applications and authorization tokens in
late 2025.

`bgg.py` therefore implements only the configuration check. Search and detail
parsing are deliberately **not** written against the documented XML shape,
because nothing here could verify them — every other adapter is tested against
recorded real responses, and recording one needs a token. Guessing the mapping
would produce code that looks finished, passes fixtures it invented for itself,
and fails on first contact.

The behaviour until then is correct rather than merely absent: board games read
from a photograph import as manual rows carrying the title that was read, and
the picker reports the source as unavailable.

**To finish it:** register at the form linked from
`boardgamegeek.com/using_the_xml_api`, set `BGG_TOKEN`, record real `search`
and `thing` fixtures, then implement `_parse_search` and `_parse_detail` the way
`tmdb.py` does. `thing` accepts up to 20 comma-separated ids per request, and
HTTP 202 means "queued, retry". Note that "Powered by BGG" attribution is
required for public-facing use.

## Physical editions are elsewhere

Which games exist on a cartridge -- the r/NSCollectors registry, the boutique
stores, IGDB's N64 list -- is not a metadata source and does not use this
interface. It lives in `physical_sources/`; read `physical_sources/README.md`.
It reuses the IGDB adapter here to resolve what it finds.

## Adding a source

1. Write `sources/<name>.py` with a class exposing `source_name`, `item_type`,
   `configured()`, `search()`, `fetch()`.
2. Keep parsing in pure `_parse_search` / `_parse_detail` methods. Only
   `search` and `fetch` touch the network — that is what lets the tests run
   against recorded responses rather than a mocked HTTP client, which would
   only assert that the mock was configured the way the test configured it.
3. Record real fixtures into `tests/fixtures/` once, by hand, and commit them.
4. Add the credential to `config.py` as an optional field. Do not touch
   `_REQUIRED`.
5. Add one line to `build_registry` in `registry.py`.
6. Add the attribution to the collection page if the source requires one.

Nothing else changes. The picker, the importer, and bulk enrichment pick it up
through the registry.

#### TMDB TV (#1064)

`sources/tmdb_tv.py` holds the pure TV parsers; `TmdbSource.search_tv` and
`fetch_tv` call them (`/search/tv`, `/tv/{id}?append_to_response=keywords`).
TV is not an `ItemType`; the snapshot feeds `watch_titles`. Keywords come from
`results`. Season 0 is left out of `seasons`, `number_of_seasons` and
`number_of_episodes`. Episode runtime falls back `episode_run_time` ->
`last_episode_to_air.runtime` -> median of season 1's episode runtimes (fetched
only when the first two are empty). Progress and snapshot-refresh rules live in
`watch_log.py` (`next_episode`, `progress_count`, `snapshot_refresh_due`).

#### TMDB discover and the streaming pool (#1068)

`sources/tmdb_discover.py` holds the pure `parse_discover(media_type, payload)`;
`TmdbSource.discover(media_type, provider_ids, page)` calls
`/discover/{movie|tv}` with `watch_region=US`, `with_watch_providers` (ids OR-joined with
`|`) and `with_watch_monetization_types=flatrate`, most popular first, and returns the rows
with `total_pages`. `TmdbSource.fetch_title(media_type, id)` is `fetch` for a film and
`fetch_tv` for a show. `_get` now retries once, after `RETRY_DELAY` (or a numeric
`Retry-After`, at most `MAX_RETRY_WAIT`), on a 429 or a 5xx; a second failure raises as before.

**Movie discover is not recorded.** `tests/fixtures/watching/discover_tv_*.json` are real
pages; there is no film discover fixture. The film mapping reads the field names TMDB's
discover-movie reference gives (`title`, `original_title`, `release_date`; `id`,
`poster_path`, `vote_*`, `popularity`, `original_language` and `genre_ids` are shared with
TV), and its test runs on a TV page re-keyed to those names. It proves the mapping, not a
real film response: record one (`record_watching_fixtures.py`) when a key is available and
replace the synthetic page. The service-to-provider-id map is
`watching_providers.POOL_SERVICES`; the build is documented in `docs/planning/2026-12-17-watching-pool-design.md`.

**Watch providers (#1070).** `TmdbSource.watch_providers(media_type, tmdb_id)` calls
`/{movie|tv}/{id}/watch/providers` and returns the set of US `flatrate` provider ids (empty when TMDB lists
none; a failed call raises, so "nowhere" and "unknown" differ). `parse_watch_providers` is tested against the
recorded standalone responses `tests/fixtures/watching/providers_*.json`, so no new fixture was needed.
