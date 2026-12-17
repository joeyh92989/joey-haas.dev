---
type: design
status: active
issue: 1120
epic: 988
kind: refactor
mode: auto
---

# Backend arch: DI for the intake router (#1120, PR e of six)

Story 22 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988. Follows [physical](2026-12-17-di-physical-design.md) (#1205), [recommendations](2026-12-17-di-recommendations-design.md) (#1203), [weather](2026-12-17-di-weather-design.md) (#1202) and ADR 0012. No schema change, no route change, no migration. Second opinion: skipped (quota weekly, resets 2026-12-21).

Issue #1120 status: (a) weather #1202, (b) picker needed no work, (c) recommendations #1203, (d) physical #1205; this is (e). (f) comics remains, so this PR says `Refs #1120`.

## Problem

`intake/routes.py` is a closure, `create_intake_router(session_factory, registry, *, config, provider_factory)`, about 1,000 lines. Twenty-odd handlers and three helpers (`_sitting_or_404`, `_lock_sitting_for_photo`, `_sitting_json`) are nested in it, with a per-router `nightly_lock` and a `make_get_session(session_factory)` bridge. `register_isbn_route(router, get_session)` in `intake/isbn_route.py` adds `GET /isbn/{isbn}` to the router at the end.

## Scope

In: `backend/intake/routes.py`, `backend/intake/isbn_route.py`; callers `main.py`, `tests/test_intake_nightly.py`, `test_intake_reader.py`, `test_intake_add.py`, `test_intake_kinds.py`, `test_job_token.py` (its intake half), and any other test that builds the router; `backend/CLAUDE.md` / `core/README.md` pointers only if needed.

Out: the other routers, comics (PR f), the frontend, `intake/commit`, `intake/reader.py` and the other intake modules.

## Solution

- `IntakeDeps(registry: dict, config: Config, provider_factory: Callable[[], LLMProvider] | None = None, nightly_lock: asyncio.Lock = field(default_factory=asyncio.Lock))`. Module-level `router = APIRouter(prefix="/api/intake", tags=["intake"], dependencies=[Depends(require_admin)])`; `get_deps` via `state_of(request, "intake", "intake.routes.install(app, ...)")`; `install(app, deps)` sets `app.state.intake` and includes the router.
- Helpers become module functions taking `session` (and `deps` where they read the registry). Handlers take `Depends(get_session)` from `core.deps` and `deps: IntakeDeps = Depends(get_deps)` where they used `registry`, `config` or `provider_factory`. `fetch_seed_images`, which opened sessions from the factory itself, takes `Depends(get_session_factory)`.
- `register_isbn_route(router, get_session)` stays a function taking the router and the shared `core.deps.get_session`, as the issue says; `routes.py` calls it on the module-level router at import, after the last handler, so `GET /isbn/{isbn}` keeps its place in OpenAPI path order.
- Routes are declared in their original order.
- Every route dependency stays: `require_admin` on the router and `get_session` where it was (the #1182 lesson). Intake is the upload and ingest path: auth on every route is unchanged, and the fingerprint's 401s prove it.

### The nightly lock

It was one `asyncio.Lock` per router instance. It moves into `IntakeDeps` (a per-instance default), so the semantics are the same and a module-level lock never crosses event loops between test apps. The 409 text `The intake nightly is already running` stays in `intake/routes.py` with `require_lock(` (`test_core_deps`).

## Decisions and tradeoffs

- My call: `Deps` + `install` (extras: registry, config, provider factory, nightly lock), as weather, recommendations and physical (ADR 0012).
- My call: the nightly lock lives in the Deps, not on `app.state` by itself: nothing else shares it, unlike the catalogue lock.
- Monkeypatch retargets: `conftest.py` and `test_no_transaction_across_slow_calls_942.py` patch module attributes of `intake.routes` (`convert_upload`, `make_reading_copy`) which stay module-level names; no retarget expected. Any that does move is listed in the PR body.

## Behaviour that must not change

`/openapi.json` bytes (any operationId or schema key rename is recorded in the PR), the 212-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]` (baselines from `origin/main` before the change).

## Tasks

1. Baseline proofs from `origin/main` into scratch (done).
2. Convert `routes.py` and `isbn_route.py`; move `main.py` and every test call site. Acceptance: no `create_*_router` left in the module.
3. Re-run proofs on the final head; targeted tests, full backend suite, ruff, pyright, `test_migrations.py`; Opus final review.

Ship notes: no migration. Risk: medium (ingest path); Gemini review owed.

## Smoke check

After deploy, the unauthenticated 401 on `POST /api/intake/sittings` and `GET /api/intake/kinds` is unchanged; an admin intake page loads its sittings.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (stories 9, 11, 22)
- docs/planning/2026-12-17-di-weather-design.md, -recommendations-design.md, -physical-design.md
- docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md; `backend/core/README.md`
