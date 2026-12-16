---
type: design
status: done
issue: 1111
epic: 961
kind: refactor
mode: auto
pr: 1184
---

# Backend arch: lift closet_today_routes.py behind a bridge (#1111)

Story 13 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md) (Recommendation 5, prototype E5a), epic #961. Follows ADR 0012 and [the review router conversion](2026-12-16-review-router-di-design.md). No schema change, no route change, no migration.

## Problem

`create_closet_today_router` is one closure, `closet_today_routes.py:953-4504`: about 3,550 lines of handlers and helpers over five closure variables (the session factory, the provider factories, the job lock, the clock) and two pieces of per-app state (`wore_locks`, `wore_users`). That blocks the package move and the split into route modules (stories 14 and 15), and the 25 test files that build it through `create_closet_today_router(...)` cannot all move at once.

## Scope

In: `backend/closet_today_routes.py` (lift to module level, add `TodayDeps`, `router`, `get_deps`, `install`, and the bridge); the `backend/main.py` wiring line is untouched (the bridge keeps the call). Docs (`backend/CLAUDE.md`, `backend/core/README.md`, ADR 0012 sources append only).

Out: every test file (no test edits is the acceptance), `items.py` and `shelf/` (lane C15), `closet_routes.py`, moving or splitting the module (stories 14, 15), `.git-blame-ignore-revs` (story 15 adds the lift commit).

## Solution

One module-level `router` (same prefix, tags and `require_admin` dependency as the closure's) and a `TodayDeps` dataclass.

```mermaid
flowchart LR
  T[tests / main.py] -->|create_closet_today_router args| B[bridge: builds TodayDeps]
  B --> W[wrapper APIRouter<br/>dependency: bind -> request.state]
  W --> R[module-level router]
  R -->|Depends get_deps| D[TodayDeps]
  A[install app, deps] -.target form, story 15.-> R
```

- `TodayDeps`: `provider_factory`, `judgement_factory`, `lock` (the job lock), `today` (default `owner_today`), `wore_locks` and `wore_users` (`field(default_factory=dict)`, so two apps in one process never share a lock), and `factory` (bridge only: the session factory the old signature receives; `None` once tests move to `install`). A `wore_lock(day)` method keeps the #1027 refcount rule beside the dicts it guards.
- Every closure helper becomes a module function. A helper that read a closure variable, or calls one that does, takes `deps: TodayDeps` as its first parameter; the rest are lifted unchanged. Handlers take `deps: TodayDeps = Depends(get_deps)`. `make_plan` is a module function taking `deps`.
- `get_session` is a module-level dependency: `deps.factory` when set (bridge), else `core.deps.get_session_factory` (`app.state.session_factory`, the ADR 0012 form).
- `get_deps` reads `request.state.closet_today` first (set by the bridge), then `app.state.closet_today` via `core.deps.state_of`; `install(app, deps)` sets the latter and includes `router`.
- The bridge `create_closet_today_router(factory, provider_factory=None, lock=None, today=owner_today, judgement_factory=None)` builds a `TodayDeps`, returns a wrapper `APIRouter(dependencies=[Depends(bind)])` that includes `router`, and binds on the wrapper the attributes tests read: `make_plan`, `make_week`, `follow_on` (with `deps` bound), and `plan_reserved`, `body_day`, `names_inactive`, `read_row`, `week_facts`, `facts_from` (bound the same way when they need deps, otherwise the module function).
- Story 15 splits this module into `closet/today/` route modules; module-level functions taking `deps` first split by file without further change. Story 14 moves it as one file.

## Decisions and tradeoffs

- Alternatives for the factory: keep it as a closure and only move the helpers (rejected: stays one function), or require `app.state.session_factory` now (rejected: 25 test files build the router without it, and no test edits is the acceptance).
- My call: `factory` stays a bridge-only field on `TodayDeps`, deleted with the bridge in story 15; ADR 0012's "no factory on Deps" holds for the target form.
- My call: the lift is a pure move: logic, order, status codes, log lines and docstrings unchanged. Handler docstrings stay verbatim (they are the OpenAPI descriptions); the removed factory docstring was never on a route.
- Tradeoff: reindenting makes the raw diff about the size of the file; review with `git diff -w`.
- Do not remove a dependency a route declares even if unused (it once changed a status code).

## Behaviour that must not change

`/openapi.json` bytes, the 211-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]`; proved with the harness in scratch before and after, re-run on the final head. The tests that monkeypatch `closet_today_routes` attributes (`load_pieces`, `feedback_in_force`, `JOB_DEADLINE_S`, `MIN_CALL_SECONDS`, `time`) and `closet_routes.owner_today` pass unmodified, since the lifted code reads the same module globals.

## Tasks

1. Baseline proofs from `origin/main` into scratch (done).
2. Lift the closure, add `TodayDeps`, `router`, `get_deps`, `install`, the bridge and its bound attributes; no test edits.
3. Targeted tests (closet Today, week, snapshot, looks, job-token, plan queue, follow-on), ruff, pyright, proofs on the head.
4. Docs: `backend/CLAUDE.md` and `backend/core/README.md` (append only), changelog not needed (no user-facing change).
5. Opus whole-branch review; fix Critical and Important findings.

Acceptance: no test edits; read with `git diff -w`; suite, `test_migrations.py`, ruff and pyright green; proofs identical.

Second opinion: not run (weekly budget 7%)

Ship notes: no migration.
