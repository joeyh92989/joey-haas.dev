---
type: design
status: done
issue: 1213
epic: 961
kind: refactor
mode: auto
pr: 1218
---

# Backend arch: DI for the watch log routes (#1213, PR 2: watch_routes)

Second PR of [#1213](https://github.com/joeyh92989/joey-haas.dev/issues/1213), epic #961. Follows [PR 1, the closet routers](2026-12-17-di-closet-routers-design.md), the #1120 series, the [packaging spike](2026-12-14-backend-packaging-spike-findings.md) (stories 9, 11, 22) and ADR 0012. No schema change, no route change, no migration. `auth.py` follows in a later PR; this one says `Refs #1213`. Second opinion: skipped (quota weekly, resets 2026-12-21).

## Problem

`watch_routes.py` still builds its router in `create_watch_router(factory, registry)`, a closure outside ADR 0012.

## Scope

In: `backend/watch_routes.py`; callers `main.py`, `tests/test_watch_routes.py`. The `backend/CLAUDE.md` pointer stays accurate; `make_get_session` is left for the `auth.py` PR (its last closure caller).

Out: `auth.py`, the public watch/diary routes (a different module, read not changed), the frontend.

## Solution

All five routes are admin-only (`/api/watch`, `require_admin` on the router). The closure holds two things: the session factory and `registry` (the film source).

- Session: handlers take `Depends(get_session)` from `core.deps`. `search` opens its own session only when TMDB returned ids, so it takes `Depends(get_session_factory)` and keeps that lazy shape (no session when not configured).
- Registry: per-install injected state, so `WatchDeps(registry)` (default an empty dict per instance, as the closure's `{}`) with `install(app, deps)` and `get_deps` through `core.deps.state_of`. No counters, locks or caches live in the closure, so no state changes scope.
- Module-level `router` with the same prefix, tags and `require_admin` dependency; routes keep their order (search, log GET, log POST, log DELETE, titles PATCH). `main.py` keeps the `include_router` position, now `install(app, WatchDeps(registry))` there.
- Handler docstrings stay verbatim; every route dependency stays.

## Decisions and tradeoffs

- My call: `Deps` only for the registry (state that differs per install); session-only for the rest, as in PR 1.
- My call: no bridge (one `main.py` call and two test call sites).
- My call: no characterisation tests; the move changes no logic and `test_watch_routes.py` plus the fingerprint pin it.
- Monkeypatch retargets: the tests patch `playthroughs.server_today`, a module attribute that does not move. None expected.

## Behaviour that must not change

`/openapi.json` bytes (renames recorded in the PR), the 212-route fingerprint, the DDL dump, `compare_metadata` `[]`; baselines from `origin/main`, re-run on the final head.

## Tasks

1. Baseline proofs from `origin/main`.
2. Convert `watch_routes.py`, `main.py`, the tests.
3. Proofs on the final head; backend suite, `test_migrations.py`, ruff, pyright; Opus final review.

Acceptance: no `create_*_router` in `watch_routes.py`; backend suite, `test_migrations.py`, ruff, pyright green; proofs identical.

## Smoke check

After deploy, `GET /api/watch/log` and `GET /api/watch/search?query=x` unauthenticated are still 401.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (stories 9, 11, 22)
- docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md; `backend/core/README.md`

## Result

One conversion commit (da79ccd2). No `create_*_router` left in `watch_routes.py`. No OpenAPI renames, no monkeypatch retargets, no state scope change. Proofs on the final head (origin/main unchanged): /openapi.json, 212-route fingerprint and DDL identical; compare_metadata `[]`. Backend suite 5817 passed 13 skipped, ruff and pyright clean. Opus whole-branch review: no Critical or Important findings. Minor: `core.deps.make_get_session` has no production caller now; left for the `auth.py` PR.
