# core

Shared backend plumbing that domains import. Seven modules (#1101, #1102, #1103, #1104, epic #961):

| Module | Holds |
|---|---|
| `auth.py` | `require_admin` (the admin session, or the nightly job token on `JOB_ROUTES` only), `JOB_ROUTES`, and the two private helpers that match a job route. Its logger is `core.auth`, so the `job token accepted` line carries that name. `auth.py` at the backend root (the Google sign-in router, `session_admin`) stays where it is; `core/auth.py` imports `session_admin` from it. |
| `item_helpers.py` | The item write rules and source-record helpers `shelf/items_routes.py`, `comics/routes.py`, `recommendations_routes.py`, `intake/commit/` and `scripts/clear_store_release_dates.py` share: `_http_error_for`, `_copy_fields`, `_write_fields`, `_check_disc_format`, `_is_comic`, `_apply_detail`, `_retag_game`, `_backfill_platform`, `_release_date`, and the `RELEASE_DATE_KEYS` constant. |
| `db_base.py` | `Base`, the declarative base every model hangs off. `models.py` re-exports it (`from core.db_base import Base as Base`), so `from models import Base` (`migrations/env.py`, `tests/conftest.py`) is unchanged. |
| `model_types.py` | The column helpers `_enum_column`, `_now_column`, `_updated_column` and the enums more than one module uses: `PhysicalFormat`, `FormatSource`, `ComicShelfFormat`. `models.py` re-exports each name (the `X as X` form, so `ruff check --fix` keeps it). The Postgres enum types are created from these classes, so member order and values never change here without a migration. |
| `deps.py` | Request plumbing the routers share. `get_session_factory(request)` and `get_session(request)` read `request.app.state.session_factory` (set in `main.py`). `make_get_session(factory)` is for routers still built as closures over their factory: `get_session = make_get_session(factory)` returns a parameterless async generator, so OpenAPI is unchanged. `require_lock(lock, detail=...)` raises `HTTPException(409, detail)` while the lock is held; each caller keeps its own text ("A refresh is already running", "Planning is already running", "Tagging is already running", "Opinions are already running", "The intake nightly is already running"). `put_setting(session, model, key, value)` upserts one `ClosetSetting` or `IntakeSetting` row and stamps `updated_at`; it does not commit. |
| `clocks.py` | `OWNER_TZ` (America/Denver; `public.py` re-exports it) and `owner_today()`, the owner's calendar day (`datetime.now(OWNER_TZ).date()`). Each module that reads it imports the name (`closet/wardrobe/{garment_out,listing,laundry}.py`, `closet/insights_routes.py`, ...), so a test that freezes the day patches that module's global. `tests/test_clock_helpers_and_models.py` allowlists the one direct clock call here. |
| `safe_http.py` | The one SSRF guard for server-side fetches of owner- and store-supplied URLs (#1104), moved from `intake/seed_image.py` and `closet/resolver.py`, which each keep only their policy. `is_public_address` (the one address rule: global only; loopback, private, link-local, multicast, reserved, unspecified, NAT64 and IPv4-mapped-private refused), `parse_https_url` and `plain_https` (backslash, space and control characters, non-ASCII host, userinfo including the empty `https://@host`, any port but 443), `resolve_addresses`, `check_https_url(url, resolver, precheck=)` (every address public; IP literals checked directly), `refuse_compressed` and `read_capped(response, max_bytes)` (no `Content-Encoding`, declared and streamed byte cap), and `fetch(url, client, on_response=, ...)`, the by-hand redirect loop (each hop re-validated, throttle per hop, a redirect limit, empty or malformed `Location` refused, optional `before_request` and `redirect_policy` hooks, `httpx2` errors wrapped). Failures are `SafeHttpError(kind)`; each caller maps `kind` to its own owner sentence or `LinkError` code, so no message changed. The module never logs and never carries a URL; callers log host and exception class. The DNS-rebinding residual risk (resolved once to check, again to connect) is accepted and noted in its docstring. Never loosen a rule here for one caller: add a refusal through `precheck` or `redirect_policy` instead. Tests: `tests/test_safe_http.py`. |

## Dependency rule

One way only: domains import `core`; `core` never imports a domain route module
(`shelf/items_routes`, `comics/routes`, and so on). It may import shared lower-level modules (`comics`, `formats`,
`tags`, `models`, `sources`, `auth`); the pure ones are `comics` and `tags`. This is what lets a domain move without a cycle
between two domains.

`deps.py` and `clocks.py` are new (#1103): the local copies of these helpers in the routers were replaced by them, with no change to a route, status code or detail text. The one behaviour delta: three settings writes that left `updated_at` alone (`laundry.undo`, `import.not_owned`, the import summary) now stamp it; nothing reads it.

`safe_http.py` was moved from `intake/seed_image.py` (address rule, URL parser, the redirect loop, the capped read) and `closet/resolver.py` (host resolution, URL checks, the redirect loop, the capped read); both had their own copy of the loop and the read. It imports no domain: the throttle is a local `Protocol` that `physical_sources.base.HostThrottle` satisfies. `fetch` refuses (ValueError) a client that follows redirects itself. The move changed no message, code or protection; two edge cases now end differently, both from review: a host whose display form cannot be built no longer escapes as a raw error, and a non-ASCII digit in `Content-Length` no longer makes the length check raise (the streamed cap still applies).

`auth.py` and `item_helpers.py` were moved from the former `items.py`, and `db_base.py` and `model_types.py` from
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
- `public_cache` buffers a 200 only (to hash the body); a non-200 is streamed message by message. Any message other than `http.response.start` and `http.response.body` (pathsend, trailers) flushes what is held and stops buffering only while a 200 is held; messages that arrive before the start are forwarded untouched.
- `public_cache` acts on `GET /api/public/*` only. A 200 there never carries `Set-Cookie`, whether it is rewritten, flushed unrewritten, or sent with trailers (#1175); the 304 `public_cache` builds likewise. `SessionMiddleware` sits inside it, and a `Cache-Control: public` response carrying a session cookie could be stored by a shared cache and replayed to others. Non-200 responses are forwarded untouched. A rewritten 200 also loses `content-length` and `content-encoding` (length is recomputed).
- Header names are compared lowercased, and duplicate headers (two `X-Odd`) are kept in order; `public_cache` drops only `Set-Cookie`, `content-length` and `content-encoding`, as above.
- The loggers are now `core.middleware.errors` and `core.middleware.origin_check` (they were `errors` and `origin_check`).

## deps.py state_of (#1107)

`state_of(request, name, installer)` is the one helper that reads `request.app.state`. It returns the named attribute, and when it is missing it raises a `RuntimeError` that names the `installer` call to make. `get_session_factory` uses it for `session_factory`, and `closet.review_routes.install(app, deps)` sets the `closet_review` attribute that its `get_deps` reads the same way.

Session-only routers (`shelf/journal_routes`, `shelf/lists`, `submissions_admin`, `closet.insights_routes`) use `get_session` directly on a module-level `router`; they have no `Deps` and no `install`, and `main.py` includes the router as is.

`submissions.install(app, SubmissionsDeps(secret))` and `analytics_routes.install(app, AnalyticsDeps(secret))` (#1110) follow the same pattern, with `get_deps` reading `app.state.submissions` and `app.state.analytics`. Their handlers open sessions with `get_session` or `get_session_factory(request)`. The analytics `install` includes only the admin router; `site_stats_router` and `track_router` are included by `main.py` where they were.

`closet.today.routes.install(app, TodayDeps(...))` (#1111, #1113) follows the same pattern: `closet/today/deps.py` holds `get_session` and `get_deps` (which reads `app.state.closet_today` through `state_of`), and every Today route module's router uses them.
