# Backend

The FastAPI service behind joey-haas.dev: the admin API, the public read API,
and the nightly job endpoints. Public page content is static and ships in the
frontend bundle, so nothing here is on a visitor's critical path.

The root [README](../README.md) covers the whole project (deploy, the shelf,
Closet, intake, smoke tests). This file is the backend's own front door.
[CLAUDE.md](CLAUDE.md) holds the conventions and the long design notes; read it
before changing anything non-trivial.

## Local setup

Python 3.12 (the version `render.yaml` and CI use; macOS system Python is 3.9
and cannot install the dependency set).

```sh
cd backend
"$(brew --prefix)/opt/python@3.12/bin/python3.12" -m venv .venv   # first time only
source .venv/bin/activate
pip install -r requirements-dev.txt -c constraints.txt
cp env.example .env        # then fill in the required values
uvicorn main:app --reload  # http://localhost:8000
```

`constraints.txt` is a full `pip freeze`; see the root README's
"Dependency pins" for how to regenerate it. A Postgres is needed for the app and
the tests; see the root README's "Database" section.

## Environment variables

Names only. `env.example` explains each one; never commit values.

Required (the app refuses to boot without them, `config.py`):

- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (admin sign-in)
- `SESSION_SECRET`
- `ADMIN_EMAIL`
- `FRONTEND_URL`
- `DATABASE_URL` (pooled), `DATABASE_URL_DIRECT` (for Alembic)

Optional (each one only switches a feature off when absent):

- `ADMIN_GOOGLE_SUB` (pins the admin to one Google account id)
- `TMDB_API_TOKEN`, `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET`, `COMICVINE_API_KEY`,
  `METRON_TOKEN`, `BGG_TOKEN`, `GOOGLE_SHEETS_API_KEY` (metadata sources)
- `LLM_PROVIDER`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `LLM_PAID_FALLBACK`
- `JOB_TOKEN` (the nightly workflow's bearer token)
- `ENABLE_DOCS` (serves `/docs`; always on for a localhost frontend)
- `E2E_TEST_LOGIN` (local browser tests only; an auth bypass, refused unless
  `FRONTEND_URL` is localhost)

Test-only: `TEST_DATABASE_URL`, and `CI` (turns an unreachable test database
into a hard error).

## Architecture

```mermaid
flowchart LR
    main[main.py<br/>app, middleware, routers] --> routes[*_routes.py<br/>HTTP layer]
    routes --> domain[domain modules<br/>comics, closet, picker, formats, ...]
    routes --> db[(Postgres<br/>models.py, db.py)]
    routes --> sources[sources/, physical_sources/<br/>external metadata]
    routes --> llm[llm.py<br/>Gemini, Claude fallback]
    intake[intake/<br/>photo import] --> db
```

- `main.py` builds the one engine, the source registry and the app, adds the
  middleware (sessions, CORS, origin check, public cache, JSON errors) and
  mounts every router. It checks the schema is current before serving
  (`schema_check.py`).
- Each feature is a `create_*_router(session_factory, ...)` function in a
  `*_routes.py` (or `shelf/items_routes.py`, `auth.py`, ...) module. Routers take their
  dependencies as arguments, so tests build small apps around one router.
- Domain logic lives in plain modules the routes call (`comics/domain.py`, `closet/domain.py`,
  `shelf/picker.py`, `formats.py`, `taste.py`, ...). Most are pure functions.
- `models.py` holds every SQLAlchemy model; `migrations/` is Alembic. `Base` and the shared column
  helpers and enums live in `core/db_base.py` and `core/model_types.py`; `models.py` re-exports them.
- Subpackage READMEs: [core/](core/README.md), [intake/](intake/README.md),
  [sources/](sources/README.md), [physical_sources/](physical_sources/README.md),
  [migrations/](migrations/README.md), [scripts/](scripts/README.md).
- The single source of "today" on the server is `playthroughs.server_today()`
  (the UTC day); route code takes the clock from there so tests can freeze it.

## Watching streaming pool

`watching_pool.py` and `watching_pool_routes.py` (#1068, `streaming_pool`, migration 0049) keep
a weekly list of the films and shows on Prime Video (with its ad tier), HBO Max and Disney+.
`POST /api/watching/jobs/pool` is a job route (`core.auth.JOB_ROUTES`) that nightly.yml calls
on Mondays: five TMDB discover pages per service and type (`flatrate`, US), at most 200 detail
fetches a run (new titles first, then details older than 30 days), and the whole table swapped
in one transaction, so a failed run keeps last week's pool. No `TMDB_API_TOKEN` (production has
none yet): 200 `skipped`, nothing written. No model call. The pure steps (`merge_discover`,
`plan_details`, `build_rows`) are tested without a source; the discover mapping and the film
fixture caveat are in [sources/README.md](sources/README.md). Plan:
`docs/planning/2026-12-17-watching-pool-design.md`.

## Watching queue

`watching_queue.py` and `watching_queue_routes.py` (#1069, `watch_queue_slots`, migration 0050) build
the week's Watching queue: three 60-minute slots. Carry-overs come first (a film stopped part-way
takes `ceil(minutes left / 60)` slots; each show being watched takes one slot of its next episodes,
from the highest logged episode), then new picks from `streaming_pool`, best score first, skipping
any that do not fit. Score is the community score while the taste profile is empty, else the picker's
affinity and quality mean; long films (over 150 minutes), long episodes (over 75) and subtitled titles
are marked down, never left out. `POST /api/watching/jobs/queue` is a job route (`core.auth.JOB_ROUTES`)
that nightly.yml calls on Mondays right after the pool job. It reads Postgres only (no TMDB, no model
call) and swaps the table in one transaction, so a failed run (502) keeps last week's queue; an empty
pool is 200 `skipped: "pool empty"` and changes nothing; a second call while one runs is a 409. The
queue is admin only: its `services` are never public. Before it builds, the job fills every log
title's `snapshot` from stored data (the pool's, over the disc item's TMDB metadata, over what it
holds; no key removed, and an empty value or a runtime of 0 never overwrites) and commits that on its own (`watch_log.fill_snapshots`, #1283), even when
the build is then skipped or fails. `watch_log` does the same for one title when it is logged,
rated or linked. Intake enriches a disc only after it links, so the job, a log or a rating is
what brings a new disc's metadata over. A title in neither the pool nor on a disc stays empty. Title snapshots are never
public. A want-list film (`owned_format` none) is never linked to a title:
`PATCH /api/items/{id}` unlinks a film set to `none`, and links one that becomes owned unless the
title already holds a disc, or title and item differ in `is_public` and the title is public or holds
a rating or any watch (#1277). No new link puts a private title's rating or watches on a public
item: bulk create and `POST /api/watching/rate` skip that link (#1318). Nothing retries a skipped
link on its own, and publishing the item later does not. The owner can retry by setting the item to
the want list and back to owned once the visibilities match, or `POST /api/watching/rate` with a
rating links an unlinked owned disc, unless the disc is public and the private title holds a rating
or a watch (#1318; the Rate a few page hides titles already rated or watched). Clearing a rating never links. The
pure steps (`classify`,
`candidate_entries`, `pack`) are tested without a database. Plan:
`docs/planning/2026-12-17-watching-queue-build-design.md`.

### Queue page routes (#1070)

`watching_queue_admin_routes.py` serves the admin Queue page under `/api/watching/queue` (admin
session only; no job-token route, so `JOB_ROUTES` is unchanged): `GET` (entries in position order,
swapped and skipped hidden), `POST /recheck`, and `POST /{id}/watched`, `/stopped`, `/swap`, `/skip`.
Watched and stopped log through `watch_log` under the title's row lock, like `POST /api/watch/log`
(a show logs each planned episode in order, less any the title already has a watch row for); an entry that is not `open` is a 409, a refused log a
422. `/recheck` makes one `TmdbSource.watch_providers` lookup per open entry (at most three, no
transaction held) and rewrites `services` (a new pick's `reason` is rebuilt from them by `watching_queue.reason_for`: "On ..." or "Not on your services now"; carries keep theirs); a failed lookup leaves the entry unknown, and without a
TMDB token it answers 200 `skipped`. A swap takes the best scored pool title that fits the entry's
`slots_used` and is not queued or logged (`watching_queue.pick_swap`); none fits is a 409; it holds the queue-build lock for its whole run, so a swap during a build or another swap is a 409 too. `services`
never appear in a response: an entry carries `available` (null until a re-check), and `title_id` / `title_public` (the log title's id and visibility, null until it exists; admin route only). Tests:
`tests/test_watching_queue_admin.py`, `tests/test_tmdb_watch_providers.py`. Plan:
`docs/planning/2026-12-17-watching-queue-page-design.md`.

### Public queue (#1071)

`public/queue.py` serves `GET /api/public/queue` (route in `public/feeds.py`, no auth, no server-side
cache, the public-read Cache-Control applies): `{entries: [{title, year, poster_url, media_type,
state}]}` in position order. `media_type` is `film` or `show`; `state` is `up_next` (slot `open`),
`watched` or `paused` (`stopped`); `swapped` and `skipped` are never shown. A slot with a `title_id`
shows only when that log title is public and unlinked or linked to a public item (the diary's rule,
mirrored and pinned against it by a test); a pool pick has none and shows. The response model is the
privacy gate: never `services`, `reason`, `score`, minutes, episodes, slot counts, `tmdb_id` or any
id. `queue` is in `item_slugs.RESERVED` and the analytics path allowlist. Tests:
`tests/test_public_queue.py`. Plan: `docs/planning/2026-12-17-watching-queue-public-design.md`.

## Closet week snapshot

`closet/snapshot.py` (#982) loads everything the week planner reads for `first..last` in
eight statements (`load_snapshot`), and `ClosetSnapshot`'s derivations answer the per-day
questions in memory. `make_week` loads one and passes it down to `make_plan`, `follow_on` and
the helpers, so a 7-day run costs about 22 statements instead of 122.

- Each derivation raises `ValueError` outside the range it loaded; widen `last` rather than
  catching it.
- The snapshot is the run's view: a wear or feedback made by another request mid-run is not
  seen by later days. The plan rows are the exception: every write goes through `store()` or a
  locked re-read and updates the snapshot, and a row that became worn or changed is skipped.
- It is rules-only: `make_plan` with a snapshot and `use_model=True` raises.
- The parity tests, the statement budget and the race tests are in
  `tests/test_closet_snapshot.py`.

## Closet trips

`closet/trips_routes.py` (#846) saves a packing trip (`closet_trips`, migration 0046) and plans it
with the pure `closet.trip.plan_trip`: `GET/POST /api/closet/trips`, `GET/PATCH/DELETE /{id}`,
`POST /{id}/plan`, `PUT /{id}/swaps` (a piece from that day's own pool), `GET /{id}/pool?day=&slot=` (that pool) and `PUT /{id}/checked`.
The plan, swaps and ticks are stored as garment ids and read back with current names. Trips never
write plans, wears or garment status (a trip is not the week planner, and nothing becomes `packed`).

## Commands

Run from `backend/` with the venv active.

| Task | Command |
|---|---|
| Tests (one `pytest` per checkout at a time) | `pytest` |
| Parallel, as CI runs it | `pytest -q -n 4 --ignore=tests/test_migrations.py` |
| Migration tests (alone, they rebuild the schema) | `pytest tests/test_migrations.py` |
| Format check / apply | `ruff format --check .` / `ruff format .` |
| Lint / autofix | `ruff check .` / `ruff check --fix .` |
| Type check | `pyright` |
| New migration | `alembic revision -m "describe the change"` |
| Review migration SQL | `alembic upgrade head --sql` |
| Apply / confirm | `alembic upgrade head` / `alembic current` |

Migrations run by hand against `DATABASE_URL_DIRECT`; see the root README's
"Running a migration" and [migrations/README.md](migrations/README.md).

## Tooling config

Everything lives in [pyproject.toml](pyproject.toml): Ruff (`E F I B UP ASYNC
DTZ SIM C4 RUF`), pytest and pyright. There is no `[project]` table; the
backend is deployed from `requirements.txt`, not built as a package.

### Ruff notes

- `RUF001`-`RUF003` are off: the text-normalising code and its fixtures contain
  en dashes, curly quotes and fullwidth letters on purpose.
- `UP042` is off: `class X(str, Enum)` to `StrEnum` changes `str()` and
  `format()` of the members, which would change serialised output.
- `DTZ005` and `DTZ011` are off under `scripts/` and `tests/` only. Production
  code that needs the host's day says so with a `noqa` and a reason.
- `B008` treats FastAPI's `Depends`, `Query`, `File` and friends as immutable
  defaults, which is how they are meant to be used.

### Type checking

`pyright` runs in CI (`backend-tests`, after Lint) and needs the venv active so
it can resolve the installed packages.

- Mode: `basic` over all of `backend/`, with every rule on; `strict` on the pure domain modules
  `formats.py`, `comics/domain.py`, `closet/domain.py` and `shelf/picker.py`. New code in those four stays strict-clean
  (no unknown types from untyped lambdas, bare `dict`/`list` or missing type arguments).
- Next step: add further pure modules to `strict` in `pyproject.toml` one file at a time.
- A handful of remaining findings carry a `# pyright: ignore[rule]` on the line.

## Tests worth knowing

`tests/test_rest_response_models.py` builds the OpenAPI document from the real
`main.app` and fails when a mounted route has no response model and is not in
its allowlist, so a new unmodelled route cannot slip through.
