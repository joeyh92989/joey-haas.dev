---
type: spike-card
status: done
issue: 985
epic: 961
kind: spike
mode: auto
---

# Spike card: backend domain packaging, FastAPI DI and migration order (#985)

Epic #961. Stories #986, #987 and #988 already exist; the findings say which of them stand, change or are
replaced.

## Question

Can the flat `backend/` (77 root modules, 36.6k LOC at the root; `closet_today_routes.py` 3,786 lines) be moved
into domain packages and off the `create_*_router` closures **one small PR at a time, each green**, and what
exactly does each PR look like? Three sub-questions decide that:

1. **Moving a module:** does a compatibility shim at the old import path keep the suite green, or does a move
   have to rewrite its importers in the same PR? The suite patches module globals 163 times
   (`monkeypatch.setattr(closet_today_routes, ...)`, `monkeypatch.setattr(public, ...)`, `"llm.x"` strings), and
   a star-import shim leaves those patches on the wrong module object.
2. **Name collisions:** four of the six package names in the epic are already root modules: `closet.py`
   (21 importing files), `comics.py` (27), `public.py` (17), `analytics.py` (5), plus `models.py` (179) for the
   models split. A package and a module cannot share a name, so the old path cannot stay a shim. What does the
   first PR of each such domain do?
3. **DI:** what replaces a closure factory such as `create_closet_review_router(factory, provider_factory, lock,
   today)` so the 52 test files that build routers (100 factory calls) change mechanically, and so no PR has to
   convert a whole 3,786-line router at once?

The middleware question (three `@app.middleware("http")` wrappers to pure ASGI) is not prototyped; it is local to
three files, but not trivial (`public_cache.py` buffers and hashes bodies, `origin_check.py` is the CSRF boundary),
so the findings write its acceptance checks into its story.

## Approach

All in a throwaway copy of the repo (backend plus the `frontend/` and `scripts/` files some backend tests read),
in its own folder so `tests/testdb.py` hashes a unique path and the copy gets its own test database. A local git
repo in the copy resets it between experiments. Nothing in this worktree changes but the two docs.
(Revised after the card gate: see Second opinion.)

1. **Baseline:** `pytest -q -n 4 --ignore=tests/test_migrations.py`, `ruff format --check .`, `ruff check .`,
   `pyright` on the untouched copy; record counts and wall time.
2. **E2, one whole domain moved with a codemod, no shim:** `comics.py` (pure, in the purity guard),
   `comics_routes.py` and `comics_schemas.py` -> `comics/domain.py`, `comics/routes.py`, `comics/schemas.py`. A
   throwaway codemod rewrites every importer in `backend/` (app, tests, `scripts/`, `migrations/env.py`), module
   objects used as patch targets, string patch targets and `caplog` logger names. Count: files touched, lines
   changed, manual fixups the codemod could not do, suite / ruff / pyright result. Repeat on `public.py` (impure,
   10 module patches) if time allows.
3. **E4, models facade:** comic models (`ComicIssue`, `ComicVolume`, `ComicVolumeCollect`) -> `comics/models.py`,
   `Base` and shared column helpers -> a leaf module, `models.py` stays a facade re-exporting every name (no
   `models/` package, so no collision). Run the suite, `tests/test_migrations.py` alone (autogenerate parity), and
   check a submodule-first import (`import comics.models` in a fresh interpreter) for cycles. The `Item` and
   `PublicRevision` listeners stay in `models.py` in this experiment; where they belong is a finding.
4. **E5, DI on a multi-argument router:** `closet_review_routes.py` (`factory`, `provider_factory`, `lock`,
   `today`; a slow-call job route, `opinion_job`). Module-level `APIRouter`; handlers take `Depends` providers that
   read `request.app.state`; the job route takes a session factory dependency instead of an open session; one
   `install(app, ...)` / test `make_app` helper. Count the test edits in `tests/test_closet_review.py` and the
   `#645` probe tests, and run them.

Not prototyped, answered from the code: `sys.modules` alias shims (dropped: pyright cannot see through them),
pure ASGI middleware (acceptance checks written into its story), moving `main.py` wiring into `lifespan`
(acceptance checks written into its story: `schema_check` uses `asyncio.run` at import).

## What result answers it

- **Packaging goes ahead** if E2 leaves at most ~10 manual fixups per domain after the codemod and the suite,
  ruff and pyright end where the baseline did. More than that, or a failure class the codemod cannot handle, means
  "split files in place, no packages" and the findings say so.
- **The models facade goes ahead** if E4 passes the suite and `test_migrations.py` with no Alembic change.
- **The DI convention goes ahead** if E5's test edits are mechanical (a helper swap per test file, not per test).
- A dependency-ordered story list (one PR each, independently green) that refines or replaces #986-#988.

## Timebox

2 hours of work. Anything unfinished at the timebox is listed as not measured.

## Second opinion

Gate: spike card. Model: Gemini via Antigravity (`agy-call.sh plan`, default model). First call exited 3 (the
model tried a shell command, which the sandbox denies and which ends the turn); the brief gained one line telling
it to use file tools only, and the second call answered. Conversation ids: `11ecc47a-1e61-4fb3-acbc-23b28bef2ed5`
(exit 3), `6bbb3171-03c9-44e8-b65b-f3e5b1cd4a1d` (answer). Verdict: **fix first**. No `denied_actions` on the
second call. Every finding below was checked against the files.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | E5 picked a one-argument router; a zero-edit `create_*_router` adapter cannot set `app.state` | Critical | **accepted:** E5 now runs on `closet_review_routes.py` (four arguments, a job route) with an explicit `install` / `make_app` helper; confirmed `create_closet_review_router(factory, provider_factory, lock, today)` at `closet_review_routes.py:159` |
| 2 | Copying only `backend/` fails tests that read `../frontend` and makes `testdb.py` hash the parent folder | Critical | **accepted:** confirmed (baseline of a backend-only copy: 9 failures, all file reads outside `backend/`; `testdb.py:96-98` hashes `parents[2]`). The copy is now a repo-shaped folder of its own |
| 3 | E1-E3 used only the impure `public.py`; misses the purity guard, file-path tests, `scripts/`, migrations | Critical | **accepted:** E2 now moves the pure `comics.py` (listed in `tests/test_physical_imports.py`) with its routes and schemas; the codemod covers `scripts/` and `migrations/env.py`; confirmed `test_item_slugs.py:184-198` globs `BACKEND/*.py` and `migrations/versions/0029_item_slugs.py` imports `item_slugs` |
| 4 | E4 planned a `models/` package (a new collision); split listeners not considered | Critical | **accepted:** E4 is now `comics/models.py` plus a `models.py` facade; listener placement is a named finding |
| 5 | Moving wiring into `lifespan` hits `schema_check`'s `asyncio.run` and tests that import `main` without lifespan | Important | **accepted (as story criteria, not prototyped):** confirmed `schema_check.py:155`; the DI story carries it |
| 6 | `sys.modules` alias shim hides names from pyright; logger names change | Important | **accepted:** E3 dropped. Note: a logger name changes on any move, shim or not, so the codemod rewrites `caplog` logger strings |
| 7 | DI design is coupled to #986's `session_factory` and the `#645` guard | Important | **accepted:** E5 includes the `opinion_job` route taking a session factory dependency, and runs the `#645` probe tests |
| 8 | Pure ASGI middleware is not trivial | Important | **accepted:** wording changed; acceptance checks go into the middleware story |
| 9 | E1 proves a known result; `ruff format --check` and pyright `strict` paths missing | Important | **accepted:** E1 cut; `ruff format --check .` added; moving a `strict` file must update `pyproject.toml` (story criterion) |
| 10 | Timebox over-stuffed; no numeric thresholds | Minor | **accepted:** three experiments, thresholds added under "What result answers it" |
