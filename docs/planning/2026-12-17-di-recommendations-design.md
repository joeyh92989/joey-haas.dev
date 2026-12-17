---
type: design
status: in-progress
issue: 1120
epic: 988
kind: refactor
mode: auto
pr: none
---

# Backend arch: DI for the recommendations router (#1120, PR c of six)

Story 22 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988. Follows [the weather conversion](2026-12-17-di-weather-design.md) (#1202) and ADR 0012. No schema change, no route change, no migration. Second opinion: skipped (quota weekly, resets 2026-12-21).

Issue #1120 status: (a) weather shipped in #1202; (b) `picker_routes.py` was already a session-only router in `shelf/picker_routes.py`, so it needs no work; this is (c). (d) physical, (e) intake, (f) comics remain.

## Problem

`recommendations_routes.py` is still a closure (`create_recommendations_router(factory, registry, lock, provider_factory)`), with helpers (`upcoming`, `_replace_pending`, `generate_radar`, `rank`, `generate_discover`, `_last_generated`, ...) nested inside it. Its `lock` is the catalogue write lock it shares with `create_physical_router`.

## Scope

In: `backend/recommendations_routes.py`; callers `main.py`, `tests/test_recommendations_routes.py`, `test_discover_routes.py`, `test_public_outputs.py`, `test_public_next_cache.py`, `test_recs_response_models.py`, `test_job_token.py` (the recommendations half of its 2 sites); `backend/CLAUDE.md` / `core/README.md` pointer only if needed.

Out: `physical_routes.py` (PR d): not edited at all. The other routers, the frontend.

## Solution

- `RecommendationsDeps(registry: dict, provider_factory: Callable[[], LLMProvider] | None = None)`. Module-level `router = APIRouter(prefix="/api/recommendations", tags=["recommendations"], dependencies=[Depends(require_admin)])`; `get_deps` via `state_of(request, "recommendations", "recommendations_routes.install(app, ...)")`; `install(app, deps)` sets `app.state.recommendations` and includes the router.
- Closure helpers become module functions taking `session` / `deps` explicitly. Handlers take `Depends(get_session)` from `core.deps` and `deps: RecommendationsDeps = Depends(get_deps)`.
- Routes are declared in their original order (OpenAPI path order; `/{recommendation_id}/...` after the fixed paths).

### The shared catalogue lock

The lock is not in `RecommendationsDeps`. It lives on `app.state.catalogue_lock`, set once by `main.py` (`app.state.catalogue_lock = asyncio.Lock()`), where the old `catalogue_lock` module global was. The recommendations `exclusive` dependency reads it with `state_of(request, "catalogue_lock", "the catalogue lock setup in main.py")`, then `require_lock(lock, detail="A refresh is already running")` and `async with lock`, exactly as today.

`physical_routes.py` is untouched: it still takes `lock=` in `create_physical_router`, and `main.py` passes it `lock=app.state.catalogue_lock`: the same object. PR (d) then swaps that parameter for a read of the same `app.state` attribute. No behaviour change: one lock object serialises both routers as now. A new test proves it: with the lock held, `POST /api/recommendations/generate` is 409 `A refresh is already running`; a real Radar generate blocked in lane 3 holds the lock, so a physical `resolve` and a second generate both return 409, and the lock is free afterwards. One `app.state.catalogue_lock`, both routers in one app.

## Decisions and tradeoffs

- My call: `Deps` + `install` (extras: registry, provider factory), as weather and review (ADR 0012).
- My call: lock on `app.state` rather than in the Deps, so physical can read the same attribute in PR d without importing recommendations. Tradeoff: an `app.state` name not wrapped by a Deps dataclass; in exchange the lock has one owner.
- My call: no edit to `physical_routes.py`; `main.py` bridges with `lock=app.state.catalogue_lock`.
- Every route dependency stays (`require_admin` on the router, `exclusive` and `get_session` on `generate`, `get_session` on the rest), per the #1182 lesson.
- Monkeypatch retargets: `tests/test_recommendations_routes.py` patches `recommendations_routes.select` (module attribute: still valid, no retarget expected). Any other `monkeypatch` of a name that moves is listed in the PR body.
- `_failure_note`, `_item_release_date` and `_today` stay module-level (imported by `closet/*`, `scripts/clear_store_release_dates.py`, `test_llm.py`).

## Behaviour that must not change

`/openapi.json` bytes (handler names, models and paths unchanged; any operationId or schema key rename is recorded in the PR), the 212-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]` (baselines taken from `origin/main` before the change). The 409 text `A refresh is already running` stays in `recommendations_routes.py` with `require_lock(` (`test_core_deps`).

## Tasks

1. Baseline proofs from `origin/main` into scratch (done).
2. Characterise: add the shared-lock test (409 both ways, one object) against the current closure shape first; it moves with the conversion.
3. Convert `recommendations_routes.py`; move `main.py` and every test call site. Acceptance: no `create_*_router` left in the module.
4. Re-run proofs on the final head; targeted tests, ruff, pyright, `test_migrations.py`.

Ship notes: no migration. Risk: medium (concurrency lock); Gemini review owed.

## Smoke check

After deploy, the unauthenticated 401 on `POST /api/recommendations/generate` is unchanged; Radar generates from the site and a store refresh during it returns 409.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (stories 9, 11, 22)
- docs/planning/2026-12-17-di-weather-design.md, docs/planning/2026-12-16-di-submissions-analytics-design.md
- docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md; `backend/core/README.md`
