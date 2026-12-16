---
type: design
status: done
pr: 1182
issue: 1116
epic: 961
kind: refactor
mode: auto
---

# Backend arch: long jobs take a session factory (#1116)

Epic #961, story 18 of 22 (spike `2026-12-14-backend-packaging-spike-findings.md`). Refines #986, second criterion.

## Problem

Six long jobs receive an already-open `AsyncSession` from `Depends(get_session)` and stay safe across slow calls only
because each remembers to call `db.release_transaction(session)` first (#645, #942). The global guard (#1100, #1171)
catches a forgotten call in a test, but the shape still lets a transaction span outbound I/O. Each job should take the
router's existing session factory and open a short session per read phase and per write phase, so no session exists
while a model or HTTP call runs.

## Scope

In: `refresh_metadata_bulk` (`items.py`); `refresh_store`, `refresh_editions` (`physical_routes.py`) with the `guarded`
wrapper they share; `resolve_batch` (`physical_sources/resolve.py`); `ingest_switch1`
(`physical_sources/switch1_ingest.py`); `fetch_pending` (`intake/seed_import.py`, called by `intake/routes.py`). Their
`release_transaction` calls go away (items.py 1 of 3, physical_routes 2, seed_import 1; the resolve and switch1 commits
that stood in for it too).

Out: every other `release_transaction` site (items enrich and single refresh, comics, closet, recommendations, intake
photo/ISBN/link/seed import), `fill_games` (keeps a session; it commits before each request), `ingest_platform`,
`ingest`, `link_by_hand`. No route, status code, detail text, response model or OpenAPI change. No migration. Another
lane (#1107) owns `closet_review_routes.py`, its tests and `main.py`; not touched.

## Solution

```mermaid
flowchart LR
  R[route] -->|factory| J[job]
  J --> A["read: async with factory() as s"]
  A --> X[outbound call, no session open]
  X --> W["write: async with factory() as s; commit"]
```

Rules for every job:

1. The job takes `factory` (the router's own `async_sessionmaker`), never a session.
2. A read phase is `async with factory() as s:`; it ends before any HTTP or model call. A write phase opens after, re-reads
   or locks what it depends on (as before), commits once, and closes.
3. A route that only runs the job drops its `Depends(get_session)` parameter (OpenAPI does not list it). A route that
   still queries on the handler session before the job must not leave it in a transaction: use a short session instead.
4. Where a split changes atomicity, it is recorded below.

`guarded(source, work)` takes the factory: the run row is started and committed in its own session; `work` opens its
own phases; a raise marks the run failed in a fresh session. Jobs not in scope (`ingest_platform`, `ingest`) wrap their
unchanged body in one `async with factory()` inside `work`, so their behaviour is identical.

## Atomicity notes

Where a split changes what shares a transaction, and why it is safe:

1. `fetch_pending` commits itself (the route used to); `entries_json` reads in a later short session. Same writes, and the old pending read was already a separate transaction from the write.
2. `resolve_batch`: each key's decision commits at once. The last decision used to ride `fill_games`' first commit when there were games to fetch, otherwise the route's `finish_run` commit together with `propagate`; no reader depends on the difference.
3. `propagate` commits before `finish_run` (resolve and Switch 1). `propagate` is idempotent and re-covers every decided match, so a failure between them only means the run is marked failed and the next run repeats it.
4. A raise inside a phase rolls back that phase's session; the old shared-session rollback undid the same uncommitted work, and everything earlier was already committed.
5. `fill_games` writes and `propagate` share one session and one commit; before, the last `fill_games` batch waited for the later commit.
6. `guarded` snapshots the `RunOut` in a fresh session, so the "expired after a rollback" hazard in its docstring cannot occur.

## Tasks

| # | Task | Files | Tests |
|---|---|---|---|
| 1 | `refresh_metadata_bulk` and `fetch_pending` take the factory; remove their `release_transaction` | `items.py`, `intake/seed_import.py`, `intake/routes.py` | `test_items*`, `test_intake*`, `test_no_transaction_across_slow_calls*` |
| 2 | `guarded`, `refresh_store`, `refresh_editions`, `resolve_batch`, `ingest_switch1` take the factory; remove their `release_transaction` | `physical_routes.py`, `physical_sources/resolve.py`, `physical_sources/switch1_ingest.py` | `test_physical_*`, guard tests |
| 3 | Docs: `backend/CLAUDE.md` note, READMEs of `physical_sources` and `intake` where they name the old signatures | docs only | `docs-index.py check` |

Each task: tests updated to pass the factory, not rewritten; guard green with the calls removed.

## Decisions and tradeoffs

- Factory over a session argument: a session cannot be left open across a call because none exists then. Cost: a
  per-phase checkout from the pool, and a read and a later write no longer share one transaction (see notes).
- `fill_games` keeps its session argument. It already commits before each IGDB request, so no transaction is open at the
  call; converting it is a separate story and would touch `link_by_hand`.
- No new helper in `core/deps.py`; each job uses `async with factory() as s`.

## Verification

Results: targeted suites 823 passed; ruff, format and pyright clean; `/openapi.json` (348366 bytes) and the 211-route
fingerprint byte-identical to `origin/main`; `compare_metadata` `[]`. Mutation (a session kept open across the call,
restored, never committed): `refresh_metadata_bulk` fails the global guard; `fetch_pending` and `refresh_store` (via
`resolve.py`) fail their per-route recorder probes in `test_no_transaction_across_slow_calls_942.py`, not the global
guard message.

- Guard: targeted tests green with the calls removed; mutation (re-add a model or HTTP call inside an open session in one
  job, the guard test fails; restore; never committed).
- `/openapi.json` bytes and the 211-route fingerprint identical before and after; `compare_metadata` `[]`.
- Backend suite, `test_migrations.py`, ruff and pyright in CI.

CI fix (run 49707730131): `POST /api/physical/stores/{key}/ingest` answered 422, not 500, in
`test_the_token_passes_the_gate_on_each_real_route`. Cause: the route lost its unused `Depends(get_session)`. FastAPI
resolves dependencies before validating the body, so with no database the old route failed 500 first; without the
dependency the empty test body was rejected 422. The OpenAPI was never different (an unused dependency adds no
parameters), so the first hypothesis, a leaked factory parameter, was wrong. Fix: the dependency is back as `_session`,
with a comment. Re-proof against `origin/main`: `/openapi.json` (348366 bytes) and the 211-route fingerprint
byte-identical; `test_job_token.py` and `test_physical*.py` 802 passed; ruff and pyright clean.

## Review

Opus whole-branch review: no Critical or Important findings. Minor findings fixed (the success snapshot in `guarded`
moved out of the failure handler; the atomicity note 2 and the `catalogue.py` docstring reworded); Opus re-review of the
`guarded` change: OK. Known gap, out of scope: `refresh_platform` keeps `ingest_platform` in one session across IGDB
calls, as before; a follow-up story.

## Second opinion

Second opinion: not run (weekly budget 8%)

## Ship notes

No migration. No deploy-sensitive output (titles, headers, routes) changes.
