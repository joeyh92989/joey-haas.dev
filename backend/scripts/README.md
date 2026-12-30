# backend/scripts

One-off tools run by hand, and `walk_stores.py` and `cutouts.py`, which the
nightly workflow runs. Nothing here is imported by the app.

## record_igdb_fixtures.py

Records live IGDB responses into `tests/fixtures/` so the E7b snapshot parser
is tested against what the API actually returns.

**Why:** the IGDB docs, third-party code and this codebase's own assumptions
disagreed on the fields the snapshot now reads: `game_status` replaced the
deprecated `status`; time to beat is a separate endpoint in seconds; the
Nintendo 64 and Switch 2 platform ids are not in the official docs. A
fixture settles each one.

**Run** from `backend/`. With no arguments it searches IGDB for one
well-known game per platform the snapshot has to handle: Mario Kart World
(Switch 2), Breath of the Wild (Switch), Super Mario 64 (N64). The fixtures
pin the shape of IGDB's answers, and that doesn't depend on whose games they
are. IGDB game ids can be given instead.

```bash
./.venv/bin/python scripts/record_igdb_fixtures.py
```

**Needs** `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET` in `backend/.env`. It
loads config exactly as the API does, so every other required variable must
be set too. It makes 7 requests, spaced to stay within IGDB's 4-per-second limit.

**Writes**, response bodies only. No token, client id or secret is written or
printed:

| File | Contents |
|---|---|
| `tests/fixtures/igdb_games_e7b.json` | `/v4/games` for the ids, with the E7b field list |
| `tests/fixtures/igdb_time_to_beats.json` | `/v4/game_time_to_beats` for those ids plus ten unrated games, with the requested ids alongside, so a missing game can be told from one never asked about |
| `tests/fixtures/igdb_platforms.json` | `/v4/platforms` for `n64`, `switch-2`, `switch` |

It prints a summary: rows per file, how many unrated games had no time to
beat, and the platform ids. Commit the three files. They are test data, and
contain nothing private.

**Limits:** the unrated games are whatever IGDB returns first, so a rerun may
record different ones. The field list is duplicated from `sources/igdb.py`
`FIELDS` and has to change with it.

### `--upcoming` (Radar, E8c)

`--upcoming` records only one page of IGDB's upcoming release dates on
Nintendo Switch and Switch 2 into `tests/fixtures/igdb_upcoming_release_dates.json`,
for the lane-3 parser (`sources.igdb.parse_upcoming`). The query is built
from `UPCOMING_FIELDS` itself, so the fixture always has the fields the
parser reads; re-record when that constant changes. Needs the same IGDB
credentials as the default run.

```bash
./.venv/bin/python scripts/record_igdb_fixtures.py --upcoming
```

## record_comicvine_fixtures.py

Records ComicVine's `/issues` answer for two series into `tests/fixtures/`,
so the pull list's parser is tested against what the API actually returns.

**Why:** ComicVine's documentation lists `volume` among the issue fields but
doesn't clearly mark it filterable, and the pull list's one-request-per-series
call (`filter=volume:{id}`, newest store date first, ten rows) depends on it.
The script checks every returned issue belongs to the requested volume and
prints `HELD` or `NOT HELD`; it exits non-zero on `NOT HELD`.

**Run** from `backend/`, in the main checkout or any worktree. It searches
for Saga (Image, 2012; ongoing) and Y: The Last Man (DC Comics, 2002; ended),
matched on title, publisher and start year:

```bash
./.venv/bin/python scripts/record_comicvine_fixtures.py
```

**Needs** `COMICVINE_API_KEY`, read from the main checkout's `backend/.env`
(worktrees have none) and never printed. One request a second.

**Writes** `tests/fixtures/comicvine_issues_ongoing.json` and
`comicvine_issues_ended.json`: `{recorded_on, volume, issues}`, where
`issues` is the raw `/issues` body. Re-record when `ISSUE_FIELD_LIST` in
`sources/comicvine.py` changes; never edit a fixture by hand.

It also records Saga's `/volume/4050-46568/` detail with `VOLUME_FIELD_LIST`
(the tag lists the recommendation engine reads) into
`tests/fixtures/comicvine_volume.json`, the bare response body. Re-record
when `VOLUME_FIELD_LIST` changes. Five requests in all.

## probe_comicvine_issues.py

Probes the Comic Vine calls behind the public issue pages and records two
fixtures, so `fetch_issue_page`, `fetch_issue` and the description cleaner are
tested against what the API returns.

**Why:** the issue pages page a whole volume (`filter=volume:<id>`, 100 rows,
`sort=id:asc`) and need `description` on the list endpoint, so a volume costs
`ceil(n / 100)` calls instead of one per issue. The script prints `HELD` or
`NOT HELD` for the volume filter and says whether `description` came back on
every row; it exits non-zero when either is false.

**Run** from `backend/`, in the main checkout or any worktree:

```bash
./.venv/bin/python scripts/probe_comicvine_issues.py
```

**Needs** `COMICVINE_API_KEY`, read from the main checkout's `backend/.env`
(worktrees have none), never printed, and a fixture is refused if the key
appears in it. One request a second with the adapter's User-Agent.

**Writes** `tests/fixtures/comicvine_issues_page.json` (Saga, volume 46568,
the first 15 of its 72 rows, `{recorded_on, volume_id, issues}` where `issues`
is the trimmed raw body) and `comicvine_issue_detail.json` (the bare
`/issue/4000-303557/` body: Vinland Saga "Volume 1", a trade paperback found
through the issue search). Saga has no non-whole issue numbers, so the tests
that need `#0`, `#1.MU` and `#½` build them in the test file; do not edit the
fixtures by hand, re-record them when `ALL_ISSUES_FIELD_LIST` changes. Eight
requests plus nine image reads.

**Measured image keys** (Vinland Saga "Volume 1", read 2026-11-11 from the
first bytes of each file). The site uses `medium_url` for the strip and
`super_url` for the cover:

| key | pixels |
|---|---|
| `tiny_url` | 30x30 |
| `icon_url` | 80x80 |
| `thumb_url` | 112x160 |
| `small_url` | 450x640 |
| `medium_url` | 675x960 |
| `super_url` | 900x1280 |
| `original_url` | 640x910 |
| `screen_url` | 480x270 |
| `screen_large_url` | 1280x720 |

`original_url` is smaller than `super_url` here (the large size is scaled up
from it), and the two `screen_*` keys are 16:9 crops, not covers.

## record_tmdb_fixtures.py

Records TMDB's detail answer for Dune (2021, `/movie/438631`) into
`tests/fixtures/tmdb_movie.json`, with the adapter's own `DETAIL_PARAMS`
(`append_to_response=credits,keywords`), so the director and keyword
parsing is tested against the live shape.

```bash
./.venv/bin/python scripts/record_tmdb_fixtures.py
```

**Needs** `TMDB_API_TOKEN`, read from the main checkout's `backend/.env` and
never printed. One request. Re-record when `DETAIL_PARAMS` changes; never
edit the fixture by hand.

## record_watching_fixtures.py

Records live TMDB answers for the Watching feature into
`tests/fixtures/watching/`: US provider lists, a TV detail/keywords/season/
search for The Last of Us, one `/discover/tv` page per service whose name matches the
US TV list exactly (provider ids resolved by name from the fetched list; TMDB's
US name for Apple's service is `Apple TV`), one `/discover/movie` page (Netflix,
resolved by name from the US movie list), `/watch/providers` for three
hand-check titles, and movie and TV detail answers (including a show with an
empty `episode_run_time`, if one is found). Both discover calls use the
adapter's query builder (`sources.tmdb.discover_params`, page 1), but the
recorder sends one provider id per page, where production ORs a service's ids
(Prime is `9|2100`). The six `discover_tv_*.json` files other than
`discover_tv_apple_tv.json` were recorded before #1284, without
`include_adult`, `sort_by` or `page`.

```bash
./.venv/bin/python scripts/record_watching_fixtures.py
./.venv/bin/python scripts/record_watching_fixtures.py \
  --only discover_movie_netflix.json --only discover_tv_apple_tv.json
```

`--only <pattern>` (repeatable, fnmatch) writes and summarises only the matching
files, so new fixtures can be added without rewriting the others. The requests
are still made. Exit status 1 if a pattern wrote nothing.

**Needs** `TMDB_API_TOKEN`, read from the main checkout's `backend/.env` and
never printed. Several dozen requests, throttled by the adapter. Never edit a
fixture by hand.

## record_intake_demo.py

Records the public intake demo at `/shelf/intake`: one real shelf photo
through the same path a sitting's photo takes (the 3072px reading copy, one
model call with the reader's prompt and schema, the matcher against the
configured sources), written to `frontend/src/content/intake-demo.json`.

**Why a recording:** the site's public pages make no API or model calls
(intake spec, decision 9), so the demo replays a real run instead of making
one. Confidence in the file is the matcher's (string distance,
`shelf/matching.py`), never the model's.

> **Pick a shelf of published titles.** Everything on the photo becomes
> public text at `/shelf/intake`. Photograph only titles whose items are
> public (`is_public` true), and read the printed list before writing.

```bash
./.venv/bin/python scripts/record_intake_demo.py ~/Desktop/shelf.jpg
./.venv/bin/python scripts/record_intake_demo.py ~/Desktop/shelf.jpg --yes
```

The first run prints every string the file would publish (what was read,
each match's and candidate's title) and writes nothing. Re-run with `--yes`
once each is a title you are happy to publish.

To leave something out, add `--skip "<title>"` (repeatable; matched
case-insensitively as a substring of what was read or of the match's title)
and `--no-alternatives` (publish only each title's match, not the other
candidates a source offered, which can include fan mods and DLC). Both apply
to the preview too, so preview with the same flags you will write with.

**Writes** what was read, each title's kind and printed year, the
confidence (`exact`, `probable`, `check`), the match's and candidates'
titles and years, the source names and the read and match timings. No image
bytes, external ids or cover URLs: the public page loads nothing from a
third party. `--out PATH` writes elsewhere (for a look before replacing the
committed file).

**Needs** `LLM_PROVIDER` and its key, and the source keys for the kinds on
the shelf (`TMDB_API_TOKEN` for films), from the main checkout's
`backend/.env`, plus the variables `config.py` requires (its
`DATABASE_URL` is read, never written). One model call, not counted against
intake's daily budget, and one search per title.

**Refuses** (exit 1, nothing written, `--yes` or not) when the model reads
no title, any source could not answer (a busy source would show a miss that
is not one), or any match is an item whose `is_public` is false; the
refusal names the private titles.

Until the first recording, the committed file is a placeholder holding only
`{"provisional": true}`; the page shows that the demo is not recorded yet,
and its tests mock the content module. The recorder's own tests run on
`tests/fixtures/intake_demo/provisional.json`, a hand-made model answer and
search results, never on the public file. Re-record rather than edit.

## record_closet_sandbox.py

Writes `frontend/src/content/closet-sandbox.json`, the answers the public
closet sandbox reads (#1298): every temperature pair, occasion and bike
setting, run through the real rules in `closet/domain.py` over the invented
wardrobe in `closet/sandbox.py`. The file's shape is described there.

**Why a generated file:** the public page makes no API call and holds no
second copy of a rule.

```bash
./.venv/bin/python scripts/record_closet_sandbox.py
./.venv/bin/python scripts/record_closet_sandbox.py --out /tmp/sandbox.json
```

**Needs** nothing: no database, network, model or environment variable.

**Rerun it** after any change to a closet rule or to the wardrobe, and commit
the result. `tests/test_closet_sandbox.py` (in `backend`) fails on any
difference, so never edit the file by hand. The page's steps are 5 degrees;
rain, snow and wear history are not in it. The same test holds the file under
200 KB raw and 20 KB gzipped.

## record_closet_fixtures.py

Records one Marine Layer and one Duer product link for the closet's link way
in (`closet/resolver.py`, issue #398) into `tests/fixtures/closet/`: each
store's per-product JSON (`/products/<handle>.json`) and `robots.txt` byte for
byte, and an excerpt of the product page (its `<title>`, `og:title` and
JSON-LD scripts, copied verbatim into a bare document, because the whole page
is up to 1 MB the parser never reads), plus `manifest.json` with the links
and the day. All of it is public product data: no sign-in, no cookie.

```
./.venv/bin/python scripts/record_closet_fixtures.py
./.venv/bin/python scripts/record_closet_fixtures.py \
    --marinelayer https://www.marinelayer.com/products/<handle> \
    --duer https://www.duer.com/products/<handle>
```

Needs no key. It sends the catalogue's User-Agent, spaces requests two a
second, reads `robots.txt` first and records nothing a store disallows.
**Re-record, never hand-edit,** when a store changes its format or a product
is retired (the defaults are current products and will go); a new link means
updating the expected title, colour and size counts in
`tests/test_closet_resolver.py`. `tests/test_closet_resolver.py` and
`tests/test_intake_link_routes.py` run offline against these files; any body
in them that is not from these files is marked SYNTHETIC.

## record_physical_fixtures.py

Records the E7c physical-catalogue sources into `tests/fixtures/physical/`,
so every `physical_sources` parser is written against real bytes.

**Why:** the stores rename collection handles, the NSCollectors sheet moves
its header row and adds columns, and `switch2-tracker` changes shape without
notice. The research described each source as it was on one day; a fixture
recorded now shows what it is, and the run's printout is the drift report
compared against the spec's `STORES` table before any parser is written.

**Run** from `backend/`:

```bash
./.venv/bin/python scripts/record_physical_fixtures.py --list
./.venv/bin/python scripts/record_physical_fixtures.py --igdb
```

`--list` prints every request and the file it writes, without fetching.
Source names limit a run to those sources (`limited_run`, `super_rare`,
`registry`, `registry_switch1`, `tracker`, … — `--list` shows them all);
`--igdb` adds one page of IGDB's N64 catalogue. `--igdb-switch` adds one page of
IGDB's Switch titles and its search for "Death's Door", for the Switch 1 bulk
matcher.

`--all-pages` records every page of each store listing, walking until a short
page (at most 40 per listing), under the same `robots.txt`, throttle and
User-Agent rules, so `tests/test_physical_keys.py` sees every title a
refresh will key. On 2026-09-26 only two listings ran past one page (iam8bit
`new`, Strictly Limited `nintendo-switch`). The run re-records page 1 too,
and a re-recorded page 1 moves products that tests pin: to add only the
later pages, restore page 1 afterwards with
`git checkout -- 'tests/fixtures/physical/**/*.p1.json'`. JSON bodies over
20 MB (checked after download) and pages holding a product that is not an
object are refused unwritten, on every page.

```bash
./.venv/bin/python scripts/record_physical_fixtures.py --all-pages limited_run iam8bit strictly_limited premium_edition nicalis aksys_us aksys_eu fangamer super_rare pixelheart gamefairy oneprint
```

The run ends with the fixture directory's size. Past 40 MB, run it again with
`--strip-bodies` added: pages 2 and on are rewritten without descriptions,
which no key, platform or game-filter test reads (page 1 keeps its bodies for
the format and date tests).

**Needs:**

- Nothing for the stores, the tracker and `robots.txt`.
- `GOOGLE_SHEETS_API_KEY` in `backend/.env` for the registry and `registry_switch1`. To create it:
  in the Google Cloud project that holds the admin OAuth client, enable the
  Google Sheets API (APIs & Services → Library), then APIs & Services →
  Credentials → Create credentials → API key, and restrict the key to the
  Google Sheets API. A public ("anyone with the link") sheet needs nothing
  else.
- `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET` for `--igdb` and `--igdb-switch`, which load config
  exactly as the API does, so every required variable must be set too.

It makes about 62 requests at 2 per second, across every host, with the
tracker's User-Agent, and honours each host's `robots.txt` under
`User-agent: *` (a host without one is allowed).

**Writes**, response bodies only:

| Files | Contents |
|---|---|
| `shopify/<store>/<handle>.p1.json` | page 1 of `products.json` for each handle in the spec's `STORES` table (36), each product's `images` cut to the first |
| `woocommerce/<store>/category-<id>.p1.json` | page 1 of the Store API for each WooCommerce category (3) |
| `shopify/<store>/<handle>.p<N>.json`, `woocommerce/<store>/category-<id>.p<N>.json` | with `--all-pages`: pages 2 and on |
| `shopify/limited_run/product.html` | the first Switch 2 product in Limited Run's `coming-soon`, for the HTML step |
| `registry/properties.json` | the sheet's tab list (`sheets.properties`), mapping each gid to its current title |
| `registry/{details,upcoming_details,upcoming}.json` | the Release Details, Upcoming Releases and Upcoming Release Summary tabs, as `spreadsheets.values.get` returns them |
| `tracker/games.json` | a 30-game excerpt of `switch2-tracker`'s `data/games.json` |
| `robots/<host>.txt` | each host's `robots.txt` |
| `igdb/n64_page1.json` | with `--igdb`: one page of N64 games, id, name, cover and date |
| `registry_switch1/properties.json` | the Switch 1 sheet's tab list, mapping gid `2004832329` (Physical Release Master) and `1406641930` (CIAB) to their current titles |
| `registry_switch1/{master,ciab}.json` | the Switch 1 Master and code-in-a-box tabs, whole, as `spreadsheets.values.get` returns them, except that Master's LP #, Other Info, Verified By and Check cells are blanked below the header (the parser reads none of them, and Verified By holds the editors' handles); the run prints each tab's header, regions, cart IDs matching `limits.SWITCH_1_CART_ID_PATTERN`, date shapes, any Other/Edition Info mentioning downloads (counted before the blanking), and the Death's Door rows |
| `igdb/switch_titles_p1.json` | with `--igdb-switch`: the first 500 IGDB Switch games, paged by id, with id, name, first release date and alternative names |
| `igdb/switch_titles_deaths_door.json` | with `--igdb-switch`: IGDB's Switch search for "Death's Door", same fields |

A handle with a non-ASCII character gets an ASCII file name
(`nintendo-switch™-1` → `nintendo-switch-tm-1.p1.json`); the request uses the
percent-encoded handle.

**Credentials never leave the process.** The Sheets key is a query
parameter, so it is in no response body — the recorder checks anyway and
refuses to write a body that contains it. Failures are printed with every
credential masked, and a redirect is reported by host and path only.

**It prints** one line per file: product count and the distinct tag set for
a Shopify page (and a note when page 1 is full); product names for a
WooCommerce category; for the sheet, the tab titles, the header row it found
by content, the optional columns missing and the distinct `Card Type`
values; for the tracker, the fields and which game covers each case the
parser tests need. It exits 1 after the whole run if anything failed —
a non-200, a body that is not JSON, a `robots.txt` refusal, a missing tab —
so a gone handle or a sheet that refuses the key is loud, and the rest is
still recorded.

**The tracker excerpt.** The repository has no licence, so the full file is
never written. The excerpt takes the first game, in file order, for each case
the parser's tests need (per-region formats, `fmt` `c`/`k`/`b`/`d`/`?`, each
date form), then fills to 30 in file order.

**Re-record** when a store's handles change (the spec's `STORES` table and
`physical_sources/stores.py` change with them), when the sheet's columns
move, or when a parser needs a case the fixtures lack. Re-record one source
by name, commit the changed files, and fix any test the new shape breaks —
never edit a fixture by hand.

**Limits:** page 1 only, so a handle with more than 250 products is sampled,
not complete. The store list and User-Agent are duplicated from the spec and
must be kept in step with `physical_sources/stores.py` and `limits.py` once
they exist. The Limited Run product page is whichever Switch 2 product is
first today, so a rerun may record a different one.

**Deliberately not recorded:**

- **Atari.** Since 2026-09-25 its `products.json` answers every client —
  this User-Agent and a plain one alike — with a Cloudflare bot challenge.
  Getting past bot detection is off the table, so the store is out of
  `STORES` until the challenge goes; re-add its handles here and re-record
  if it does.
- **The Release Summary tab** (gid `558942722`). Release Details dates every
  row by region, so the summary adds nothing and is not read.
- **Product galleries.** Only the first image is kept, which is all
  `image_url` uses. The full arrays were a third of the recorded bytes.

## clear_store_release_dates.py

Clears release dates that Want / Already own copied from a store onto items
(#41).

**Why:** before #38, answering a Radar or Discover row copied the row's
`release_date` onto the new item whatever its source, so a store's date,
which is store data, could reach `/api/public/items` and What's next's
Wanted list. Since #38 only a public source's day-precise date is copied
(`recommendations_routes._item_release_date`). The script finds items that
still hold a copied date that rule would not copy today, by matching each
answered (wanted or owned) recommendation to its item on
`external_source` and `external_id` and comparing the dates. An item the
owner has edited to a different date no longer matches its row's date and is
left alone. So is an item whose date equals the one its own IGDB snapshot
gives: "Refresh game metadata" overwrites `release_date` from the snapshot,
so a matching value there is IGDB's, not the store's.

**Run** from `backend/`. The first command is a dry run: it lists the items
and changes nothing. The second clears their `release_date`.

```bash
./.venv/bin/python scripts/clear_store_release_dates.py
./.venv/bin/python scripts/clear_store_release_dates.py --apply
```

**Needs** `backend/.env`, read through `load_config()` as the API reads it,
so every required variable must be set. It uses `DATABASE_URL`, the pooled
URL the API uses.

**Safe to re-run:** a cleared item no longer matches its row, so a second
run finds nothing. `--apply` clears the dates in one statement that
re-checks each item's date, so an item changed since the dry run is skipped
and the count printed is the rows actually cleared.

**Limits:** it clears only dates that equal the recommendation's own, so a
store date the owner has since retyped to something else is not touched.
After `--apply`, pressing "Refresh game metadata" on
`/admin/collection` can refill dates from IGDB.

## migrate_neon.py

Runs Alembic against the production database (Neon) from the main checkout
or any worktree.

**Why:** a worktree has no `backend/.env`, and the main checkout's
migrations folder is `main`'s, which lacks the migration a PR adds. The
deploy order is *migrate, then merge*, so the migration has to run from the
PR's own worktree. The script finds the main checkout through git's common
directory, reads `DATABASE_URL_DIRECT` (only that variable) from its
`backend/.env`, and runs this checkout's Alembic with it.

**Run** from `backend/` in the worktree whose migrations should be applied:

```bash
./.venv/bin/python scripts/migrate_neon.py current   # the revision Neon is on
./.venv/bin/python scripts/migrate_neon.py history   # every revision, current marked
./.venv/bin/python scripts/migrate_neon.py upgrade   # alembic upgrade head
```

Check `current` first: it should name the revision before the PR's.

**Needs** `DATABASE_URL_DIRECT` in the main checkout's `backend/.env`, and a
`.venv` in the checkout it runs from.

**Limits:** there is no `downgrade`. Migrations are additive
(`migrations/README.md`), and rolling one back is a deliberate step taken
with `alembic` by hand. Output lines containing `://` are dropped so the URL
never reaches a terminal or a log; an Alembic error that quotes the URL loses
that line. To review the SQL first, run `alembic upgrade head --sql` by hand.

## walk_stores.py

Walks the nine Shopify stores from wherever it runs and posts each store's
rows to the API, which records the store's catalogue run. The nightly
workflow runs it on its GitHub runner, after the WooCommerce-only
`/api/physical/refresh`.

**Why:** Shopify rate-limits Render's shared outbound IP. From Render, nearly
every store request is answered 429, also after waiting out the 60-second
`Retry-After` (#77), because other tenants on that IP use the allowance up.
From a GitHub runner the same requests were all answered 200
(`docs/planning/2026-10-22-shopify-walk-on-runner-design.md`). The walk is
the API's own pure code (`physical_sources.shopify`); only where it reads
from moved. For each store it asks `GET /api/physical/stores/{key}/html-skip`
for the product pages read this week, walks, and posts
`POST /api/physical/stores/{key}/ingest`. The API applies the same archive
rule as a walk on Render (`physical_routes.record_store`).

**Run** from `backend/`. Store keys are optional; the default is every
Shopify store.

```bash
API_URL=http://localhost:8000 JOB_TOKEN=... ./.venv/bin/python scripts/walk_stores.py nicalis
```

**Needs** `API_URL` and `JOB_TOKEN` (the API's own `JOB_TOKEN`; the routes
are in `core.auth.JOB_ROUTES`), and only `httpx2` beside the standard library:
it imports no config, FastAPI or SQLAlchemy (a test pins that), so the
runner installs one package.

**Exit status:** 0 when every store's run is ok; 1 when any store's run
failed or was not recorded; 3 when the API answered 401, which the nightly
treats as configuration and fails the run. 2 is argparse's usage error.

**Answers:** a 422 names the row and the problem, and the API records it as
a failed run (`ingest_refused`), so `/admin/catalogue` shows the store
failing. A 409 means another call's refresh or resolve still holds the
catalogue lock; the rows are posted again after 90 seconds, up to six
times. A 200 that is not a run (a proxy's page) fails that store only.

**Limits:** a run's `started_at` is when its ingest arrived, not when the
walk began. A walk that raises is posted as one `internal` error, so the run
is recorded as failed rather than missing; a store never posted (the step's
timeout, a failed install) gets no run that night, and only the nightly's
summary shows it. The admin "Refresh stores" button still walks every store
from Render, and Shopify still answers it 429.

## cutouts.py

Cuts new closet photos out of their backgrounds on the nightly's GitHub
runner and posts each cutout to the API, which stores it for
`GET /api/closet/garments/{id}/image?variant=cutout` (the admin session
only; no public route serves a cutout).

**Why:** rembg's `u2net` needs about 1.5 GB per image and Render's free
instance has 512 MB, so the model runs on the runner (design D1,
`docs/planning/2026-12-17-cutout-nightly-job-design.md`). The API lists the
work and stores the result.

**Loop:** `GET /api/closet/jobs/cutouts/pending?limit=<cap>` (oldest garment
first; each garment carries its `category`, null when untagged), then for
each: fetch the photo, cut it out, gate it, and
`POST /api/closet/jobs/cutouts/{id}?photo=<md5>&result=ready|rejected` (a raw
WebP body for `ready`; for `rejected` the gate-failed cutout's WebP, or empty
when the photo was undecodable), then one
`POST /api/closet/jobs/cutouts/summary` with `ready`, `rejected`, `skipped`,
`failed`, `cap` and `remaining`. The API answers 409 when the photo was
replaced meanwhile; the job counts it `skipped`, not failed. The photo
fetch answers 409 once the garment has a cutout decision; that is `skipped`
too (nothing posted, the run goes on).

**The gate** (D3, Joey's verdict) runs on the cutout's alpha downsampled to
200 px on the long edge; foreground is alpha above 50%. A cutout is
`rejected` when the foreground is under 8% or over 85% of the frame, when
more than 4 connected parts each exceed 0.5% of the frame, or when the
largest part holds under 85% of the foreground. For `shoes` the two largest
parts are counted together against that 85%, so a separated pair passes
(#1281); any other category, and an unknown one (untagged, or an API that
does not send `category`), is judged on the largest part alone. Touching the
border is not a gate. Only a gate failure, an undecodable photo, or the API refusing a
body (422) is posted `rejected`, so one bad photo never takes a slot
every night; replacing the photo resets it. A gate failure keeps its cutout
bytes (served only by `?variant=preview`, so the garment page can show what
turning it on would do); the other two post no bytes. Any other cutter or encoder
exception counts as `failed` and posts nothing; three in a row stop the
run (the rest count `skipped`, the summary is still posted, exit 1). The
cutter, and so the model download, is built on the first garment, so a
night with nothing pending is cheap. The thresholds are
constants at the top of the script, tested at each edge.

**Output:** WebP with alpha, quality 90 (lower only if over 2 MB), at the
stored photo's width and height (the API requires a match; photos are
stored within 800 px on the long edge, and the script caps its own output at
800 px when no size is given).

**Run** from `backend/`:

```bash
API_URL=http://localhost:8000 JOB_TOKEN=... CUTOUT_CAP=5 ./.venv/bin/python scripts/cutouts.py
```

**Needs** `API_URL` and `JOB_TOKEN` (routes are in `core.auth.JOB_ROUTES`),
`httpx2` and Pillow, and `rembg[cpu]==2.0.61` (not in `requirements.txt`;
the nightly installs it on the runner; the first run downloads the model).
`CUTOUT_CAP` is the most garments per run (default 25, at most 100).
`rembg` is imported only when the cutter is made, so the gate and the loop
are tested without it (`tests/test_cutouts_script.py`).

**Exit status:** 0 when no garment failed; 1 when any garment's fetch or
post failed or the summary was not recorded; 3 when the API answered 401,
which the nightly treats as configuration and fails the run. 2 is
argparse's usage error. A failed night leaves garments `none`, so the next
night retries them.

## export_picker_fixture.py

Exports the collection as `tests/fixtures/picker_collection.json`, the
anonymised fixture the recommendation engine's regression tests run on
(recommendation engine spec, AC 5 and AC 6).

**Why:** the engine's failures showed up on the real collection — a game
with two tags and no keywords outranking games that shared several of my
facets — and a synthetic set only tests the cases someone thought of.

**Anonymised, because the repo is public:** titles, ids, covers, notes,
platforms and the public flag are dropped; items are keyed `game-001`,
`comic-001`, … in uuid order; every date becomes days before the export
day; `similar_games` keeps only links to other exported items. Ratings,
favourites, statuses, time to beat, runtime, comic read counts and each
run's journal totals are kept, since they are what the engine reads.

**Tags:** fixed vocabularies (genres, themes, modes, perspectives) and the
free-text tags `FACET_MAP` maps are kept as written. Every other keyword,
character, concept, team and location becomes a keyed hash
(`tag-3fa2c91b0d`), because that is where franchise and character names
live and they would say which games I own. The key is random per export
and never stored, so a word list cannot reverse it; within one export a
tag always gets the same pseudonym, so the engine scores the file exactly
as it scores the strings. Ignored tags are dropped.

**Curating facets** needs the readable strings, which the file no longer
has: `--coverage MIN` prints the unmapped tags of the live rows carried by
at least MIN items, to the terminal only, and writes nothing.

**Run** from `backend/`, in the main checkout or any worktree. It reads
`DATABASE_URL_DIRECT` from the main checkout's `backend/.env`, as
`migrate_neon.py` does, and never prints it. It only reads.

```bash
./.venv/bin/python scripts/export_picker_fixture.py --dry-run
./.venv/bin/python scripts/export_picker_fixture.py
./.venv/bin/python scripts/export_picker_fixture.py --coverage 3
```

`--public-only` exports public rows only. The run prints one line:
`exported N comic, N game, N movie; N tagged, N runs`. The file is
gitignored and stays on the machine that exported it: anonymised or not,
ratings, run dates and the shape of the collection could be matched back to
real games in a public repo. `test_taste_collection.py` and the export half
of `test_facets.py` skip where it is missing, so CI runs without it. A
`FACET_MAP` string that only the export carries goes in
`tests/fixtures/facet_attested.json`, which is checked against the export
wherever it exists.
Re-export when the engine needs newer data, never edit it by hand.

## facet_coverage.py

Lists the tags `facets.FACET_MAP` does not map yet, with how many items
carry each, most common first. It reads the anonymised export
(`tests/fixtures/picker_collection.json`, local only), never a database, so it is safe to
run anywhere.

**Why:** an unmapped tag still counts (it becomes a type-scoped facet such as
`game:keyword:luigi`), but it never bridges media and never joins a mood. The
map is tended from what the collection actually carries, not from memory.

```bash
./.venv/bin/python scripts/facet_coverage.py --min 2 --limit 50
```

A tag carried by two or more items is a candidate for a row (the curation
rule in `shelf/facets.py`). Copy the value exactly as printed:
`tests/test_facets.py` fails on any mapped string no fixture or export
carries.

Keywords in the export are pseudonyms (see `export_picker_fixture.py`), so
here they show as `tag-…` counts; read them with
`export_picker_fixture.py --coverage MIN` instead. A newly mapped keyword
appears in the file readably only after the next export, so map, then
re-export, then run `test_facets.py`.

## probe_llm_chain.py

Asks the live Gemini API what the LLM fallback chain needs to know before
it ships (`docs/planning/2026-11-11-llm-fallback-chain-plan.md`, task 1).

**Why:** Google publishes neither the free tier's daily quota per model nor
which thinking settings `generateContent` accepts on each model, and its
docs say `thinkingLevel` breaks the 2.5 models. The chain's model list, its
per-model thinking config and `FREE_TIER_DAILY_REQUESTS` in `llm.py` are
taken from this script's output, not from the docs.

**Run** from `backend/`:

```bash
./.venv/bin/python scripts/probe_llm_chain.py
```

**Needs** `GEMINI_API_KEY` in the main checkout's `backend/.env`. It loads
config exactly as the API does (through `migrate_neon.main_checkout_env`,
so it works from a worktree), so every other required variable must be set
too.

**Costs** nothing for the model list (`models.list`) and one request from
the day's free quota for each row of `CANDIDATES` whose model is listed:
one per chain model (six). Run it once, not in a loop.

**Prints** the served Flash models, then one row per probe: status,
latency, whether the answer parsed as JSON, the quota id and value from a
429 (`quotaValue` comes from the error body, which Google does not
document, so it may be blank), and the API's error message on any error
(the exception's name when no response came back). The key goes only in the request header and is never printed.

## closet_rank_images_probe.py

Measures the closet ranker with and without the shortlist's thumbnails
(spike #400, the tooling half; the feature is #401).

**Why:** `closet.today.reading.shortlist_images` can send up to four 400px
thumbnails per slot with the ranking prompt, but only when
`closet_settings["rank.images"]` is `{"enabled": true}`. It stays off until
this probe shows the latency and request size are acceptable. **Measured
2026-11-16** on a 50-piece closet (Gemini chain only): thumbnails add about
115 KB (10 to 16 images) and take about 25 s a call against 1.5 to 9 s for
text only, repeatably. Whether the picks improve is read by hand from
`picks`. The setting is off.

**Run** from `backend/`, against a local database with garments that have
photos (`--database-url` or `PROBE_DATABASE_URL`; a non-local host is
refused unless `--allow-remote`):

```bash
./.venv/bin/python scripts/closet_rank_images_probe.py \
    --database-url postgresql+asyncpg://localhost/stats_dev
```

Options: `--out PATH` (default `~/Developer/closet-seed/rank-images-report.json`,
outside the repo because the report carries real prompt sizes), `--day`,
`--occasion` (default `office`; several with commas, `office,weekend`),
`--repeat N` (calls per occasion, since timing varies), `--bike`.

**Needs** `GEMINI_API_KEY` and/or `ANTHROPIC_API_KEY` in the main checkout's
`backend/.env`. **Costs:** per provider, two requests (text only, then with
images): the Gemini chain from the free daily quota, Haiku billed. Two
requests per occasion and repeat, so keep both small.

**Writes** one JSON report, `{"runs": [...]}`, one entry per occasion and
repeat. Each run has the shortlist size, garments with photos, images
sent, and for each provider and each of `text_only` / `with_images`: seconds,
`prompt_bytes`, `images`, `image_bytes`, `image_bytes_base64`, `ok`, outfit
count or the error, and `picks`: the outfits the model chose with each
index replaced by the piece's slot and name (so the two answers can be read
side by side) and its reason. `usage` is always null: the providers' `complete_json`
returns the answer only, not token counts.

To turn the feature on after a good measurement, tick "Rank outfits from
photos" on the admin Closet Profile page (#555); it writes the `closet_settings`
row (key `rank.images`, value `{"enabled": true}`) that the planner reads. Tests never call a real provider; they use fakes
(`tests/test_closet_rank_images_probe.py`).

## closet_week_call_probe.py

Measures one week's closet ranking call on a pinned Flash model against a
pinned lite model (spike #556; the decision it feeds is #539).

**Why:** the plan queue asks the model once per day. This asks once for the
whole week: the rule shortlists for seven days in one prompt (each garment
numbered once, each photo sent once, under `IMAGE_BUDGET_BYTES`), answered as
seven `{date, outfits}` entries. The probe shows whether that fits the time and
output limits, how many days survive `closet.rank.validate`, and what it costs
from the free daily quota.

**Local only.** It reads a local copy of the closet (`--database-url` or
`PROBE_DATABASE_URL`; a non-local host is refused unless `--allow-remote`) and
stores nothing. Load the copy first with
`~/Developer/closet-seed/copy-closet-to-local.sh`. It builds the week as the
plan path does (rule picks, no model; each day's template lead counts as worn
by the days after it). The key is `GEMINI_API_KEY` in the main checkout's
`backend/.env`.

```bash
./.venv/bin/python scripts/closet_week_call_probe.py \
    --database-url postgresql+asyncpg://localhost/closet_probe
```

Options: `--models` (comma separated; default `gemini-3.6-flash,gemini-3.5-flash-lite`,
each pinned: no chain, no fall-through), `--repeats N` (default 2, per model and
mode), `--no-text-control` (skip the text-only call per model), `--start DATE`
(default tomorrow), `--out PATH` (default
`~/Developer/closet-seed/week-call-report-<date>.json`, outside the repo because
it carries garment names).

**The 300 s ceiling.** `llm.TIMEOUT` (120 s) and `TOTAL_BUDGET_SECONDS` (150 s)
would cut a slow call off. The probe sets both to 300 s inside its own process
(nothing in `llm.py` changes) and passes `budget_seconds=300, final=False`, so a
slow call is measured and flagged `over_120s` / `over_chain_150s`, and a
pinned 503 is one request, not two. `usageMetadata` token counts come from the
raw response, read by wrapping the provider instance's `_parse`.

**Dates.** The prompt asks for each day's date as `YYYY-MM-DD` only. The first
run used the older wording ("exactly as written", against lines that carry the
weekday too), and Flash answered `2026-12-04 (Friday)`; the probe now matches an
entry by its leading ISO date, and each call records `date_format_exact`
(whether every returned date was bare ISO), `answer_dates`, and the raw `answer`
(report file only, never printed).

**Thinking.** Each pinned model runs at its own `llm.THINKING_LEVELS` entry
(`MINIMAL` for both defaults); `--thinking LEVEL` (MINIMAL, LOW, MEDIUM, HIGH)
overrides it in this process only. The level used is recorded on every call.

**Time flags.** A call is flagged `over_120s` (`llm.TIMEOUT`), `over_chain_150s`
(the chain's budget), `over_first_share` (the budget divided by `SHARE_SPREAD`,
what a chain gives its first model) and `over_job_deadline` (the nightly plan
step's `JOB_DEADLINE_S`). The limits are read before the probe raises its own.

**Quota.** Photo calls (intake, the tag queue, and the plan queue when
`rank.images` is on; `--no-rank-images-on` to count it as text) count against
`VISION_ORDER[0]`, text calls against `TEXT_ORDER[0]`. Each model shows its fit
without intake and in the intake worst case (intake spends the model's day).

**The report** is rewritten after every call, so a crash keeps what was
measured. Each call records `finish_reason`, `cached_tokens` (calls run back to
back; later ones may hit Gemini's implicit prefix cache), `call_order`, and
photos wanted and trimmed by the week's byte budget; each day records its
forecast hours (0 means the month's normals stood in).

**Cost.** Defaults: 2 models x 2 repeats x 2 modes (photos, text) = 8 requests,
4 per model, out of 20 a day per model. Run it in the day, away from the
nightly jobs.

**Reading the summary.** It prints one line per call: seconds, prompt and image
bytes, output characters and tokens, `N/7 days pass`, any error, then the
reasons days failed (a missing date, outfits that did not hold up, numbers the
day did not list). Then the quota table: each model's 20 a day, what the nightly
consumers' defaults (closet tag and plan queues, comic tags, intake, Sunday
review) already put on it as first choice, and whether the week call fits
beside them. The summary has dates and numbers only, no garment names, so it can
be pasted into the issue. The report file adds each call's picks and, per day,
the two models' picks side by side; read those and mark a preference per day.
Output limits are not assumed: read the model's published limit from Google's
docs and compare it with the token counts.

Tests use fakes (`tests/test_closet_week_call_probe.py`); nothing in them calls
a model or a database.

## export_admin_volume_fixtures.py

Writes the admin volume editor's API bodies (`GET /api/comics/{id}/volumes`,
`GET /api/comics/volumes/{id}`, the delete preview, the owned/read PATCH, move
and Comic Vine link answers) to `frontend/e2e/fixtures/api/admin-volume*.json`.
Each body is validated through the real response model in `comics/schemas.py`
and dumped from it, so the frontend's component tests cannot carry a key the
API never sends. The data is invented. Run it again whenever one of those
models changes, then commit the JSON:

```sh
cd backend && ./.venv/bin/python scripts/export_admin_volume_fixtures.py
```

## export_intake_comic_fixtures.py

Writes a comic sitting at Check (`GET /api/intake/sittings/{id}`) and the
commit's answer (`POST /api/intake/sittings/{id}/commit`) to
`frontend/e2e/fixtures/api/intake-comic-sitting.json` and
`intake-comic-commit.json`. A book's `adds`, `contents_preview` and
`already_held` come from the real `intake.volume_plan.book_plan` and
`preview`; the whole body is then validated through `SittingOut` or
`CommitOut`, so the intake tests cannot carry a key the API never sends. The
data is invented. Run it again whenever those shapes change, format the JSON
the way the frontend's `format:check` wants, then commit it:

```sh
cd backend && ./.venv/bin/python scripts/export_intake_comic_fixtures.py
cd ../frontend && npx prettier --write e2e/fixtures/api/intake-comic-*.json
```

## export_public_comic_fixtures.py

Writes a public comic title's detail body (`GET /api/public/items/{id}`) for
each title kind, `frontend/e2e/fixtures/api/public-comic-run.json`,
`-book_line.json`, `-single_book.json` and `-both.json`, plus the issue wall of
the `both` title (`public-comic-wall-both.json`, `GET /api/public/items/{id}/issues`),
and the shelf's list body `frontend/e2e/fixtures/snapshot/comics.json`
(`GET /api/public/comics`, one title of each kind, rows built by the real
`public_comics._row` so `kind`, `volumes_owned` and `volume_numbers` come from
the backend; the e2e build paints it on `/shelf/comics`). Its `stats` come from
the real `public_comics.comic_stats` over the same books, so `books_owned`,
`volumes_missing` and `issues_read` are the backend's own sums. It also writes the
issue page bodies `issue.json` (a single and two books, one of another title),
`issue-single.json` and `issue-volumes.json` (`GET /api/public/items/{id}/issues/{n}`):
`also_in` comes from the real `public_issues.also_in_rows` and `held_single`
from `public_issues.held_single`, validated through `PublicIssuePage`.
The `kind` and the book line's `slots` come from the real `comics.domain.title_kind`
and `public_comics.volume_slots` run over unattached `ComicVolume` rows (the
script asserts each title's kind is the one it names), and each body is
validated through `PublicItemDetailOut` or `PublicWall`, so the title page's
tests and the e2e fixtures cannot carry a key the API never sends. The data is
invented; the ids match the fixture titles in
`frontend/e2e/fixtures/snapshot/`. Run it again whenever `PublicComicDetail`
or `PublicComicStats` changes, then format the JSON the way `format:check` wants and commit it:

```sh
cd backend && ./.venv/bin/python scripts/export_public_comic_fixtures.py
cd ../frontend && npx prettier --write e2e/fixtures/api e2e/fixtures/snapshot/comics.json
```

## seed_closet_profile.py

Seeds the closet profile's `style_words` and `weekly_occasions` (#554).

**Why:** the profile starts with no style words and the default week (office
Monday to Friday), so the planner treated a WFH Friday as an office day. The
script sets `style_words` to `casual`, `smart casual`, `put together` and the
week, Monday first, to `wfh`, `office`, `office`, `office`, `wfh`, `weekend`,
`weekend`. `DEFAULT_WEEK` in `closet/wardrobe/base.py` is unchanged.

**Target:** `--target local` (default) uses `DATABASE_URL` from `backend/.env`,
which may be the local dev database. `--target neon` uses `DATABASE_URL_DIRECT`,
the way `migrate_neon.py` does (from the environment, else the main checkout's
`backend/.env`). The output starts with `Target: local` or `Target: neon`,
never the URL.

**Run in production**, from the main checkout (dry run first, then apply):

```sh
cd backend
./.venv/bin/python scripts/seed_closet_profile.py --target neon
./.venv/bin/python scripts/seed_closet_profile.py --target neon --apply
```

Without `--target neon` the script touches the local database only: `--target local
--apply` refuses to write when `DATABASE_URL` points at a host other than
localhost, 127.0.0.1 or ::1, and says to use `--target neon`. The first output
line also names the host (hostname only).

**Needs** `DATABASE_URL_DIRECT` for `--target neon`; for local, `backend/.env`
with every variable `load_config()` requires. Output shows the fields before
and after, never a connection string.

**Safe to re-run:** a field is written only while it is unedited. An emptied
field, or a week equal to the default (office Monday to Friday), counts as
unedited and is seeded again, so clearing a field on the Profile page and
re-running brings the seed back. The row is locked while it is read and
written. A value edited on the Profile page is reported as
"kept" and left alone, and a second run changes nothing. `dislikes` and every
other profile field are never touched. A missing profile row is created.

## move_module.py

Moves one backend module to a new dotted name and rewrites every reference to
it (#1099, epic #961). It parses each `.py` with `ast` and edits by node
position, so comments and layout survive. The spike behind the epic found that
a text-based codemod blinds the purity guard and rewrites file names like
`"comics.json"`; this one avoids both.

**Run** from `backend/` (use `--dry-run` first; it prints each rewrite and
changes nothing):

```bash
./.venv/bin/python scripts/move_module.py --dry-run comics_routes comics.routes
./.venv/bin/python scripts/move_module.py comics_routes comics.routes
```

| Rewrites | Rule |
|---|---|
| `import old` | `from pkg import mod as old` when `old` is used bare (so `monkeypatch.setattr(old, ...)` hits the real module); `import old as a` keeps its alias |
| `from old import x`, multi-line `from old import (...)` | module name replaced in place; a trailing `# comment` stays |
| strings | only as the target of `patch(...)`, `patch.dict(...)`, `.setattr(...)` / `.delattr(...)`, `getLogger(...)` and `logger=`; any other string is left alone |
| guard names | strings in `PURE_MODULES` / `TOP_LEVEL`, file-name literals in a list, tuple or set (`"comics/routes.py"` -> `"comics/routes.py"`), the pyright `strict` list in `pyproject.toml` |

Then it runs `git mv` (a plain move outside git), creates missing package
`__init__.py` files holding only a docstring, and runs `ruff check --fix
--select I` and `ruff format` on the touched files (`--no-ruff` skips that). A
second run is a no-op. A moved name that also names a package keeps its
submodule imports (`from comics import routes` is not rewritten).

**Order:** when the target package has the same name as a module that still
exists (`comics/domain.py` and a new `comics/`), the run refuses, because the package
would shadow the module. Move that module first: `comics` -> `comics.domain`
must come before `comics/routes` -> `comics.routes`.

**Warns, does not guess:** `import a.b` for a dotted old name, `from a import
b` where `a.b` is the old name, a `from old import x, submodule` that mixes
both, relative imports that reach the old module (or sit inside it), any other
string equal to the old name or starting with `old.` (`import_module`,
`__import__`, `patch.multiple`, a file name such as `"comics.json"` when the old
name is `comics`), and quoted old file names in `pyproject.toml` outside the
pyright `strict` list. Fix those by hand. A `patch("comics.json")` string is
rewritten, since that is a real patch target form. The codemod does not move names between modules: only
whole files.

After a move, `tests/test_item_slugs.py` has `ALLOWED_BULK_INSERT = "shelf/commit.py"`
(a POSIX path from `backend/`): if `shelf/commit.py` moves, update that constant by hand.

**Tests:** `tests/test_move_module.py` runs it on a throw-away tree in a temp
directory, never on this repo.

## replay_forecast_history.py

Replays the recorded forecast history against the closet's re-plan threshold
(#826, story of #539). Reads `weather_snapshots` (one row per nightly weather
fetch, the last 21 days, oldest first), treats the first as the planning night
and prints one line per snapshot night (a rerun on the same night adds a line): how many of the planned days
`closet.weather_moved` would have re-planned, and why. A night with no snapshot
prints as a gap; a night past the 7-day plan window prints as outside it, so
`--since YYYY-MM-DD` starts the plan on the first snapshot at or after that
Denver date; fewer than two snapshots prints a message and exits 1. Read
only. The logic is the pure `closet/forecast_replay.py`.

```
./.venv/bin/python scripts/replay_forecast_history.py [--database-url URL] [--bike] [--since YYYY-MM-DD]
```

`DATABASE_URL` (or the main checkout's `.env`) is used when no URL is given.
Tests: `tests/test_forecast_replay.py`.
