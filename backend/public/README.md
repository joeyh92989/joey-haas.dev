# public/

The unauthenticated, read-only view of the collection (`/api/public/*`). Every
output is an allowlist: models name the fields that may be published, and every
query filters on `is_public`, so the gate is the data. Never add `require_admin`
or drop a dependency a handler declares.

## Modules

| Module | Owns |
|---|---|
| `deps.py` | `PublicDeps` (the two caches), `get_deps`, `get_session`, `new_router()` |
| `schemas.py` | The `Public*Out` models and the metadata allowlist constants |
| `shaping.py` | Helpers the handlers share: run dates, last played, similar strip, `_to_public*`, `_shelf_number`, `_resolve_key` |
| `collection.py` | `GET /items`, `/diary`, `/stats` |
| `feeds.py` | `GET /next`, `/pick-for-me`, `/watched`, `/queue`, `/comics`, `/status` (and `REFRESH_SOURCES`) |
| `comic_pages.py` | `GET /comic-issues`, `/items/{id}/issues`, `/issues/{n}`, `/volumes/{slug}` |
| `item_detail.py` | `GET /items/{item_id}` |
| `list_routes.py` | `GET /lists`, `/lists/{slug}` |
| `routes.py` | `ROUTERS` and `install(app, deps)` only |

The older `comics.py`, `issues.py`, `lists.py`, `outputs.py`, `pick_for_me.py`,
`picks.py`, `queue.py`, `watched.py`, `next_cache.py` and `next_inputs.py` hold the builders
the handlers call. `comic_reads.py` holds the dated reads of `/comics` (the
`reads` row model, its query and grouping); `comics.py` imports it, never the
reverse.

## Rules

- Imports flow `deps`, `schemas` -> `shaping` -> route modules. Route modules
  never import each other; no cycles.
- Each route module has its own `router = new_router()`. `install` includes them
  flat, in order, with no parent router.
- Route order is the contract: OpenAPI path order and the fingerprint follow it.
  `item_detail` stays after `comic_pages` because `/items/{item_id}` was declared
  after the issues routes.
- No module over 800 lines.

## Tests

`tests/public_support.py` installs the router on a test app (`install_public`).
A handler reads a name from the module that imported it, so a test that patches
`datetime`, a loader, `_resolve_key`, `_run_dates` or `_last_played` uses
`patch_public(monkeypatch, name, value)`, which patches every public module that
holds the name. Patching `public.routes` does nothing.
