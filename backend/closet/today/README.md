# closet/today

Today's outfit plan, its re-plans, the week planner, Wore this and the nightly jobs. Split from the single `closet/today_routes.py` (#1113, epic #961) with no behaviour change; the feature's rules and history are in the package docstring (`__init__.py`) and `backend/CLAUDE.md`.

## Modules

| Module | Owns |
|---|---|
| `base.py` | Constants and small pure helpers: status keys, windows, limits, plan notes, the outage test, `week_span`. Imports nothing from the package. |
| `schemas.py` | Request and response bodies. Imports `base` only. |
| `deps.py` | `TodayDeps`, `get_deps`, `get_session`, `new_router()`. |
| `reading.py` | Reads of the closet and the stored plan row: pieces, worn history, feedback, day override, tiles, shortlist images. |
| `plan.py` | The planner: `make_plan`, its single model call, `store`. |
| `facts.py` | The stored plan's facts and read: inactive, in the wash, turned down, `WeekFacts`, `read_row`, `answer`. |
| `week.py` | The week engine: `make_week`, `follow_on`, projection helpers. No route. |
| `queue.py` | The plan queue's drain. No route. |
| `routes.py` | `ROUTERS` (the order) and `install(app, deps)`. |
| `today.py`, `plans.py`, `feedback.py`, `overrides.py`, `match.py`, `wore.py`, `jobs.py` | Route modules, below. |

## Dependency layers

`base`, `schemas`, `deps` <- `reading` <- `plan`, `facts` <- `week`, `queue` <- route modules <- `routes`. The graph is acyclic and route modules never import each other.

## Route order

Route order is the contract: `/openapi.json` path order and the route fingerprint follow registration order. `routes.ROUTERS` keeps the original order, and each module's routes are one contiguous run.

| Module | Routes |
|---|---|
| `today.py` | GET /today, GET /week, GET /whatif, POST /plan |
| `plans.py` | POST /plans/queue/run, POST /week/plan, POST /plans/{day}/pin, GET /candidates, POST /plans/{day}/swap, POST /plans/{day}/look |
| `feedback.py` | POST /feedback, DELETE /feedback/{id}, GET /feedback |
| `overrides.py` | GET /days, PUT /days/{day}, DELETE /days/{day} |
| `match.py` | POST /match, POST /garments/from-match |
| `wore.py` | POST /wore, DELETE /wore/{day}, GET /history |
| `jobs.py` | POST /jobs/plan, POST /jobs/week |

## Rules

- `main.py` calls `install(app, TodayDeps(...))` after `app.state.session_factory` is set. `get_deps` reads `app.state.closet_today` only.
- Build each route module's router with `deps.new_router()` and include the routers flat (`install` does). Nesting them under one parent leaves route paths relative, and the job-token gate in `core/auth.py` would reject `/api/closet/jobs/*`.
- A new route goes in the module whose run it belongs to, at the end of that run; moving a route changes `/openapi.json`.
- No module over 800 lines; each opens with a docstring saying what it owns.
- Logger names are `closet.today.<module>`.
- Tests: `tests/closet_today_support.py` has `today_deps(...)` and `install_today(app, factory, **kw)`. A monkeypatch of a name another module imports (`load_pieces`, `feedback_in_force`, `require_active`, `liked_looks`, `read_capped`, `resize_webp`) must land on every module that reads it.
- Do not drop a declared route dependency even if unused; it once changed a status code.
