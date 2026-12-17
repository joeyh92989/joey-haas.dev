---
type: design
status: done
issue: 1120
epic: 988
kind: refactor
mode: auto
pr: 1205
---

# Backend arch: DI for the physical router (#1120, PR d of six)

Story 22 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988. Follows [recommendations](2026-12-17-di-recommendations-design.md) (#1203), [weather](2026-12-17-di-weather-design.md) (#1202) and ADR 0012. No schema change, no route change, no migration. Second opinion: skipped (quota weekly, resets 2026-12-21).

Issue #1120 status: (a) weather #1202, (b) picker needed no work, (c) recommendations #1203; this is (d). (e) intake and (f) comics remain.

## Problem

`physical_routes.py` is a closure, `create_physical_router(factory, registry, http_client_factory, sheets_key, lock)`. Eleven handlers and nine helpers (`igdb`, `exclusive`, `guarded`, `finish`, `record_store`, `release_listed`, `refresh_store`, `refresh_editions`, `resolve_run`, `shopify_store`) are nested in it. `main.py` bridges the shared lock as `lock=app.state.catalogue_lock`.

## Scope

In: `backend/physical_routes.py`; callers `main.py`, `tests/physical_support.py`, `test_catalogue_lock_shared.py`, `test_job_token.py` (the physical half of its 2 sites), `test_physical_routes.py`, `test_physical_ingest.py`; `backend/CLAUDE.md` / `core/README.md` pointers only if needed.

Out: `recommendations_routes.py` (already converted), the other routers, the frontend.

## Solution

- `PhysicalDeps(registry: dict, http_client_factory: Callable, sheets_key: str | None)`. Module-level `router = APIRouter(prefix="/api/physical", tags=["physical"], dependencies=[Depends(require_admin)])`; `get_deps` via `state_of(request, "physical", "physical_routes.install(app, ...)")`; `install(app, deps)` sets `app.state.physical` and includes the router.
- Closure helpers become module functions taking the session factory (`get_session_factory`) and `deps` explicitly. Handlers take `Depends(get_session)` from `core.deps` where they did, and `deps: PhysicalDeps = Depends(get_deps)`.
- Routes are declared in their original order (OpenAPI path order).
- Every route dependency stays, including the unused `_session` on `ingest` (the #1182 lesson: a database failure answers 500 ahead of a 422).

### The shared catalogue lock

One object, `app.state.catalogue_lock`, set once in `main.py`. `exclusive` in physical now reads it per request with `state_of(request, "catalogue_lock", "the catalogue lock setup in main.py")`, then `require_lock(lock, detail="A refresh is already running")` and `async with lock`, exactly as recommendations does. `create_physical_router` loses its `lock` parameter; the `lock or asyncio.Lock()` fallback goes with it (the fixtures that relied on it set `app.state.catalogue_lock`).

`test_catalogue_lock_shared.py` keeps both existing tests and gains the reverse: a physical `resolve` blocked in IGDB holds the lock, so `POST /api/recommendations/generate` is 409 `A refresh is already running`, and the lock is free afterwards.

## Decisions and tradeoffs

- My call: `Deps` + `install` (extras: registry, HTTP client factory, sheets key), as weather and recommendations (ADR 0012).
- My call: the lock stays out of `PhysicalDeps`; both routers read the same `app.state` attribute, so neither imports the other. Tradeoff: an `app.state` name not wrapped by a Deps dataclass; in exchange one owner.
- Monkeypatch retargets (names that move; module attributes that stay put need none): listed in the PR body.
- Helper names that tests or other modules import (`ingest_rows`, `run_out`, `_warning_entry`, ...) stay module-level.

## Behaviour that must not change

`/openapi.json` bytes (any operationId or schema key rename is recorded in the PR), the 212-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]` (baselines from `origin/main` before the change). The 409 text stays in `physical_routes.py` with `require_lock(` (`test_core_deps`).

## Tasks

1. Baseline proofs from `origin/main` into scratch.
2. Add the reverse lock test first, against the current closure shape.
3. Convert `physical_routes.py`; move `main.py` and every test call site. Acceptance: no `create_*_router` left in the module.
4. Re-run proofs on the final head; targeted tests, ruff, pyright, `test_migrations.py`; Opus final review.

Ship notes: no migration. Risk: medium (concurrency lock); Gemini review owed.

## Smoke check

After deploy, the unauthenticated 401 on `POST /api/physical/refresh` is unchanged; a store refresh from admin runs and Radar generate during it returns 409.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (stories 9, 11, 22)
- docs/planning/2026-12-17-di-weather-design.md, docs/planning/2026-12-17-di-recommendations-design.md
- docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md; `backend/core/README.md`
