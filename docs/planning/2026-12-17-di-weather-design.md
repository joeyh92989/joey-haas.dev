---
type: design
status: done
issue: 1120
epic: 988
kind: refactor
mode: auto
pr: 1200
---

# Backend arch: DI for the weather router (#1120, PR a of six)

Story 22 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988. Follows [the review router conversion](2026-12-16-review-router-di-design.md), [the session-only conversion](2026-12-16-session-only-di-design.md) and ADR 0012. No schema change, no route change, no migration. Second opinion: skipped (quota weekly, resets 2026-12-21).

## Problem

`weather_routes.py` is the first of six routers left on the closure shape (`create_weather_router(factory, http_client, lock)`). ADR 0012 puts the session factory on `app.state` and extras on a `Deps` dataclass with `install(app, deps)`.

## Scope

In: `backend/weather_routes.py` (the only module converted), its callers: `main.py`, `tests/test_weather_routes.py`, `tests/test_job_token.py` (2 sites); a pointer line in `backend/CLAUDE.md` / `core/README.md` only if the shape needs one.

Out: the other five routers (#1120 b to f), the frontend, `weather.py`.

## Solution

The router has extras (the NWS client factory, the run lock), so it takes the `Deps` + `install` shape, as `closet/review_routes.py` does.

- `WeatherDeps(http_client: Callable[[], httpx2.AsyncClient] = httpx2.AsyncClient, lock: asyncio.Lock = field(default_factory=asyncio.Lock))`.
- Module-level `router = APIRouter(prefix="/api/weather", tags=["weather"], dependencies=[Depends(require_admin)])`; `get_deps` reads `app.state.weather` through `state_of(request, "weather", "weather_routes.install(app, ...)")`; `install(app, deps)` sets it and includes the router.
- `run(session, deps)` and `_put` become module functions; `refresh_weather` takes `Depends(get_session)` (from `core.deps`) and `deps: WeatherDeps = Depends(get_deps)`. The route keeps `response_model=WeatherRunOut`, its docstring (an OpenAPI description) and the 409 text `A refresh is already running` with `require_lock`.
- `main.py`: `install_weather(app, WeatherDeps(http_client=physical_http_client, lock=asyncio.Lock()))`, in the same position (OpenAPI path order).
- Tests: build an app, set `app.state.session_factory`, call `install`. `monkeypatch.setattr(weather_routes, "datetime", ...)` still targets a module attribute (no retarget). `test_core_deps` reads the source for the 409 text and `require_lock(`: stays true.

## Decisions and tradeoffs

- My call: `Deps` + `install`, not session-only: the client factory and lock are extras (ADR 0012).
- My call: every route dependency stays (`require_admin` on the router, `get_session` on the handler), per the #1182 lesson.
- Tradeoff: tests set `app.state.session_factory` and call `install`; in exchange there is no closure.

## Behaviour that must not change

`/openapi.json` bytes (no key renames expected: the handler name `refresh_weather`, the model `WeatherRunOut` and the path are unchanged), the 212-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]`. The authenticated status and body of `POST /api/weather/refresh` (ok, empty, 502, 409) are pinned by `test_weather_routes.py`, whose assertions do not change, with NWS stubbed by `httpx2.MockTransport`.

## Tasks

1. Baseline proofs from `origin/main` into scratch (done before the change).
2. Convert `weather_routes.py`; move `main.py` and the 3 test call sites.
3. Re-run the proofs on the final head and diff; targeted tests, ruff, pyright, `test_migrations.py`.

Acceptance: no `create_*_router` in `weather_routes.py`; backend suite, `test_migrations.py`, ruff and pyright green; proofs identical.

Ship notes: no migration.

## Smoke check

After deploy, the nightly `POST /api/weather/refresh` returns 200 and `closet_settings["weather.last_run"]` updates; the smoke script's unauthenticated 401 on it is unchanged.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (story 22)
- docs/planning/2026-12-16-review-router-di-design.md, docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md
- `backend/core/README.md` (`deps.py`)
