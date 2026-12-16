---
type: design
status: done
issue: 1107
epic: 961
kind: refactor
mode: auto
pr: 1180
---

# Backend arch: DI convention on the closet review router (#1107)

Story 9 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md) (Recommendation 5, prototype E5), epic #961. No schema change, no route change, no migration. Second opinion: not run (weekly budget 8%).

## Problem

Every router is a closure over its session factory, provider factory and lock. That blocks lifting the big ones (stories 13 to 17) and keeps `opinion_job` holding one session across the model call, patched over by a `release_transaction` call (#645). This is the first router on the new convention, so the shape is fixed once, in an ADR, before the larger routers copy it.

## Scope

In: `closet_review_routes.py` becomes a module-level `router` with a `ReviewDeps` dataclass and `install(app, deps)`; its 4 test call sites and `main.py` move to `install`; `opinion_job` reads in one short session, calls the model with none open, and writes in another, its `release_transaction` call removed; one `app.state` lookup helper in `core/deps.py`; ADR 0012; docs.

Out: every other router (stories 11 to 19), `closet_today_routes.py`, the public-cache middleware.

## Solution

```mermaid
flowchart LR
  main[main.py] -->|app.state.session_factory| state[(app.state)]
  main -->|install app, ReviewDeps| inst[install]
  inst -->|app.state.closet_review| state
  inst --> router[module-level router]
  router -->|Depends get_session| deps[core.deps.get_session]
  router -->|Depends get_deps| gd[get_deps]
```

- `ReviewDeps` holds the extras only: `provider_factory` (None means no model), `lock` (default a new `asyncio.Lock`), `today` (default `owner_today`). The session factory is `app.state.session_factory`, read by `core.deps.get_session` and `get_session_factory`.
- `core.deps.state_of(request, name, installer)` is the one helper that reads `request.app.state`; a missing attribute raises `RuntimeError` naming the `install` call. `get_deps` and `get_session_factory` use it.
- `install(app, deps)` sets `app.state.closet_review = deps` and includes the router. Called once per app; tests build an app, set `app.state.session_factory`, and call it.
- Handlers take `deps: ReviewDeps = Depends(get_deps)` where the closure variable stood. The ten closure helpers become module functions taking the session (and `deps` where they used `today` or the provider).
- `opinion_job` takes the factory, not a session. Under `deps.lock`: phase 1 opens a session, reads the deck and builds the prompt, closes it; phase 2 calls the model with no session open; phase 3 opens a new session and writes `opinion.batch` and `opinion.last_run`. A failure writes `state: failed` in a fresh session and re-raises. The `409` text and the check before the lock are unchanged.

## Decisions and tradeoffs

- **ADR 0012:** the DI convention (`session_factory` on `app.state` once, a `Deps` dataclass only for extras, `get_deps`, `install`, one lookup helper raising a clear error, stateless factories left alone). Tradeoff: tests must set `app.state.session_factory` (a one-line cost per test app) in exchange for no closure and a router that can be lifted and split without a bridge.
- My call: no bridge. The spike built one to avoid editing tests; with 4 call sites the conversion fits one PR and the acceptance says no bridge is left.
- My call: the read and the write are separate sessions, so the write phase does not re-lock anything: it only upserts two settings rows, as before (last writer wins, as under the old single session, and the job lock serialises the job itself).
- My call: `OPINION_BUDGET_S`, `OPINION_STATUS_KEY` and the other module constants stay module attributes so existing monkeypatches keep working.

## Behaviour that must not change

- `/openapi.json` bytes and the 211-route unauthenticated fingerprint, compared before and after with the proof harness (copied to scratch, not the repo).
- `compare_metadata` returns `[]`.
- The job's outputs (`opinion.batch`, `opinion.last_run`, the response), 409 on a busy lock (checked before the wait), the failure status row.
- The #645 guard passes on the job with `release_transaction` removed. A new test runs the model call with a session open and asserts the guard fails; the existing probe test (`..._942.py`) stays.

## Tasks

1. `core/deps.py`: `state_of`, used by `get_session_factory`; unit tests in `tests/test_core_deps.py`.
2. `closet_review_routes.py`: lift to module level, `ReviewDeps`, `get_deps`, `install`; three-phase `opinion_job`.
3. Move `main.py` and the 4 test call sites (`test_closet_review.py`, `test_job_token.py` x2, `test_closet_response_models.py`) to `install`; the guard-fails test.
4. ADR 0012, `docs/learnings.md` pointer, `backend/CLAUDE.md` and `core/README.md` (append only) notes, docs index.

Acceptance: story 2's guard passes on the job; no bridge left; `docs-index.py check` green; suite, `test_migrations.py`, ruff and pyright green.

## Smoke check

After deploy: `GET /api/closet/review` behind sign-in loads; the Sunday `POST /api/closet/jobs/opinion` returns `state` ok or skipped and `opinion.last_run` updates.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (E5, Recommendation 5, story 9)
- docs/planning/2026-12-15-transaction-guard-design.md (the guard), `backend/tests/transaction_guard_support.py`
- `backend/core/README.md` (`deps.py`)
