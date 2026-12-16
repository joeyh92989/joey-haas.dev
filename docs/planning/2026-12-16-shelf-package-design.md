---
type: design
status: active
issue: 1115
epic: 988
kind: refactor
mode: auto
---

# Backend arch: lift and split `items.py` into `shelf/` (#1115)

Story 17 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988 (parent #961). Behaviour does not change: `/openapi.json` (path order included), the 211-route unauthenticated fingerprint and the compiled DDL stay byte-identical, and `compare_metadata` stays `[]`. No migration.

## Shape: three commits in one PR

The spike's "three-PR pattern" (lift, split, move) lands as three commits on one branch, each independently green, so `git diff -w` on the first and `git log --follow` on the rest stay readable.

1. **Lift** (ADR 0012). `items.create_items_router(factory, registry, on_visibility_change)` becomes a module-level `router` plus `ItemsDeps(registry, on_visibility_change)`, `get_deps`, `install(app, deps)`. Closure helpers (`_load`, `_mark_excluded`, `_respond`, `_refused`, `_visibility_changed`) become module functions. `create_picker_router(factory)` has no extras, so `picker_routes` gets a module-level `router` on `core.deps.get_session`, no `Deps` and no `install` (the session-only shape). `main.py` calls `items.install(app, ItemsDeps(...))` and `app.include_router(picker_routes.router)` at the same positions, so the OpenAPI path order holds. Every test app sets `app.state.session_factory`. Every handler keeps its name, path, `response_model`, status code and declared dependencies, including the router-level `require_admin`.
2. **Split.** `items.py` (1,666 lines) becomes `shelf/schemas.py` (the Pydantic bodies and responses), `shelf/commit.py` (`commit_items`, slug and favourite-slot helpers, `RowRefused`, `CommitResult`), `shelf/enrich.py` (`_fetch_*`, `_write_fetched`, `_enrich`, `Link`) and `shelf/items_routes.py` (the router and its handlers). Tests that monkeypatch a name are retargeted to the module that reads it.
3. **Move.** With `scripts/move_module.py`: `playthroughs`, `matching`, `facets`, `picker_items`, `picker`, `picker_routes`, `journal_routes` and `shelf_lists` into `shelf/` (`shelf/lists.py` for `shelf_lists`). `Item` and its enums (`ItemType`, `ItemStatus`, `OwnedFormat`, `Completeness`, `MovieDiscFormat`) move to `shelf/models.py` with the slug listeners (`_fill_item_slug` and the two session listeners); `models.py` re-exports each `X as X`. The hardened item-slug guard in `test_item_slugs.py` is retargeted so it still scans every Core insert of `Item`.

## Rules

- One way only: `shelf/` imports `core/`, never another domain's route module. `core` never imports `shelf`.
- No shim modules at the old paths. `__init__.py` holds a docstring only.
- A dependency a route declares stays declared even when unused (#1182 changed a status code by dropping one): the ingest route keeps its `_session`.
- Docstrings feed OpenAPI. Moving a class or handler keeps its docstring byte for byte.
- `main.py` edits only the router wiring and import lines (closet lane #1111 edits closet code; expect a rebase).

## Proof (behaviour identical)

Harness from the #1102-#1110 stories, run on the final head: `/openapi.json`, the fingerprint and the DDL dump compared byte for byte with `origin/main` (86065bef); `compare_metadata` is `[]`, else stop. `tests/test_job_token.py`, `test_item_slugs.py`, `test_models_facade.py`, `test_migrations.py`, ruff and pyright pass. Targeted tests locally; the full suite is CI's.

## Out of scope

Closet files, `public*.py`, `intake/`, `continuing.py` and the other Backend arch stories.

## Review

Pending: Opus whole-branch review.

## Second opinion

Second opinion: not run (weekly budget 7%). A pure lift, split and move with byte-identical proofs; no auth, secret, migration or infra change.
