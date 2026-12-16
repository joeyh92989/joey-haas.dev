---
type: design
status: done
pr: PRNUM
issue: 1114
epic: 961
kind: refactor
mode: auto
---

# Backend arch: lift, move and split closet/routes.py (#1114)

Story 16 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #961. Same shape as [the Today split](2026-12-16-split-closet-today-design.md) (#1187) and [its bridge](2026-12-16-closet-today-bridge-design.md) (#1184), done in one PR. ADR 0012 sets the DI form. No schema change, no route change, no migration.

## Problem

`closet/routes.py` is 1,842 lines: constants, request bodies, wash-state and garment/profile helpers, and one `create_closet_router(factory, provider_factory, lock)` closure holding 20 handlers (the tag queue alone is ~450 lines inside it). Everything else in the Closet imports its helpers from it. The spike's ceiling is 800 lines per module.

## Scope

In: lift the closure (three closed-over names: session factory, `provider_factory`, `run_lock`) onto `ClosetDeps` + `get_deps` + `get_session` (ADR 0012); split into a `closet/wardrobe/` package; `closet/routes.py` shrinks to `install(app, deps)` and the router order; `main.py` calls `install`; every importer follows the new module paths; tests move to `install`. The lift is its own commit (reindent only, listed in `.git-blame-ignore-revs`); the split is a second commit; tests and docs follow. No bridge is kept: the three-PR shape in the issue collapses to one because the lift and the test move were mechanical (the Today lane's bridge existed only for 25 test files).

Out: `items.py` and `shelf/` (story 17), the Today package, any logic change.

## Solution

Route order is the contract (`/openapi.json` path order, the fingerprint). The original registration order, in contiguous runs:

| Module | Routes (original order) |
|---|---|
| `listing.py` | GET /garments |
| `laundry.py` | POST/DELETE /garments/{id}/hamper, POST /laundry, POST /laundry/undo |
| `garments.py` | GET /garments/{id}, POST /garments, PATCH /garments/{id}, DELETE /garments/{id} |
| `photos.py` | POST /garments/photos, POST /garments/{id}/photo, POST+PATCH /garments/{id}/product, GET /garments/{id}/image |
| `profile.py` | GET+PATCH /profile, GET /status |
| `tagging.py` | POST /tag, POST /jobs/tag |

Helper modules (placement is the implementer's call inside these rules): `deps.py` (`ClosetDeps`, `get_deps`, `get_session`, `new_router`), `base.py` (constants), `schemas.py` (`GarmentFields`, `ProductLink`, `ProductChoice`, `ProfileFields`), `garment_out.py`-style readers (wash state, `garment_out`, `_image_url`), `profile_rules.py` (`apply_profile_fields`, `profile_out`, `load_profile`), `tag_queue.py` (the queue queries, `tag_batch`, `_run`). Rules: no module over 800 lines; acyclic imports (base, schemas, deps <- helpers <- route modules; route modules never import each other); each module opens with a docstring saying what it owns.

## Decisions and tradeoffs

- Sub-routers are included flat, in order, each built by `deps.new_router()` (prefix, tag, `require_admin`): a nested parent leaves relative paths and the job-token gate in `core/auth.py` answers 401 on `/jobs/tag` (#1187).
- `get_session` reads `app.state.session_factory` (ADR 0012); `ClosetDeps` holds `provider_factory` and `lock` only. Tests set both through the shared helper pattern of the Today tests.
- Never drop a declared route dependency, even unused (it once changed a status code).
- A name a test monkeypatches (`owner_today`, `convert_upload`, `make_garment_image`, `resize_webp`, `read_capped`, `derived_dirty`) is patched in each module that reads it; the patch targets move, the test logic does not.
- OpenAPI component keys are named by module path on name collisions; any rename is recorded below (nothing consumes them: prod OpenAPI is disabled).
- Code moves between files: review with `git diff --color-moved`; the lift commit with `-w`.

## Behaviour that must not change

212-route unauthenticated fingerprint, DDL dump, `/openapi.json` (route order; component-key renames recorded), `compare_metadata` `[]`; proved with the harness in scratch before and after, re-run on the final head. `tests/test_job_token.py` passes.

## Tasks

1. Baseline proofs from `origin/main` into scratch (done).
2. Lift commit, then split commit (one Sonnet implementer): `closet/wardrobe/`, `closet/routes.py`, `main.py`, non-test importers (`closet/*`, `intake/*`, `scripts/*`), `.git-blame-ignore-revs`. Acceptance: ruff, pyright, app imports, route list identical.
3. Tests move to `install` and the new paths (two implementers, disjoint files). Acceptance: each touched file's tests pass locally (one pytest at a time).
4. Docs: `backend/CLAUDE.md`, `backend/core/README.md`, `backend/closet/README.md`, `backend/scripts/README.md`, the wardrobe package README.
5. Proofs on the head, ruff, pyright; Opus whole-branch review; fix Critical and Important findings.

Second opinion: not run (weekly budget about 7%; a refactor, not high-risk).

Ship notes: no migration.

## Result

`closet/routes.py` is 33 lines (`install` and the router order). `closet/wardrobe/` holds: `__init__` 73, `base` 67, `schemas` 93, `deps` 49, `validation` 17, `wash` 92, `uploads` 85, `garment_fields` 84, `garment_out` 137, `profile_rules` 234, `tag_queue` 498, `listing` 126, `laundry` 208, `garments` 80, `photos` 218, `profile` 82, `tagging` 106 (ceiling 800).

- OpenAPI component keys: none renamed; `/openapi.json`, the 212-route fingerprint and the DDL dump are byte-identical, `compare_metadata` is `[]`.
- Sub-routers are included flat in the original order (`tests/test_job_token.py` passes).
- Test retargets (paths only): `owner_today` patched on `garment_out`, `listing`, `laundry` and `insights_routes`; `convert_upload` on `wardrobe.photos` and `intake.routes`; `make_garment_image` and `resize_webp` on `wardrobe.photos`; `read_capped` on `wardrobe.uploads`; `derived_dirty` on `wardrobe.laundry`. `insights_routes` now reads its own module-level `owner_today`. Loggers are `closet.wardrobe.<module>`.
- The tag queue helpers lost their leading underscores and `tag_batch`/`run_tagging` take the provider factory as an argument.
- Review: Opus whole-branch review found no Critical findings; one Important (the clock guard listed `closet/routes.py`, now a glob of `closet/wardrobe`) and stale references, fixed in test and doc text only.
