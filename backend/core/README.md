# core

Shared backend plumbing that domains import. Six modules (#1101, #1102, #1103, epic #961):

| Module | Holds |
|---|---|
| `auth.py` | `require_admin` (the admin session, or the nightly job token on `JOB_ROUTES` only), `JOB_ROUTES`, and the two private helpers that match a job route. Its logger is `core.auth`, so the `job token accepted` line carries that name. `auth.py` at the backend root (the Google sign-in router, `session_admin`) stays where it is; `core/auth.py` imports `session_admin` from it. |
| `item_helpers.py` | The item write rules and source-record helpers `items.py`, `comics_routes.py`, `recommendations_routes.py`, `intake/commit.py` and `scripts/clear_store_release_dates.py` share: `_http_error_for`, `_copy_fields`, `_write_fields`, `_check_disc_format`, `_is_comic`, `_apply_detail`, `_retag_game`, `_backfill_platform`, `_release_date`, and the `RELEASE_DATE_KEYS` constant. |
| `db_base.py` | `Base`, the declarative base every model hangs off. `models.py` re-exports it (`from core.db_base import Base as Base`), so `from models import Base` (`migrations/env.py`, `tests/conftest.py`) is unchanged. |
| `model_types.py` | The column helpers `_enum_column`, `_now_column`, `_updated_column` and the enums more than one module uses: `PhysicalFormat`, `FormatSource`, `ComicShelfFormat`. `models.py` re-exports each name (the `X as X` form, so `ruff check --fix` keeps it). The Postgres enum types are created from these classes, so member order and values never change here without a migration. |
| `deps.py` | Request plumbing the routers share. `get_session_factory(request)` and `get_session(request)` read `request.app.state.session_factory` (set in `main.py`). `make_get_session(factory)` is for routers still built as closures over their factory: `get_session = make_get_session(factory)` returns a parameterless async generator, so OpenAPI is unchanged. `require_lock(lock, detail=...)` raises `HTTPException(409, detail)` while the lock is held; each caller keeps its own text ("A refresh is already running", "Planning is already running", "Tagging is already running", "Opinions are already running", "The intake nightly is already running"). `put_setting(session, model, key, value)` upserts one `ClosetSetting` or `IntakeSetting` row and stamps `updated_at`; it does not commit. |
| `clocks.py` | `OWNER_TZ` (America/Denver; `public.py` re-exports it) and `owner_today()`, the owner's calendar day (`datetime.now(OWNER_TZ).date()`). `closet_routes.py` re-imports the name, so tests that freeze `closet_routes.owner_today` still land on the global the routes read. `tests/test_clock_helpers_and_models.py` allowlists the one direct clock call here. |

## Dependency rule

One way only: domains import `core`; `core` never imports a domain route module
(`items`, `comics_routes`, and so on). It may import shared lower-level modules (`comics`, `formats`,
`tags`, `models`, `sources`, `auth`); the pure ones are `comics` and `tags`. This is what lets a domain move without a cycle
between two domains.

`deps.py` and `clocks.py` are new (#1103): the local copies of these helpers in the routers were replaced by them, with no change to a route, status code or detail text. The one behaviour delta: three settings writes that left `updated_at` alone (`laundry.undo`, `import.not_owned`, the import summary) now stamp it; nothing reads it.

`auth.py` and `item_helpers.py` were moved from `items.py`, and `db_base.py` and `model_types.py` from
`models.py`, without any change to behaviour; the bodies are unchanged. `db_base.py` and `model_types.py` are leaf modules: they import SQLAlchemy and the standard library only, never
another backend module, so a model that moves out of `models.py` can import them without a cycle.

Add to `core/` only what several domains need and no domain owns.

## middleware/ (#1105)

Three pure ASGI middlewares, moved from the backend root (`errors.py`, `public_cache.py`, `origin_check.py`) with no shim at the old paths. They replace `@app.middleware("http")` (Starlette's `BaseHTTPMiddleware`): each is a class with `__init__(self, app)` and `async def __call__(self, scope, receive, send)`, so no hidden task or memory stream sits in front of a response.

| Module | Public names |
|---|---|
| `middleware/errors.py` | `add_json_errors(app)`, `JsonErrorsMiddleware`. `add_json_errors` also registers the two exception handlers (`StarletteHTTPException`, `RequestValidationError`) that give every error body the `{"detail": ...}` shape. Logger name is `core.middleware.errors`. |
| `middleware/public_cache.py` | `add_public_cache(app)`, `PublicCacheMiddleware`, `PREFIX`, `CACHE_CONTROL`. Cache-Control and a weak ETag on `GET /api/public/*`. |
| `middleware/origin_check.py` | `add_origin_check(app, origins)`, `OriginCheckMiddleware`, `origin_allowed`, `UNSAFE_METHODS`. The CSRF origin gate for POST, PUT, PATCH and DELETE. |

**Ordering.** Each `add_*` ends in `app.add_middleware(...)`, and the last middleware added is outermost. `main.py` calls them in this order, and the order does not change: Session, errors, public_cache, origin_check, then CORS, so CORS stays outermost and its headers land on a 500, a 304 and a 403.

**Rules for a pure ASGI middleware here:**

- A scope whose `type` is not `http` (websocket, lifespan) goes straight to the inner app, untouched, whatever its headers.
- Never send a second `http.response.start`. `errors` answers its JSON 500 only when no response has started; after that it logs and re-raises.
- `public_cache` buffers a 200 only (to hash the body); a non-200 is streamed message by message. Any message other than `http.response.start` and `http.response.body` (pathsend, trailers) flushes what is held and stops buffering.
- Header names are compared lowercased, and duplicate headers (two `Set-Cookie`) are kept in order.
- The loggers are now `core.middleware.errors` and `core.middleware.origin_check` (they were `errors` and `origin_check`).
