# closet/wardrobe

Garments, their photos, the laundry, the profile and the tag jobs. Split from the single `closet/routes.py` (#1114, epic #961) with no behaviour change; the feature's rules and history are in the package docstring (`__init__.py`) and `backend/CLAUDE.md`.

## Modules

| Module | Owns |
|---|---|
| `base.py` | Constants: status keys, limits, budgets, laundry keys, hand-save statuses. Imports nothing from the package. |
| `schemas.py` | Request bodies: `GarmentFields`, `ProductLink`, `ProductChoice`, `ProfileFields`. Imports `base` only. |
| `deps.py` | `ClosetDeps`, `get_deps`, `get_session`, `new_router()`. |
| `validation.py` | `clean` and `unprocessable`, shared by the garment and profile rules. |
| `wash.py` | Wash state, `dirty_from`, `derived_dirty`, `product_prices`. No route. |
| `uploads.py` | Media-type check, photo refusal, `convert_upload`, `add_garment_photo`. No route. |
| `garment_fields.py` | `apply_garment_fields` and its validators. No route. |
| `garment_out.py` | `garment_out`, the image URL and ETag, `found_garment`, `write_conflict`, `one_out`. No route. |
| `profile_rules.py` | `apply_profile_fields`, `profile_out`, `profile_page`, `load_profile`, `rank_images_enabled`. No route. |
| `tag_queue.py` | The tag queue queries, `tag_batch`, `run_tagging`, `write_tag_status`. No route. |
| `listing.py`, `laundry.py`, `garments.py`, `photos.py`, `profile.py`, `tagging.py`, `cutout_jobs.py` | Route modules, below. |

`closet/routes.py` holds `ROUTERS` (the order) and `install(app, deps)`.

## Dependency layers

`base`, `schemas`, `deps`, `validation` <- `wash`, `uploads`, `garment_fields`, `profile_rules`, `garment_out` <- `tag_queue` <- route modules <- `closet/routes.py`. The graph is acyclic and route modules never import each other.

## Route order

Route order is the contract: `/openapi.json` path order and the route fingerprint follow registration order. `closet/routes.ROUTERS` keeps the original order, and each module's routes are one contiguous run.

| Module | Routes |
|---|---|
| `listing.py` | GET /garments |
| `laundry.py` | POST/DELETE /garments/{id}/hamper, POST /laundry, POST /laundry/undo |
| `garments.py` | GET /garments/{id}, POST /garments, PATCH /garments/{id}, DELETE /garments/{id} |
| `photos.py` | POST /garments/photos, POST /garments/{id}/photo, POST and PATCH /garments/{id}/product, GET /garments/{id}/image |
| `profile.py` | GET and PATCH /profile, GET /status |
| `tagging.py` | POST /tag, POST /jobs/tag |
| `cutout_jobs.py` | GET /jobs/cutouts/pending, POST /jobs/cutouts/summary, GET /jobs/cutouts/{id}/photo, POST /jobs/cutouts/{id} |

## Rules

- `main.py` calls `install(app, ClosetDeps(...))` after `app.state.session_factory` is set. `get_deps` reads `app.state.closet_wardrobe` only.
- Build each route module's router with `deps.new_router()` and include the routers flat (`install` does). Nesting them under one parent leaves route paths relative, and the job-token gate in `core/auth.py` would reject `/api/closet/jobs/tag`.
- A new route goes in the module whose run it belongs to, at the end of that run; moving a route changes `/openapi.json`.
- No module over 800 lines; each opens with a docstring saying what it owns.
- Logger names are `closet.wardrobe.<module>`.
- A monkeypatch of a name another module imports (`owner_today`, `convert_upload`, `make_garment_image`, `resize_webp`, `read_capped`, `derived_dirty`) must land on every module that reads it.
- Do not drop a declared route dependency even if unused; it once changed a status code.
