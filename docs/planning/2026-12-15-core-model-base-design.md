---
type: design
status: done
pr: 1169
issue: 1102
epic: 961
kind: refactor
mode: auto
---

# Backend arch: core/ model base and shared column types (#1102)

Epic #961, story 4 of 22. Source: spike findings, story 4 and finding 2 (accepted Critical): domain models that
move out of `models.py` still need `Base`, the three column helpers and the enums two tables share, so those need a
leaf module first.

## Goal

A pure move. No schema change. Two new leaf modules in `core/`, and `models.py` re-exports every moved name:

| What | From | To |
|---|---|---|
| `Base` | `models.py` | `core/db_base.py` |
| `_enum_column`, `_now_column`, `_updated_column`, `PhysicalFormat`, `FormatSource`, `ComicShelfFormat` | `models.py` | `core/model_types.py` |

`models.py` imports each moved name in the `X as X` form (`from core.db_base import Base as Base`). A plain import
is stripped by `ruff check --fix` as unused (F401) once no model in `models.py` uses it, which breaks `migrations/env.py`
and `tests/conftest.py` (both `from models import Base`) and every `models.PhysicalFormat` reference.
`core/db_base.py` and `core/model_types.py` import nothing from the backend: SQLAlchemy and the standard library only.

## What stays the same, and how it is proved

- Class and function bodies are copied byte for byte; enum member order and values are unchanged (the Postgres enum
  types are created from them).
- `models.py` keeps using the moved names in its own classes, so the imports are real uses as well as the re-export.
- Evidence:
  - `tests/test_models_facade.py` (story 1's facade test) passes, and gains an assertion that the moved names are
    the same objects from `models` and from `core.*`.
  - `tests/test_migrations.py` passes with no Alembic change; no new revision.
  - The compiled `CREATE TABLE` DDL and enum types for every table in `Base.metadata` (postgresql dialect) are
    byte-identical before and after, and `alembic revision --autogenerate` against a migrated scratch database
    proposes nothing. If either differs, stop: it would need a migration.
  - `/openapi.json` (docs enabled, migrated scratch database) byte-identical before and after; an unauthenticated
    request to every method and path in it returns the same status before and after.
  - Full backend suite (`nice -n 10`), ruff, pyright.

## Out of scope

Moving any model class; the other Backend arch stories; `ItemType`, `Completeness` and `MovieDiscFormat` (not named
by the story; they stay in `models.py`).

## Tasks

1. `core/db_base.py`, `core/model_types.py`; `models.py` imports and re-exports with `X as X`; facade test additions.
2. `core/README.md` (two more rows, and the leaf rule); `backend/README.md` and `backend/CLAUDE.md` mentions of
   `models.Base` / `_enum_column` where they describe where things live.
3. Run the proofs above.

## Verification

Full backend suite 5481 passed, 13 skipped; ruff and pyright clean. Before and after byte-identical: `/openapi.json`
(docs enabled, migrated scratch database, 348,366 bytes), the unauthenticated status of all 211 method/path pairs
(187 x 401; the one 500 is `/auth/callback` reaching Google, blocked by the harness, same before and after), and
the compiled DDL and enum types (42 tables, 32 enums). `compare_metadata` against a migrated scratch database
returned `[]`: no migration. `test_migrations.py` green.

## Review

Opus whole-branch review: no Critical, no Important. Minor: "enums two tables share" wording (accepted, reworded),
long README line (left). Second opinion: not run (Gemini weekly budget 9%; the story touches no auth, secrets,
migrations, public data or infra).
