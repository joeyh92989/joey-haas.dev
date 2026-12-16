---
type: design
status: active
issue: 1109
epic: 961
kind: refactor
mode: auto
---

# Backend arch: DI for the session-only routers (#1109)

Story 11 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md) (Recommendation 5), epic #961. Follows [the review router conversion](2026-12-16-review-router-di-design.md) and ADR 0012. No schema change, no route change, no migration.

## Problem

Four routers need nothing from their closure but the session factory: `journal_routes.py`, `shelf_lists.py`, `submissions_admin.py`, `closet_insights_routes.py`. ADR 0012 says session-only routers use `core.deps.get_session` with no `Deps` class. Each still defines `create_*_router(factory)` and builds `get_session = make_get_session(factory)`.

## Scope

In: the four routers become a module-level `router` plus an `install(app)`-free shape (see below), their test call sites and `main.py` wiring lines move; docs.

Out: every other router. The files owned by lane #1116 (`items.py`, `physical_routes.py`, `intake/routes.py`) are untouched; none of the four is among them.

## Solution

- Each module defines `router = APIRouter(prefix=..., tags=..., dependencies=[Depends(require_admin)])` at module level, keeps its handlers as module-level functions on that router with `Depends(get_session)` imported from `core.deps`, and its closure helpers (`_item`, `_row`, `_counts`, ...) become module functions taking the session.
- No `Deps`, no `install`, no `app.state.<name>`: `main.py` does `app.include_router(journal_routes.router)`. Tests build an app, set `app.state.session_factory = factory`, and `include_router(router)`.
- Route order inside each router is preserved (`/count` before `/{submission_id}/decide`, and so on), so matching and OpenAPI order are the same.
- Handler docstrings stay verbatim (they are OpenAPI descriptions); the removed factory docstrings were never on a route. A new module-level docstring or comment must not land on a handler.

## Decisions and tradeoffs

- My call: no `install` for session-only routers. ADR 0012 reserves `install` for routers with a `Deps`; a bare `include_router(router)` is the smallest thing and the acceptance is only "no `create_*_router`".
- My call: `Depends(require_admin)` stays at the router, exactly as before; the Opus review checks it on all four.
- Tradeoff: tests that include these routers must set `app.state.session_factory` (a line per app), as ADR 0012 says.
- Second opinion: not run (weekly budget 8%; the routers keep the same `require_admin` dependency and change no auth logic).

## Behaviour that must not change

`/openapi.json` bytes, the 211-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]`. Proved with the harness in scratch, before and after.

## Tasks

1. Baseline proofs from `origin/main` (openapi, fingerprint, ddl, autogen) into scratch.
2. Convert the four routers, their four test files and `main.py` wiring lines (journal, shelf lists, closet insights, submissions admin).
3. Re-run the proofs and diff against the baseline; targeted tests, ruff, pyright.
4. Docs: `backend/CLAUDE.md` and `backend/core/README.md` pointers (append only), `docs/learnings.md` if something is learned.

Acceptance: none of the four defines `create_*_router`; targeted tests, `test_migrations.py`, ruff and pyright green; proofs identical.

Ship notes: no migration.

## Smoke check

After deploy, `GET /api/submissions/count`, `GET /api/lists` and `GET /api/closet/insights` behind sign-in load; the smoke script's unauthenticated 401s are unchanged.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (Recommendation 5, story 11)
- docs/planning/2026-12-16-review-router-di-design.md, docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md
- `backend/core/README.md` (`deps.py`)
