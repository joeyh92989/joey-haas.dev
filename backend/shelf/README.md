# shelf

The shelf domain: items, and the routes and write rules behind them (#1115, epic #961).
`__init__.py` holds a docstring only; every module is imported by its full path
(`from shelf.commit import commit_items`). There are no shims at the old `items.py` path.

| Module | Holds |
|---|---|
| `schemas.py` | The Pydantic request and response bodies of the items routes (`ItemIn`, `ItemPatch`, `ItemOut`, `PlaythroughOut`, the bulk bodies, `CandidateOut` and the rest) and the constants only they and the routes use (`NOTE_MAX`, `NO_RUN`, `STATUS_FIELDS`, `STATUS_FIELDS_REFUSED`). Their docstrings and names feed `/openapi.json`, so they are never reworded in passing. |
| `commit.py` | `commit_items`, the one bulk write path (intake and `/bulk` both use it), with `RowRefused`, `CommitResult`, `BULK_CHUNK`, the slug helpers (`_slug_base`, `_existing_slugs`, `_new_slug`), the favourites cap (`FAVORITES_LIMIT`, `FAVORITES_FULL`, `_require_favorite_slots`), and `EXTERNAL_PRESENT` and `ALREADY_ON_SHELF`. The only Core insert of `Item`; `tests/test_item_slugs.py` pins that. |
| `enrich.py` | Metadata enrichment: `Link`, `Fetched`, `_fetch_in_batches`, `_fetch_one_by_one`, `_write_fetched`, `_enrich`, and `REFRESH_BATCH`, `BULK_REFRESH_SOURCES`, `MARK_FIELDS`. |
| `items_routes.py` | `ItemsDeps`, the admin `router` under `/api/items`, `get_deps`, `install(app, deps)`, and every handler and route helper. Route registration order fixes the `/openapi.json` path order. |

## Dependency rule

`schemas` <- `commit`, `enrich` <- `items_routes`. No cycles. `shelf` imports `core` and the
shared lower-level modules; `core` never imports `shelf`.

Tests that monkeypatch a name patch the module that reads it: `shelf.commit.BULK_CHUNK` and
`shelf.enrich.REFRESH_BATCH`. Loggers are named per module (`shelf.commit`, `shelf.enrich`,
`shelf.items_routes`).
