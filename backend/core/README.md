# core

Shared backend plumbing that domains import. Four modules (#1101, #1102, epic #961):

| Module | Holds |
|---|---|
| `auth.py` | `require_admin` (the admin session, or the nightly job token on `JOB_ROUTES` only), `JOB_ROUTES`, and the two private helpers that match a job route. Its logger is `core.auth`, so the `job token accepted` line carries that name. `auth.py` at the backend root (the Google sign-in router, `session_admin`) stays where it is; `core/auth.py` imports `session_admin` from it. |
| `item_helpers.py` | The item write rules and source-record helpers `items.py`, `comics_routes.py`, `recommendations_routes.py`, `intake/commit.py` and `scripts/clear_store_release_dates.py` share: `_http_error_for`, `_copy_fields`, `_write_fields`, `_check_disc_format`, `_is_comic`, `_apply_detail`, `_retag_game`, `_backfill_platform`, `_release_date`, and the `RELEASE_DATE_KEYS` constant. |
| `db_base.py` | `Base`, the declarative base every model hangs off. `models.py` re-exports it (`from core.db_base import Base as Base`), so `from models import Base` (`migrations/env.py`, `tests/conftest.py`) is unchanged. |
| `model_types.py` | The column helpers `_enum_column`, `_now_column`, `_updated_column` and the enums more than one module uses: `PhysicalFormat`, `FormatSource`, `ComicShelfFormat`. `models.py` re-exports each name (the `X as X` form, so `ruff check --fix` keeps it). The Postgres enum types are created from these classes, so member order and values never change here without a migration. |

## Dependency rule

One way only: domains import `core`; `core` never imports a domain route module
(`items`, `comics_routes`, and so on). It may import shared lower-level modules (`comics`, `formats`,
`tags`, `models`, `sources`, `auth`); the pure ones are `comics` and `tags`. This is what lets a domain move without a cycle
between two domains.

`auth.py` and `item_helpers.py` were moved from `items.py`, and `db_base.py` and `model_types.py` from
`models.py`, without any change to behaviour; the bodies are unchanged. `db_base.py` and `model_types.py` are leaf modules: they import SQLAlchemy and the standard library only, never
another backend module, so a model that moves out of `models.py` can import them without a cycle.

Add to `core/` only what several domains need and no domain owns.
