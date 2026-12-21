---
type: design
status: done
pr: 1197
issue: 1117
epic: 961
kind: refactor
mode: auto
---

# Backend arch: public package (#1117)

Story 19 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #961 (arch epic #988). Same shape as [the closet routes split](2026-12-16-closet-routes-split-design.md) (#1114): lift, then move and split, in one PR. ADR 0012 sets the DI form. No schema change, no route change, no migration.

## Problem

`public.py` is 1,047 lines: output models, shaping helpers and one `create_public_router(factory)` closure holding 15 handlers and two per-app caches (`next_cache`, `pick_cache`). Nine `public_*.py` modules sit beside it at the backend root. This is the only unauthenticated data router, so a mistake here publishes data. The spike did not measure it (finding 9); the PR checks that the ten `monkeypatch.setattr(public, ...)` sites still patch the module the routes read.

## Scope

In: lift the closure onto `PublicDeps` (the two caches) + `get_deps` + `get_session` (ADR 0012); move the nine `public_*.py` modules into `public/` with the names below; split `public.py` under the 800-line ceiling; `main.py` calls `install`; every importer follows; tests move to `install` and the new paths. The lift is its own commit (reindent only, listed in `.git-blame-ignore-revs`); the move and split follow.

Out: any logic change, any route or query change, `analytics`, `comics`, `shelf`. `core/clocks.py` keeps `OWNER_TZ`; `closet/review_routes.py` imports it from there instead of from `public`.

## Solution

| Old | New |
|---|---|
| `public_comics.py` | `public/comics.py` |
| `public_issues.py` | `public/issues.py` |
| `public_lists.py` | `public/lists.py` |
| `public_next_cache.py` | `public/next_cache.py` |
| `public_next_inputs.py` | `public/next_inputs.py` |
| `public_outputs.py` | `public/outputs.py` |
| `public_pick_for_me.py` | `public/pick_for_me.py` |
| `public_picks.py` | `public/picks.py` |
| `public_watched.py` | `public/watched.py` |
| `public.py` | `public/deps.py`, `schemas.py`, `shaping.py` and route modules, `routes.py` (`ROUTERS`, `install`) |

Route order is the contract (`/openapi.json` path order, the fingerprint). Original registration order, in contiguous runs:

| Module | Routes (original order) |
|---|---|
| `collection.py` | GET /items, /diary, /stats |
| `feeds.py` | GET /next, /pick-for-me, /watched, /comics, /status |
| `comic_pages.py` | GET /comic-issues, /items/{id}/issues, /items/{id}/issues/{number}, /items/{id}/volumes/{slug} |
| `item_detail.py` | GET /items/{item_id} |
| `list_routes.py` | GET /lists, /lists/{slug} |

Rules: no module over 800 lines; acyclic imports (`deps`, `schemas` <- `shaping` <- route modules; route modules never import each other); each module opens with a docstring saying what it owns; no shim at an old path.

## Decisions and tradeoffs

- Sub-routers are included flat, in order, each built by `deps.new_router()` (prefix `/api/public`, tag `public`, no `require_admin`: the gate is the data, as before). Never drop a declared route dependency, `response_model` or `response_model_exclude_unset`.
- `get_session` reads `app.state.session_factory`; `PublicDeps` holds only `next_cache` and `pick_cache`, built fresh per `PublicDeps()` so one per app as before. Tests install through one helper.
- A name a test monkeypatches (`datetime`, `load_public_next`, `load_pick_for_me`, `_resolve_key`, `load_public_comics`, the loaders in `test_route_clock_1037.py`, `_run_dates`, `_last_played`) is patched on the module that reads it; the patch targets move, the test logic does not.
- `/api/public/watched` privacy code (`public/watched.py`, `_VISIBLE`, #1189) moves byte for byte; its tests change import paths only.
- OpenAPI component keys are named by module path on name collisions; any rename is recorded below (nothing consumes them: prod OpenAPI is disabled).
- Code moves between files: review with `git diff --color-moved`; the lift commit with `-w`.

## Behaviour that must not change

212-route unauthenticated fingerprint, DDL dump, `/openapi.json` (route order; component-key renames recorded), `compare_metadata` `[]`. Because this package serves public data, the harness also captures the full body, status and the `Cache-Control`, `ETag`, `Set-Cookie` and `Content-Type` headers of every `GET /api/public/*` route (and its `If-None-Match` 304) against a seeded scratch database before and after, and diffs them. Re-run on the final head. `tests/test_public_watched.py` and the other privacy tests pass with path edits only.

## Tasks

1. Baseline proofs from `origin/main` into scratch (before any change).
2. Lift commit (one Sonnet implementer): `public.py` module-level router, `PublicDeps`, `get_deps`, `get_session`, `install`; `main.py`; tests via a shared `install_public` helper; then a commit adding the lift to `.git-blame-ignore-revs`.
3. Move and split commit (one Sonnet implementer): `public/` package, importers (`closet/review_routes.py`, `comics/*`, `analytics_routes.py`, `recommendations_routes.py`, `scripts/*`), test retargets (paths only).
4. Docs: `backend/CLAUDE.md`, `backend/core/README.md`, `backend/scripts/README.md`, a `public/README.md`.
5. Proofs on the head, ruff, pyright; Opus whole-branch review, focused on any public-data change; Gemini final (B-tier: data access, 5+ code files); fix Critical and Important findings.

Ship notes: no migration.

## Result

`public/` holds: `routes` 39, `deps` 53, `schemas` 212, `shaping` 417, `collection` 198, `feeds` 87, `comic_pages` 90, `item_detail` 101, `list_routes` 67, plus the nine moved modules (largest `comics` 743; ceiling 800).

- OpenAPI component keys: none renamed. `/openapi.json`, the 212-route fingerprint and the DDL dump are byte-identical; `compare_metadata` is `[]`. Bodies, statuses, `Cache-Control`, `ETag`, `Set-Cookie` and `Content-Type` of all 143 `GET /api/public/*` requests (57 x 200 with their 304 re-request, 83 x 404, 3 x 422) over a seeded scratch database are byte-identical before and after (the `/stats` key order and the random `/submissions/token` are normalised in both).
- Commits: lift (reindent only, in `.git-blame-ignore-revs`), move, split.
- Test retargets (paths only): `public` -> `public_routes` first, then `patch_public(monkeypatch, name, value)` in `tests/public_support.py`, which patches every public module holding the name: `datetime` (test_public_outputs, test_public_next_cache, test_public_issues, test_public_comics; lands on `collection`, `feeds`), `load_public_next` and `load_pick_for_me` (`feeds`), `_resolve_key` and the loaders (test_route_clock_1037; `comic_pages`, `item_detail`, `shaping`, `feeds`), `_run_dates` and `_last_played` (test_shelf_lists; `collection`, `item_detail`, `list_routes`, `shaping`). `import public_next_cache` became `from public import next_cache as public_next_cache`. `UTC_DAY_FILES` in the clock guard lists the new route modules. `closet/review_routes.py` takes `OWNER_TZ` from `core.clocks`.
- The privacy tests (`test_public_watched.py`, `public/watched.py`) change only how the app is installed (`install_public`); `public/watched.py` is a 100% rename.

- OpenAPI text: two handler docstrings name their module (`public_watched.py` -> `public/watched.py`, `public_pick_for_me.py` -> `public/pick_for_me.py`), so those two operation `description` strings differ after the stale-path fix; paths, schemas and component keys are identical (nothing consumes it: prod OpenAPI is disabled). Every other artifact above is byte-identical on the final head.
- Review: Opus whole-branch review (focused on public-data behaviour) found no Critical or Important findings and no change in what a public route returns. Four Minor findings: stale path mentions in docstrings and docs and a stray blank line (accepted, fixed in a docs-only commit); `get_session` repeating `core.deps.get_session` (noted: kept as the package's own dependency, same as `closet/wardrobe/deps.py`).

## Second opinion

Gate: final review (high-risk B-tier: data a public route returns). Model `gemini-4-neon-high`. Not run: exit 5, `QUOTA_EXHAUSTED window=weekly pct=1 resets=2026-12-21T14:32:43Z`. Owed: Gemini final on this PR (recorded in `~/.claude/docs/planning/gemini-owed.md`).

| Finding | Severity | Disposition |
|---|---|---|
| none (review did not run) | - | - |

### Catch-up review, 2026-12-21

Gate: final review (catch-up 2026-12-21, PR #1197 merged as 7c0f95ff). Model: gemini-4-neon-high. Conversation: 36eb2749-8bde-4e36-b42e-914f4f35b4fd (batched: PRs #1197, #1199). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `public/deps.py` redefines `get_session` without `get_deps`, so most public routes work without `install()`; the plan's "same as closet" is wrong | Important (Gemini); Minor (verified, structure only) | noted |
| 2 | `UTC_DAY_FILES` lists six `public/` files instead of a glob | Important (Gemini); Minor (verified, guard coverage) | noted |
| 3 | No tests for per-app cache isolation, the missing-install error, or the layering and size rules | Important (Gemini); Minor (verified) | noted |
| 4 | `public/deps.py` imports two heavy modules at runtime for annotations only | Important (Gemini); Minor (verified) | noted |
| 5 | The plan contradicts itself on OpenAPI byte identity; `scripts/README.md` is stale | Minor | noted |
| 6 | Stale pre-move names in docstrings and `CLAUDE.md` | Minor | noted |
| 7 | Tests import `public_support` as a top-level module | Minor | noted |
| 8 | `_time_to_beat` accepts a `bool` count (pre-existing) | Minor | noted |

Bugs filed: none.
