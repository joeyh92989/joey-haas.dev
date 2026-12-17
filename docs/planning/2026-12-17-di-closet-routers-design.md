---
type: design
status: done
issue: 1213
epic: 961
kind: refactor
mode: auto
pr: 1215
---

# Backend arch: DI for the closet routers (#1213, PR 1: fitcheck, trips, looks)

First PR of [#1213](https://github.com/joeyh92989/joey-haas.dev/issues/1213), epic #961. Follows the #1120 series ([weather](2026-12-17-di-weather-design.md), [recommendations](2026-12-17-di-recommendations-design.md), [physical](2026-12-17-di-physical-design.md), [intake](2026-12-17-di-intake-design.md), [comics](2026-12-17-di-comics-design.md)), [the session-only conversion](2026-12-16-session-only-di-design.md), the [packaging spike](2026-12-14-backend-packaging-spike-findings.md) (stories 9, 11, 22) and ADR 0012. No schema change, no route change, no migration. `watch_routes.py` and `auth.py` follow in later PRs; this one says `Refs #1213`. Second opinion: skipped (quota weekly, resets 2026-12-21).

## Problem

`closet/fitcheck_routes.py`, `closet/trips_routes.py` and `closet/looks_routes.py` still build their router in a `create_closet_*_router(factory, ...)` closure, outside ADR 0012.

## Scope

In: the three modules; callers `main.py`, `tests/test_closet_fitcheck.py`, `test_closet_looks.py`, `test_closet_trips.py`, `test_closet_response_models.py`; pointers in `backend/CLAUDE.md` / `core/README.md` only if needed.

Out: `auth.py`, `watch_routes.py`, `version_route.py`, the frontend, `closet/today/plan.py` and `closet/rank.py` (they import `liked_looks`, which stays a module function).

## Solution

Call sites are few (one to two per module), so no bridge: convert and move the callers in one commit per module.

- **trips, looks (session-only).** Module-level `router = APIRouter(prefix="/api/closet", tags=["closet"], dependencies=[Depends(require_admin)])`; handlers take `Depends(get_session)` from `core.deps`; closure helpers `locked` and `commit` become module functions taking the session. No `Deps`, no `install`; `main.py` does `app.include_router(trips_routes.router)`. Tests set `app.state.session_factory`.
- **fitcheck (extras).** `FitcheckDeps(provider_factory, today=owner_today, running=0)` plus `install(app, deps)`, `get_deps` through `core.deps.state_of`. The in-flight counter `running` (a `nonlocal` per router) lives on the deps instance, so each installed app keeps its own count, as each router did before. `tag` and `check` become module functions taking what they need.
- Route order inside each router is unchanged; `main.py` keeps the looks, trips, fitcheck order (OpenAPI path order).
- Every route dependency stays, even an unused one (#1182 lesson): `require_admin` on the router, `get_session` on each handler that had it.
- Handler docstrings stay verbatim (OpenAPI descriptions); the removed factory docstring (`provider_factory`/`today`) moves to `FitcheckDeps`.

## Decisions and tradeoffs

- My call: trips and looks are session-only, as ADR 0012 says; fitcheck needs `Deps` because the model factory, the clock and the counter are per-install state.
- My call: no bridge (the #1211 sequence is for many call sites; here there are 7).
- My call: characterisation tests are not added; the move changes no logic, and the existing fitcheck, trips, looks and response-model tests plus the fingerprint pin it. If logic must change, a characterisation test comes first.
- Monkeypatch retargets: the tests patch module attributes (`resolve`, `fetch_image`, `make_thumbnail`, `_DECODE`, `read_gaps`, constants), which stay module-level. None expected; any that moves is listed in the PR body.

## Behaviour that must not change

`/openapi.json` bytes (any key rename recorded in the PR), the 212-route fingerprint, the DDL dump, `compare_metadata` `[]`, baselines from `origin/main`, re-run on the final head.

## Tasks

1. Baseline proofs from `origin/main` into scratch (done).
2. Convert looks and trips (session-only), their tests and `main.py` lines.
3. Convert fitcheck (`FitcheckDeps`, `install`), its tests and `main.py` lines.
4. Proofs on the final head; backend suite, `test_migrations.py`, ruff, pyright; Opus final review.

Acceptance: no `create_*_router` in the three modules; backend suite, `test_migrations.py`, ruff, pyright green; proofs identical.

Ship notes: no migration. Admin-only routes, no Gemini review owed.

## Smoke check

After deploy, `POST /api/closet/fit-check`, `GET /api/closet/looks` and `GET /api/closet/trips` unauthenticated are still 401.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (stories 9, 11, 22)
- docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md; `backend/core/README.md`

## Result

Three modules converted, two commits (looks and trips session-only 64493726; fit-check Deps + install 6c3f3505). No `create_*_router` left in the three modules. No monkeypatch retargets, no OpenAPI key renames. Proofs on the final head (after merging origin/main e99ed929): /openapi.json bytes, 212-route fingerprint and DDL identical to origin/main; compare_metadata `[]`. Backend suite 5726 passed 13 skipped (before the frontend-only main merge), test_migrations 91 passed, ruff and pyright clean. Opus whole-branch review: no Critical or Important findings; Minor doc and comment staleness fixed.
