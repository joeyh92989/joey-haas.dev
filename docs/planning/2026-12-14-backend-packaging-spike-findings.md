---
type: spike-findings
status: done
issue: 985
epic: 961
kind: spike
mode: auto
---

# Spike findings: backend domain packaging, FastAPI DI and migration order (#985)

Card: [2026-12-14-backend-packaging-spike-card.md](2026-12-14-backend-packaging-spike-card.md). Epic #961.

## What happened

All work ran in a throwaway, repo-shaped copy (`rsync` of the worktree without `node_modules` or `.git`, a local
git repo for resets, the main checkout's `.venv` symlinked in), so it had its own test database. Nothing from it is
kept. Commands, from `backend/` in the copy:

```
./.venv/bin/pytest -q -n 4 --ignore=tests/test_migrations.py -p no:cacheprovider
./.venv/bin/pytest -q -p no:cacheprovider tests/test_migrations.py
./.venv/bin/ruff format --check . && ./.venv/bin/ruff check .
./.venv/bin/pyright --pythonpath "$(pwd)/.venv/bin/python"   # a symlinked .venv needs the explicit interpreter
```

| Step | What changed | Suite (`-n 4`) | ruff | pyright | Other |
|---|---|---|---|---|---|
| Baseline | nothing | 4,780 passed, 13 skipped, 110 s | clean | 0 errors | |
| E2 comics package (codemod) | `comics.py`, `comics_routes.py`, `comics_schemas.py` -> `comics/domain.py`, `comics/routes.py`, `comics/schemas.py` | 4,780 passed | 2 import-order errors, fixed by `ruff check --fix --select I` | 0 | 40 files, 57 lines rewritten |
| E4 models facade | `ComicIssue`, `ComicVolume`, `ComicVolumeCollect` -> `comics/models.py`; `Base` -> `core/db_base.py`; `models.py` re-exports | 4,780 passed | clean after one fix (below) | 0 | `test_migrations.py` 88 passed; 37 tables before and after; `import comics.models` first in a fresh interpreter: no cycle |
| E5a DI with a bridge | `closet_review_routes.py` lifted from the closure to module level; old `create_closet_review_router` kept as a bridge | the 132 review, job-token and `#645` probe tests, **unchanged**, passed | clean | 0 | diff 1,024 lines raw, 162 with `git diff -w` |
| E5b DI target form | tests and `main.py` call `install(app, ReviewDeps(...))`; bridge deleted | 4,780 passed (101 s) | clean | 0 | 5 files, 17 insertions, 36 deletions |

The card's two-hour timebox held. Not measured: `public.py` (the impure module E2 meant to repeat on), the
`#645` conftest guard, the middleware conversion and `safe_http.py`.

### E2: what the codemod could not do

Three manual fixups for one whole domain, under the card's threshold of ten. Two of them are failures that **pass
silently**, which matters more than the count:

1. **The purity guard went blind.** `tests/test_physical_imports.py` imports each name in a fresh interpreter and
   checks that nothing from FastAPI or SQLAlchemy loaded. After the move, `import comics` loaded an empty package
   and the guard passed while checking nothing. It had to be pointed at `comics.domain` by hand. Every later move
   of a module in that list (`closet`, `picker`, `weather`, `matching`...) has the same trap.
2. **A string rewrite hit a filename.** The codemod rewrote quoted `"comics.<x>"` patch targets, and so also turned
   `write("comics.json", ...)` in `scripts/export_public_comic_fixtures.py` into `"comics.domain.json"`. No test
   covers that script. A real codemod rewrites strings only inside `patch(...)`, `monkeypatch.setattr(...)` and
   `logger=` arguments.
3. Two import blocks out of order: fixed by `ruff check --fix --select I`, so the codemod runs that.

What it did right with no hand edit: 3 `import comics_routes` sites became `from comics import routes as
comics_routes`, so `monkeypatch.setattr(comics_routes, ...)` still lands on the real module; the clock guard's
`"comics_routes.py"` path became `"comics/routes.py"`; scripts and `main.py` were rewritten too.

`comics.py` passes the purity guard because its SQLAlchemy and `models` imports are inside functions
(`comics.py:436-438`, `706-710`), not because it has no database code. A guard that checks imports cannot tell, so
calling `comics/domain.py` pure would be wrong until its async helpers move out (story 10).

### E4: the facade needs the `X as X` form

`models.py` re-exported the moved classes with a plain `from comics.models import ComicIssue, ...`. `ruff check
--fix` deleted that line as an unused import (F401), and the next import of `models.ComicIssue` raised
`AttributeError`. `from comics.models import ComicIssue as ComicIssue` (or an `__all__`) survives. The suite, the
autogenerate parity test and the table count were otherwise unchanged; Alembic's `env.py` was not touched. The
prototype's own `from core.db_base import Base` in `models.py` has the same weakness: once no model is left in
`models.py` to use `Base`, ruff would strip it and break `env.py` and `conftest.py`, so it must be `Base as Base`
too. The comic models were also the easy case: they use none of `_enum_column`, `_now_column` or `_updated_column`
and no shared enum. Closet and shelf models use all three, and `Item` shares `PhysicalFormat` and `FormatSource`
with `PhysicalEdition`, so those helpers and enums need a leaf module before those domains move.

### E5: a closure router moves to DI without touching its tests

The module now holds a `ReviewDeps` dataclass (`factory`, `provider_factory`, `lock`, `today`), a
`get_deps(request)` that reads `request.app.state.closet_review`, a `get_session` built on it, a module-level
`router`, and `install(app, deps)`. Handlers take `deps: ReviewDeps = Depends(get_deps)` where they used a closure
variable (8 handlers); the two helpers that used one take `deps` as an argument. `opinion_job` takes no open session
any more: it opens `deps.factory()` itself, inside the lock. That is only the first step toward #986: the prototype
still holds that one session across the model call and still calls `release_transaction`. Separate read and write
sessions are story 9's work.

The bridge keeps the old signature with no test edits:

```python
def create_closet_review_router(factory, provider_factory=None, lock=None, today=owner_today):
    deps = ReviewDeps(factory, provider_factory, lock or asyncio.Lock(), today)
    def bind(request: Request) -> None:
        request.state.closet_review = deps
    wrapper = APIRouter(dependencies=[Depends(bind)])
    wrapper.include_router(router)
    return wrapper
```

`get_deps` reads `request.state` first while the bridge exists. FastAPI resolves a router's `dependencies` ahead of
each route's own parameters, which is what makes this work, and the 132 tests confirmed it. The card gate said a
zero-edit adapter was impossible because it cannot reach `app.state`; binding to `request.state` gets around that.
Moving the tests to `install()` afterwards was 4 call sites in 3 test files.

Two costs showed up. Lifting a closure reindents the whole body (a 1,024-line raw diff for a 668-line file; 162
lines ignoring whitespace), so lift PRs belong in `.git-blame-ignore-revs` and reviewers read them with `-w`. And
per-router closure state (`wore_locks` in `closet_today_routes.py:916`, `next_cache` and `pick_cache` in
`public.py:659-660`, `DailyCap` in `analytics_routes.py:87`, the `router.make_plan` attribute at
`closet_today_routes.py:3785` that `tests/test_closet_week.py:136` reads) has to become fields on the deps
dataclass (`field(default_factory=...)`). That keeps state per app, the same isolation tests get today from one
factory call each.

## What it shows

- **Packaging works, as long as nothing is shimmed.** A codemod that rewrites importers in the same PR kept the
  suite, ruff and pyright exactly where they were. Shims cannot work for four of the six names in the epic: a
  package and a module cannot share a name (`closet`, `comics`, `public`, `analytics`). A star-import shim leaves
  163 module patches on the wrong object, and a `sys.modules` alias hides every name from pyright. One mechanism
  everywhere is simpler.
- **The real risk is guards that pass silently, not tests that fail.** Path- and name-based guards
  (`test_physical_imports.py`, `test_item_slugs.py:184-198` globbing `BACKEND/*.py` only, the clock guard's file
  list) stay green after a move while covering less. Fix them before the first move.
- **The models facade works** with `X as X` re-exports and `Base` in a leaf module. Alembic stays unchanged.
- **DI can go one router at a time:** lift behind a bridge (no test edits), then move tests and
  `main.py` to `install()` and delete the bridge. No PR needs a 3,786-line router and its tests converted together.
- **`app.state` set at import, not in `lifespan`.** `main.py` already builds everything at import and sets
  `app.state.job_token` there; `schema_check.verify_schema_is_current` uses `asyncio.run` (`schema_check.py:155`),
  and `tests/test_rest_response_models.py` imports `main` and reads `openapi()` without running lifespan. Setting
  deps at import keeps both working. The epic's "initialized in `lifespan`" is dropped (my call): it changes boot
  behaviour and buys nothing here.

## Recommendation

Go ahead with the epic, in this shape (all "my call", auto mode; revised after the findings gate):

1. **Package tree:** `core/` (shared infrastructure: `db_base` and `model_types` for `Base`, the column helpers
   and the enums several domains share; `auth` for `require_admin` and `JOB_ROUTES`; session and lock
   dependencies; settings upsert; clocks; `safe_http`; middleware), then `comics/`, `closet/`, `shelf/` (items,
   picker, playthroughs, lists, journal), `public/`, `analytics/`. `intake/`, `sources/` and `physical_sources/`
   stay as they are. Inside a package: `domain.py` for pure rules, `store.py` for async queries, `models.py`,
   `schemas.py`, `jobs.py` where there are jobs, and `routes.py` or a `routes/` folder for a big router.
   `__init__.py` holds only a docstring, as in the existing three.
2. **Dependencies run one way:** domain packages import `core/`, never each other's route modules. That means
   `require_admin` and `JOB_ROUTES` leave `items.py` before anything moves: 14 non-test modules import them from
   there today, and `items.py` imports `comics`, so moving `items.py` first would make every domain depend on
   `shelf/` and create a `shelf`-`comics` cycle. The item helpers `comics_routes.py` borrows (`_apply_detail`,
   `_copy_fields`, `_http_error_for`) move first for the same reason.
3. **Moves are codemod PRs, no shims:** a checked-in `scripts/move_module.py`, built on `ast` rather than line
   regexes, rewrites `Import`/`ImportFrom` nodes, string targets only inside `patch`/`setattr` calls, `logger=`
   and `getLogger` names, guard-test paths and names (`PURE_MODULES`, `TOP_LEVEL`, the clock list) and pyright's
   `strict` list, then runs ruff's import fix and format. A move PR is only a move: no split, no lift, so git keeps
   the rename history.
4. **`models.py` stays as the facade** Alembic and 179 importers use: each domain's ORM classes in
   `<pkg>/models.py`, re-exported `X as X` (with `Base as Base`). The `Item` slug listeners move with `Item`; the
   `PublicRevision` DDL listeners stay in a module `models.py` imports. `item_slugs.py` stays at the root:
   migration `0029` imports it.
5. **DI convention:** `session_factory` goes on `app.state` once, at import in `main.py`, read by one
   `core.deps.get_session` and `get_session_factory`. A router with more than a session factory (a model
   provider, a lock, a clock, a cache) gets a `<Name>Deps` dataclass for those extras, a `get_deps` and an
   `install(app, deps)`. `app.state` is read through one helper that raises a clear `RuntimeError` naming the
   missing `install` call. Trivial stateless factories (`version_route.py`) are left alone. Record it as ADR 0012.
6. **Big routers go in three PRs each:** lift behind a bridge (no test edits), move or split, then move the tests
   to `install` and delete the bridge. Lift commits are added to `.git-blame-ignore-revs` in the next PR, since a
   squash-merged PR cannot name its own SHA.

Coordination: the pyright ratchet (#1047) edits type annotations across `backend/`. Move PRs rewrite the same
files' imports and can conflict. Start the move stories after #1047's open PR lands, or rebase each move on it.
The codemod makes a rebase cheap: rerun it.

## Implementation stories

In dependency order. Each is one PR, green alone (suite, `test_migrations.py`, ruff, pyright). "Refines" or
"part of" names the existing story it takes over. Size ceiling for every split: no new or split module over 800
lines. `physical_routes.py` (1,024 lines) is out of scope for splitting in this epic; it still gets DI.

1. **Backend arch: move-module codemod and guard hardening.** New. `backend/scripts/move_module.py` (with tests),
   `ast`-based as in Recommendation 3. Guards: the purity guard fails when a name resolves to a package
   `__init__` or a missing file; the item-slug insert guard scans the app's packages (excluding `.venv`, `tests`,
   `migrations`, `scripts`), compares POSIX paths relative to `backend/` and names the allowed bulk-insert file in
   one constant; a facade test checks that `models.Base.metadata` holds every table and the `PublicRevision`
   listeners. *Acceptance:* script tests cover each rewrite, multi-line `patch(` calls, `import x  # comment`, and
   the `"comics.json"` false positive; each hardened guard is seen failing when pointed at an empty package.
2. **Backend arch: global `#645` transaction guard in `conftest.py`.** Refines #986 (its first criterion). An
   autouse fixture fails any test in which a session is `in_transaction()` while a stubbed HTTP or model call
   runs; opt-out by marker for unit tests only. Independent of packaging. *Acceptance:* removing one
   `release_transaction` call makes the guard fail; the full suite passes.
3. **Backend arch: `core/auth.py` and the shared item helpers.** New. Move `require_admin`, `JOB_ROUTES` and
   `_job_token_route` from `items.py` to `core/auth.py`, and the helpers `comics_routes.py` borrows from
   `items.py` to a module both can import. *Acceptance:* no domain module imports `require_admin` from `items`;
   `test_job_token.py` passes.
4. **Backend arch: `core/` model base and shared column types.** Refines #988 (its `models.py` criterion, first
   half). `Base` -> `core/db_base.py`; `_enum_column`, `_now_column`, `_updated_column` and the shared enums
   (`PhysicalFormat`, `FormatSource`, `ComicShelfFormat`) -> `core/model_types.py`; `models.py` re-exports them
   `X as X`. *Acceptance:* story 1's facade test passes; `test_migrations.py` passes with no Alembic change.
5. **Backend arch: shared session, lock, settings and clock primitives.** Refines #987 (its second criterion).
   `core/deps.py` with `get_session` / `get_session_factory` reading `app.state.session_factory`, plus
   `make_get_session(factory)` for routers still on closures; `require_lock(lock, detail=...)` keeping each
   router's 409 text; `put_setting(session, model, key, value)`; `core/clocks.py`, keeping each router's
   `owner_today` name importable so `monkeypatch.setattr(closet_routes, "owner_today", ...)` sites still work.
   *Acceptance:* the 17 local `get_session` copies, 13 lock checks and 10 upserts use the shared helpers; the 409
   texts are unchanged.
6. **Backend arch: one audited `safe_http.py`.** Refines #987 (its first criterion). `core/safe_http.py` for
   HTTPS and DNS checks, redirects re-validated by hand, byte-capped streaming. *Acceptance:* a per-caller
   redirect policy (`closet_resolver.py` same-site only, `intake/seed_image.py` any public host), `Accept-Encoding:
   identity` and the refusal of encoded bodies, the byte cap and content-type checks are kept; the pooled client
   stays registered in `http_pool`; both modules' SSRF tests run against it, including the `#957` empty-userinfo
   case.
7. **Backend arch: pure ASGI middleware.** Refines #987 (its third criterion). `errors.py`, `public_cache.py` and
   `origin_check.py` become ASGI classes under `core/middleware/`. *Acceptance:* non-HTTP scopes pass through;
   `errors.py` keeps both exception handlers (`StarletteHTTPException`, `RequestValidationError`) and sends no
   second response once one has started; `public_cache` buffers only 200 responses under `/api/public/`, streams
   the rest, keeps duplicate headers (`Set-Cookie`), compares header names case-insensitively, strips
   `content-length` and `content-encoding` when it rewrites a body, sends a 304 with no body and no
   `content-type`, and keeps a route's own `cache-control`; the order in `main.py` is unchanged; the CSRF and
   e2e-login tests pass.
8. **Backend arch: comics package move.** Part of #988. With story 1's script, move `comics.py`,
   `comics_routes.py`, `comics_schemas.py`, `comic_contents.py`, `comic_issues.py`, `comic_metron.py` into
   `comics/`, and the comic ORM classes into `comics/models.py`. Move only: no split. Measured here at 40 files
   and 57 lines for the first three modules. *Acceptance:* no shim modules; the purity guard names the moved
   modules.
9. **Backend arch: DI convention on the closet review router (ADR 0012).** New. Convert
   `closet_review_routes.py` per Recommendation 5 in one PR (it has 4 test call sites): `ReviewDeps` for the
   provider, lock and clock; `install`; tests and `main.py` moved; `opinion_job` reads in one short session,
   calls the model with no session open, and writes in another, with its `release_transaction` call removed.
   Write ADR 0012. *Acceptance:* story 2's guard passes on the job; no bridge left; `docs-index.py check` green.
10. **Backend arch: comics store split and volume-slot allocator.** Part of #988 and #987. Move the async
    queries out of `comics/domain.py` (`sync_marks`, `load_holds*`, `read_numbers_many`, `run_for_items`) into
    `comics/store.py`, so `domain.py` is pure in fact; one volume-slot allocator for `_free_slug` /
    `_next_position` / `_next_slot`. *Acceptance:* `comics/domain.py` has no function-level SQLAlchemy import;
    suite green.
11. **Backend arch: DI for the session-only routers.** New. Journal, shelf lists, submissions admin and closet
    insights move to `core.deps.get_session` with no `Deps` class. *Acceptance:* none defines
    `create_*_router`; suite green.
12. **Backend arch: DI for submissions and analytics.** New. `SubmissionsDeps` holds the `DailyCap`, the
    `_Signer` and the `recent` map; all three `analytics_routes.py` routers convert together, with one
    `SummaryCache` and `rollup_lock` on their deps (`items.py` still clears the same cache through `main.py`).
    *Acceptance:* the submission cap, signer and dedupe tests pass unchanged in meaning.
13. **Backend arch: lift `closet_today_routes.py` behind a bridge.** Part of #988. The 2,884-line closure
    (`closet_today_routes.py:903-3786`) moves to module level with `TodayDeps` (`wore_locks` as a field);
    `make_plan` becomes a module function taking `deps`, and the bridge binds `wrapper.make_plan` so
    `tests/test_closet_week.py:133-136` keeps working. The bridge must also bind the router attributes the
    closet snapshot tests use: `plan_reserved`, `body_day`, `names_inactive`, `read_row`, `week_facts` and
    `facts_from` (exposed by #982). *Acceptance:* no test edits; reviewed with `git diff -w`.
14. **Backend arch: closet package move.** Part of #988. Move `closet.py`, `closet_today_routes.py` and the
    `closet_*` modules into `closet/`, closet ORM classes into `closet/models.py`. Move only. *Acceptance:* no
    shims; purity guard updated.
15. **Backend arch: split Closet Today into route modules.** Part of #988. `closet/today/` modules (today, week,
    overrides, wore, match, jobs); Today tests moved to `install`; bridge deleted; `test_closet_week.py` calls
    `make_plan` directly; the lift commit added to `.git-blame-ignore-revs`. *Acceptance:* ceiling holds; suite
    green.
16. **Backend arch: lift, move and split `closet_routes.py`.** Part of #988. Three PRs in the story-13-15
    pattern: lift behind a bridge, split into garments, photos, profile and tag-queue modules, then tests and
    bridge removal.
17. **Backend arch: lift and split `items.py` into `shelf/`.** Part of #988. Same three-PR pattern (17 test call
    sites), then move picker, playthroughs, shelf lists, journal, matching and facets into `shelf/` with `Item`
    and its slug listeners in `shelf/models.py`. *Acceptance:* the hardened item-slug guard passes.
18. **Backend arch: long jobs take a session factory.** Refines #986 (its second criterion). Independent of DI
    order: each job takes the `factory` its router already receives. `refresh_metadata_bulk` (`items.py`),
    `refresh_store`, `refresh_editions`, `resolve_batch`, `ingest_switch1` (`physical_routes.py`) and
    `fetch_pending` (`intake/routes.py`) open short sessions per read and write phase. Can run any time after
    story 2. *Acceptance:* story 2's guard passes with those jobs' `release_transaction` calls removed.
19. **Backend arch: public package.** Part of #988. Lift `public.py` (`next_cache`, `pick_cache` as deps fields),
    then move `public*.py` into `public/`. Not measured in this spike: the PR checks that the 10
    `monkeypatch.setattr(public, ...)` sites still patch the module the routes read. *Acceptance:* suite green;
    `scripts/smoke.sh` paths unchanged.
20. **Backend arch: analytics package.** Part of #988. Move `analytics.py` and `analytics_routes.py` into
    `analytics/` after story 12.
21. **Backend arch: split `intake/commit.py`.** Part of #988. `commit_sitting` (377 lines) split by phase into
    `intake/commit/` modules. *Acceptance:* ceiling holds; intake tests green.
22. **Backend arch: DI for the remaining routers, one PR each.** Part of #988. Six PRs, each the story-11 or
    story-9 recipe for one router: (a) `weather_routes.py`, (b) `picker_routes.py`, (c)
    `recommendations_routes.py` (shares `catalogue_lock` with physical: the lock goes on `app.state` once),
    (d) `physical_routes.py`, (e) `intake/routes.py` (`register_isbn_route` takes the shared `get_session`),
    (f) `comics/routes.py` (13 test call sites, so lift behind a bridge first). *Acceptance per PR:* no
    `create_*_router` left in that module; suite green.

#986 is covered by stories 2 and 18, #987 by stories 5, 6, 7 and 10, and #988 by stories 4, 8, 10 and 13-22.
The existing three are best closed in favour of these stories, or rewritten to match them.

## Questions for Joey

None blocking. Nothing here adds a paid service, an account or a secret.

## Second opinion

Gate: spike findings (findings and card, plus the prototype diff and the throwaway codemod from the scratchpad).
Model: Gemini via Antigravity (`agy-call.sh plan`, default model). Conversation id
`2d78e349-d647-4513-8bda-fbd0b0922643`, exit 0, no `denied_actions`. Verdict: **fix first**. It could not rerun
the measurements (no shell in its sandbox); every finding below was checked against the files.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Long-job story listed jobs in routers with no DI story; the `opinion_job` prototype still holds one session across the model call | Critical | **accepted:** confirmed (`items.py:1375`, `physical_routes.py`, `intake/routes.py`). Story 18 now takes each router's existing `factory`, independent of DI order; story 9 must split `opinion_job` into read and write sessions; the E5 text says the prototype was only a first step |
| 2 | `core/db_base` leaves out the shared column helpers and enums; `Base` re-export lacks `as Base` | Critical | **accepted:** confirmed (20 helper calls in the closet models; shared `PhysicalFormat`/`FormatSource`). Story 4 adds `core/model_types.py`; `Base as Base`; facade test in story 1 |
| 3 | "One `get_session`, no router defines its own" contradicts closure routers and the prototype | Critical | **accepted:** DI convention now puts `session_factory` on `app.state` with one `core.deps.get_session`; `make_get_session(factory)` until a router converts; `require_lock(detail=...)`; clock names kept for monkeypatch sites |
| 4 | `require_admin` and `JOB_ROUTES` live in `items.py`; moving it makes a `shelf`-`comics` cycle | Critical | **accepted:** confirmed (14 non-test importers; `items.py:27` imports `comics`). New story 3 moves them to `core/auth.py` before any domain move |
| 5 | `make_plan` is a function, not state; submissions and analytics closure state missed | Important | **accepted:** confirmed (`submissions.py:135-140`, `analytics_routes.py:294`). Story 13 binds `wrapper.make_plan`; new story 12 covers submissions and all three analytics routers |
| 6 | `rglob` guard fix too naive; regex codemod misses multi-line and commented imports | Important | **accepted:** story 1 now specifies an `ast`-based codemod and the exact guard exclusions |
| 7 | Several stories bundle more than one PR; a PR cannot list its own SHA in `.git-blame-ignore-revs` | Important | **accepted:** move, lift and split are separate stories; blame-ignore entries land in the following PR |
| 8 | `safe_http` and ASGI stories miss security and protocol invariants | Important | **accepted:** confirmed same-site redirects and `Accept-Encoding: identity` in `closet_resolver.py`; both stories' criteria extended |
| 9 | `public.py` claim stated as proven; per-router `Deps` over-built for session-only routers; untyped `app.state` | Important | **accepted:** story 19 now says unmeasured and checks the 10 patch sites; `Deps` only for routers with extras; a lookup helper raising a clear error |
| 10 | `comics.py` is not pure (function-level DB imports); line counts and "~500 lines" imprecise | Minor | **accepted:** confirmed `comics.py:436-438,706-710`; story 10 splits `comics/store.py`; closure is 2,884 lines; ceiling is now 800 lines for split modules, `physical_routes.py` named out of scope for splitting |
