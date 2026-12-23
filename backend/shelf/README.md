# shelf

The shelf domain: items, Play Next, play journal, lists, and the routes and write rules behind them (#1115, epic #961).
`__init__.py` holds a docstring only; every module is imported by its full path
(`from shelf.commit import commit_items`). There are no shims at the old `items.py` or the flat `picker.py`, `playthroughs.py` and similar paths.

| Module | Holds |
|---|---|
| `schemas.py` | The Pydantic request and response bodies of the items routes (`ItemIn`, `ItemPatch`, `ItemOut`, `PlaythroughOut`, the bulk bodies, `CandidateOut` and the rest) and the constants only they and the routes use (`NOTE_MAX`, `NO_RUN`, `STATUS_FIELDS`, `STATUS_FIELDS_REFUSED`). Their docstrings and names feed `/openapi.json`, so they are never reworded in passing. |
| `commit.py` | `commit_items`, the one bulk write path (intake and `/bulk` both use it), with `RowRefused`, `CommitResult`, `BULK_CHUNK`, the slug helpers (`_slug_base`, `_existing_slugs`, `_new_slug`), the favourites cap (`FAVORITES_LIMIT`, `FAVORITES_FULL`, `_require_favorite_slots`), and `EXTERNAL_PRESENT` and `ALREADY_ON_SHELF`. The only Core insert of `Item`; `tests/test_item_slugs.py` pins that. |
| `enrich.py` | Metadata enrichment: `Link`, `Fetched`, `_fetch_in_batches`, `_fetch_one_by_one`, `_write_fetched`, `_enrich`, and `REFRESH_BATCH`, `BULK_REFRESH_SOURCES`, `MARK_FIELDS`. |
| `models.py` | `Item` and the enums its columns use (`ItemType`, `ItemStatus`, `OwnedFormat`, `Completeness`, `MovieDiscFormat`), with the slug listeners `_fill_item_slug`, `_forget_pending_slugs` and `_forget_pending_slugs_on_rollback`. Imports SQLAlchemy, `core` and `item_slugs` only, never `models`. `models.py` re-exports each name (`X as X`), so `from models import Item` and Alembic are unchanged. Member order and values of the enums never change without a migration. |
| `playthroughs.py` | The run rules (pure) and their database side; the one writer of an item's status. |
| `matching.py` | Title matching and confidence for the photo importer, pure. |
| `facets.py` | The facet map and mood buckets Play Next scores against. |
| `picker_items.py` | Leaf module of Play Next item shapes; imports nothing from the engine. |
| `picker.py` | The pure Play Next scoring engine (pyright strict). |
| `picker_routes.py` | The admin Play Next routes: loads rows and events (and the watch log's titles, for the profile only), records picks. Session-only `router` on `/api/picker`. |
| `journal_routes.py` | The play journal routes (sessions and runs). Session-only `router`. |
| `lists.py` | The shelf lists routes under `/api/lists` (was `shelf_lists.py`; the tables keep the name `shelf_lists`). `ListsDeps(on_visibility_change)`, `router`, `get_deps`, `install(app, deps)` (ADR 0012). The hook runs after a commit that changes a list's `is_public` or `slug`, or deletes a list. |
| `items_routes.py` | `ItemsDeps`, the admin `router` under `/api/items`, `get_deps`, `install(app, deps)`, and every handler and route helper. Route registration order fixes the `/openapi.json` path order. |

## Dependency rule

`schemas` <- `commit`, `enrich` <- `items_routes`. No cycles. `shelf` imports `core` and the
shared lower-level modules; `core` never imports `shelf` directly (`core/deps` and `core/item_helpers` import `models`, which loads `shelf.models`; no cycle).

Tests that monkeypatch a name patch the module that reads it: `shelf.commit.BULK_CHUNK` and
`shelf.enrich.REFRESH_BATCH`. Loggers are named per module (`shelf.enrich`,
`shelf.items_routes`).

## Flush order

SQLAlchemy flushes unrelated mappers (no `relationship()`) in `module.Class` order, so `shelf.models.Item` sorts after `models.PickEvent`, `Playthrough`, `PlaySession` and the like. Code that adds an Item and a row with an FK to it must `await session.flush()` after the Item (tests: flush items first).
