---
type: design
status: done
issue: 1106
epic: 988
kind: refactor
mode: auto
pr: 1176
---

# Backend arch: comics package move (#1106)

Story 8 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988 (parent #961). A pure move: no split, no lift, no shims, no migration.

## Moves

| Old | New |
|---|---|
| `comics.py` | `comics/domain.py` (pure rules; `comics.py` and a `comics/` package cannot coexist) |
| `comics_routes.py` | `comics/routes.py` |
| `comics_schemas.py` | `comics/schemas.py` |
| `comic_contents.py` | `comics/contents.py` |
| `comic_issues.py` | `comics/issues.py` |
| `comic_metron.py` | `comics/metron.py` |
| `ComicIssue`, `ComicVolume`, `ComicVolumeCollect` in `models.py` | `comics/models.py`, re-exported `X as X` from `models.py` |

`comics/__init__.py` holds a docstring only. Each module moves with `backend/scripts/move_module.py` (story 1's codemod), which also rewrites the purity guard (`PURE_MODULES`, `TOP_LEVEL`) and pyright's `strict` list. The three ORM classes move by hand; `models.py` stays the facade Alembic uses, so DDL is unchanged. Registration order in `Base.metadata.tables` shifts (the comic tables now register first); that is harmless, since `sorted_tables` is topological and Alembic ignores order. Logger names become `comics.routes`, `comics.issues`, `comics.metron`; two Pydantic docstrings in `comics/schemas.py` keep their old names on purpose, as they feed the OpenAPI text.

## Review

Opus whole-branch review: no Critical or Important findings; four Minor, addressed above or noted.

## Proof (behaviour identical)

Harness from the #1102-#1104 stories: `/openapi.json`, the 211-route unauthenticated fingerprint, compiled DDL byte-identical before and after; `alembic compare_metadata` returns `[]`. Any autogenerate diff stops the story: a migration is out of scope.

## Out of scope

`errors.py`, `public_cache.py`, `origin_check.py` (#1105 moves them; expect a rebase on `main.py` import lines). Splitting any module.

## Second opinion

Second opinion: not run (weekly budget 9%). Pure move: no auth, secrets, migration, public data or infra change.
