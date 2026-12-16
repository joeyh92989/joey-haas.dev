---
type: design
status: done
pr: 1187
issue: 1113
epic: 961
kind: refactor
mode: auto
---

# Backend arch: split Closet Today into route modules (#1113)

Story 15 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #961. Builds on [the bridge](2026-12-16-closet-today-bridge-design.md) (#1184) and [the package move](2026-12-16-closet-package-design.md) (#1186). ADR 0012 sets the DI form. No schema change, no route change, no migration.

## Problem

`closet/today_routes.py` is 4,677 lines in one module: constants, request bodies, closet reads, the planner, the week engine, the plan queue and 30 handlers. The spike's size ceiling is 800 lines per split module. The bridge `create_closet_today_router` and the `closet_today` request-state binding still stand only so 25 test files can build the router the old way.

## Scope

In: replace `closet/today_routes.py` with a `closet/today/` package of route and helper modules; delete the bridge (`create_closet_today_router`, `bind`, the wrapper attributes, `TodayDeps.factory`); `closet/today/routes.py` composes the sub-routers and owns `install(app, deps)`; `main.py` calls `install` where it called the bridge; Today tests move to `install` and the new module paths; `test_closet_week.py` calls `make_plan(deps, ...)` directly; importers (`fitcheck_routes`, `insights_routes`, `trips_routes`, `review_routes`, scripts) follow the new paths; `.git-blame-ignore-revs` gains the lift commit (43b06621); docs.

Out: `items.py` and `shelf/` (lane C15), `closet/routes.py` (story 16), any logic change. `main.py` edits are the import line and the one wiring call.

## Solution

```mermaid
flowchart TD
  M[main.py] -->|install app, TodayDeps| R[today/routes.py: router + install]
  R --> T[today.py] & P[plans.py] & F[feedback.py] & O[overrides.py] & X[match.py] & W[wore.py] & J[jobs.py]
  T & P & F & O & X & W & J --> E[engine: plan, facts, week, queue]
  E --> RD[reading, schemas, base]
  E --> D[deps: TodayDeps, get_deps, get_session]
```

Route order is the contract. The original module registers routes in one run per group below; `routes.py` includes the sub-routers in this order under the one prefix/tags/`require_admin` parent, so `/openapi.json` path order and the fingerprint stay identical:

| Module | Routes (original order) |
|---|---|
| `today.py` | GET /today, GET /week, GET /whatif, POST /plan |
| `plans.py` | POST /plans/queue/run, POST /week/plan, POST /plans/{day}/pin, GET /candidates, POST /plans/{day}/swap, POST /plans/{day}/look |
| `feedback.py` | POST /feedback, DELETE /feedback/{id}, GET /feedback |
| `overrides.py` | GET /days, PUT /days/{day}, DELETE /days/{day} |
| `match.py` | POST /match, POST /garments/from-match |
| `wore.py` | POST /wore, DELETE /wore/{day}, GET /history |
| `jobs.py` | POST /jobs/plan, POST /jobs/week |

Helper modules (placement is the implementer's call inside these rules): `deps.py` (`TodayDeps`, `get_deps`, `get_session`), `base.py` (constants and small pure helpers), `schemas.py` (the request/response bodies defined in the old module), `reading.py` (closet reads, plan-body helpers), `plan.py` and `facts.py` (the planner and its stored-plan facts), `week.py` (week engine), `queue.py` (follow-on and queue drain). Rules: no module over 800 lines; the import graph is acyclic (base, schemas, deps <- reading <- plan, facts <- week, queue <- route modules; route modules never import each other); each module opens with a docstring saying what it owns.

## Decisions and tradeoffs

- My call: contiguous-run route modules, not the issue's topical six. The issue names `today, week, overrides, wore, match, jobs`; the route order forces contiguity, and reordering routes changes `/openapi.json`. The week engine lives in `week.py` and the week job in `jobs.py`. Reordering is a separate, visible change if Joey wants it.
- `get_deps` reads `app.state.closet_today` only (ADR 0012); `get_session` reads `app.state.session_factory`. Tests set both through one shared helper, not per file.
- A name that a test monkeypatches (`load_pieces`, `feedback_in_force`, `require_active`, `JOB_DEADLINE_S`, `MIN_CALL_SECONDS`, `time`, `resize_webp`, `read_capped`, `liked_looks`) is patched in the module that reads it; where two modules read it, the test patches both.
- Do not drop a declared route dependency even if unused (it once changed a status code).
- Pydantic component keys in OpenAPI: names are class names unless two classes collide; any key that changes is recorded in the PR and the plan doc (nothing consumes them: prod OpenAPI is disabled, the frontend has no generated types).
- Reindenting is not needed (no lift this time), but code moves between files: review with `git diff --color-moved`.

## Behaviour that must not change

211-route unauthenticated fingerprint, DDL dump, `/openapi.json` (route order; component-key changes recorded), `compare_metadata` `[]`; proved with the harness in scratch before and after, re-run on the final head.

## Tasks

1. Baseline proofs from `origin/main` into scratch.
2. Source split (Sonnet): new package, bridge deleted, `main.py`, non-test importers, `.git-blame-ignore-revs`. Acceptance: ruff, pyright, app imports, route list identical.
3. Tests move to `install` and new paths (two implementers, disjoint files), plus a shared test helper. Acceptance: each touched file's tests pass locally (one pytest at a time).
4. Docs: `backend/CLAUDE.md`, `backend/core/README.md`, `backend/closet/README.md`, `backend/scripts/README.md`, the closet package plan sources.
5. Proofs on the head, ruff, pyright; Opus whole-branch review; fix Critical and Important findings.

Second opinion: not run (weekly budget 7%)

Ship notes: no migration.

## Result

Module line counts (`wc -l`, ceiling 800):

| Module | Lines |
|---|---|
| `__init__.py` | 115 |
| `base.py` | 195 |
| `deps.py` | 73 |
| `facts.py` | 417 |
| `feedback.py` | 152 |
| `jobs.py` | 545 |
| `match.py` | 145 |
| `overrides.py` | 138 |
| `plan.py` | 497 |
| `plans.py` | 536 |
| `queue.py` | 245 |
| `reading.py` | 491 |
| `routes.py` | 34 |
| `schemas.py` | 190 |
| `today.py` | 369 |
| `week.py` | 707 |
| `wore.py` | 276 |

- OpenAPI component key change (the only one): `closet__today_routes__SwapIn` -> `closet__today__schemas__SwapIn`. Nothing consumes it (prod OpenAPI is disabled, the frontend has no generated types).
- Deviation from the design: `routes.py` does not nest the sub-routers under one parent router. With FastAPI 0.162 a route inside a nested include keeps a relative `.path` (`/jobs/plan`), so the job-token gate (`core/auth.py` `_job_route`, matched against the full template in `JOB_ROUTES`) answered 401 on `/api/closet/jobs/plan` and `/jobs/week` (caught by `tests/test_job_token.py`). Each route module now builds its router with `deps.new_router()` (prefix, tag, `require_admin`) and `install` includes the seven routers flat in the original order.
- Tests patch each reading module: `patch_readers` in `tests/test_closet_backend_sweep.py` maps `load_pieces`, `feedback_in_force`, `require_active` and `resize_webp` to the modules that import them.

Review: Opus whole-branch review found no Critical or Important findings; two Minor doc wording fixes applied. Logger names are now per module (`closet.today.<module>`).
