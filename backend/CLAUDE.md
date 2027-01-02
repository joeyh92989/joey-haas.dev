# Backend conventions

Moved from the root CLAUDE.md. Rules for `backend/`; shared and deploy rules stay in the root file.

## Running the tests in parallel

CI runs `pytest -n 4` (pytest-xdist, `--dist load`) for `backend-tests`; a plain
`pytest` stays serial. Under xdist each worker has its own database, because every run
drops and rebuilds a schema: `tests/testdb.py` appends `_<worker>` (`_gw0`, `_gw1`...) to the
database name of whichever URL applies (the per-checkout `joeyhaas_test_...` name, CI's
`postgres`, or an explicit `TEST_DATABASE_URL`) and creates it when missing. Locally,
`pytest -n 3 --ignore=tests/test_migrations.py` works; the one-pytest-per-checkout rule holds
for the whole `-n` group (workers do not collide with each other, but a second pytest on the
same checkout still does). Keep `tests/test_migrations.py` out of `-n` runs: it replaces the
schema and runs alone in `backend-migrations`. Worker databases are not dropped for you;
`psql -l | grep joeyhaas_test` lists them.

## Slow external calls hold no transaction (#645)

A route that reads, then waits on HTTP or a model, calls `db.release_transaction(session)`
(a commit with nothing pending) first: Neon pins a connection per open transaction. The write
after the call starts a new transaction, so it must re-read or lock what it depends on
(`_replace_pending` and `import_links` do; `_create` leans on `ux_items_external`). With `expire_on_commit=False`, objects loaded before the release keep stale attributes even under `FOR UPDATE` unless re-selected with `populate_existing=True` (as `comics.routes._refresh_followed` does, with `with_for_update=True` plus `populate_existing=True`).
A global guard backs the rule (#1100, `tests/transaction_guard_support.py`, armed by an autouse fixture in `tests/conftest.py`): any test in which an app-created session is `in_transaction()` while `httpx2.AsyncClient.send` or a `complete_json` coroutine (real or fake) runs in that task or a child of it fails, naming the call and where the session was made, even if the route swallowed the error. A fake that replaces some other whole layer can call `check_no_open_transaction(name)`. The main fakes that replace a source or client layer (Comic Vine, items sources, Open Library, link stores, image fetchers, photo decodes) call `check_no_open_transaction` too, so all 19 release sites are covered; a new fake of that kind must do the same. Opt out a unit test with `@pytest.mark.allow_open_transaction` and a comment saying why.
`tests/test_no_transaction_across_slow_calls.py` shows the probe; `..._942.py` adds the item refresh and enrichment, comic refresh (no row lock across Comic Vine), opinion job, photo decodes, seed images and the catalogue refreshes. The six long jobs (`items.refresh_metadata_bulk`, `intake/seed_import.fetch_pending`, and in `physical_routes.py` `refresh_store`, `refresh_editions`, plus `physical_sources/resolve.resolve_batch` and `switch1_ingest.ingest_switch1`) take the router's session factory and open a short session per read or write phase; none calls `release_transaction`. `guarded(factory, source, work)` takes no session. `fill_games` still takes a session and commits before each request. A new long job should follow the same shape: factory in, one short session per phase, none open across the outbound call. A route that decodes an upload releases first and re-locks its row after. `closet.today.plan.make_plan` reads the
`rank.images` setting before its commit and `store`, `_record_wore`, `pin_plan`, `swap_plan` and
`_set_override` (in `closet/today/`) lock and re-read the plan row with `populate_existing=True`. `PUT` / `DELETE /days/{day}`
take `wore_lock(day)` then `job_lock` (409 when busy, checked before and after the wait) before any
query (#1027); nothing waits on `wore_lock` while holding `job_lock`. `wore_lock` is refcounted: a
day's lock is dropped only when nobody holds or waits for it.

## Router DI convention (ADR 0012, #1107)

`app.state.session_factory` is set once (`main.py`, and by hand in every test app); `core.deps.get_session` reads it. A router gets a `Deps` dataclass only for extras (provider factory, lock, clock, per-app caches), never for the session factory. It exposes a module-level `router`, a `get_deps` built on `core.deps.state_of(request, name, installer)` (a missing attribute raises an error naming the `install` call), and `install(app, deps)`, called once per app. `closet/review_routes.py` is the model. Its `opinion_job` takes the factory and uses three phases under the job lock: a short session to read, no session for the model call, a new session to write (no `release_transaction`).

A router that needs nothing but the session (`shelf/journal_routes.py`, `shelf/lists.py`, `submissions_admin.py`, `closet/insights_routes.py`, #1109) has no `Deps` and no `install`: a module-level `router` whose handlers take `Depends(core.deps.get_session)`, wired in `main.py` with `app.include_router(<module>.router)`. A test app sets `app.state.session_factory = factory` and includes the module's `router`.

`shelf/items_routes.py` (`ItemsDeps`: the source registry and `on_visibility_change`; `items_routes.install(app, deps)`, #1115) follows the `Deps` pattern; `shelf/picker_routes.py`, `closet/looks_routes.py` and `closet/trips_routes.py` are session-only (`app.include_router(<module>.router)`). `closet/fitcheck_routes.py` (`FitcheckDeps`: the provider factory, resolver and store; the `running` counter is per install) follows the `Deps` pattern.

`submissions.py` (`SubmissionsDeps`, #1110) and `analytics/routes.py` (`AnalyticsDeps`) follow the `Deps` pattern. Their per-app state (the daily caps, the token signer, the recent request ids, the shared `SummaryCache`, the rollup lock) lives on the `Deps` instance, so two apps in one process do not share it. `submissions.install(app, deps)` includes the public router. `analytics.routes.install(app, deps)` includes the admin router only; `site_stats_router` and `track_router` read the same deps and `main.py` includes them in its public block, which keeps the `/openapi.json` path order. `main.py` keeps `summary_cache = analytics_deps.cache` for `shelf/items_routes.py`'s `on_visibility_change`.

The Today routes (`closet/today/`, #1113) are a package, split from the old `closet/today_routes.py` with no behaviour change. `routes.py` owns `install(app, deps)`, which sets `app.state.closet_today` and includes the route modules' routers in order; `deps.py` holds `TodayDeps` (`provider_factory`, `judgement_factory`, the job `lock`, `today`, and `wore_locks` / `wore_users` per instance), `get_deps` (reads `app.state.closet_today` through `state_of`), `get_session` and `new_router()`. The bridge `create_closet_today_router`, `TodayDeps.factory` and the `request.state` binding are gone: `make_plan(deps, session, ...)`, `make_week`, `follow_on` and the rest are module functions that take deps. Layers, each module opening with what it owns: `base`, `schemas`, `deps` (import nothing from the package, except `schemas` -> `base`) <- `reading` <- `plan`, `facts` <- `week`, `queue` <- the route modules (`today`, `plans`, `feedback`, `overrides`, `match`, `wore`, `jobs`); route modules never import each other, and no module is over 800 lines. Route order is the contract: `/openapi.json` path order and the route fingerprint follow registration order, so `routes.ROUTERS` keeps the original order (today, plans, feedback, overrides, match, wore, jobs), each module's routes stay contiguous, and a new route goes in the module whose run it belongs to. Every route module builds its router with `deps.new_router()` (prefix `/api/closet`, tag, `require_admin`) and `install` includes each one flat: nesting them under one parent router leaves each route's `.path` relative (`/jobs/plan`), and the job-token gate (`core/auth.py` `JOB_ROUTES`) matches the full template, so the nightly jobs would answer 401. A test installs the router with `tests/closet_today_support.py`: `today_deps(...)` builds `TodayDeps`, `install_today(app, factory, **kw)` sets `app.state.session_factory`, installs and returns the deps. A monkeypatch of a name another Today module imports (`load_pieces`, `feedback_in_force`, `require_active`, `resize_webp`) lands on each module that reads it, not the one that defines it (`patch_readers` in `tests/test_closet_backend_sweep.py`). Logger names are `closet.today.<module>`. The one OpenAPI component key that changed is `closet__today_routes__SwapIn` -> `closet__today__schemas__SwapIn` (nothing consumes it).

The Closet's wardrobe routes (`closet/wardrobe/`, #1114) are a package, split from the old `closet/routes.py` (a `create_closet_router(factory, provider_factory, lock)` closure) with no behaviour change. `closet/routes.py` is `ROUTERS` and `install(app, deps)`, which sets `app.state.closet_wardrobe` and includes the routers flat, in order; `wardrobe/deps.py` holds `ClosetDeps` (`provider_factory`, the tag job `lock`), `get_deps`, `get_session` (reads `app.state.session_factory`) and `new_router()`. `tag_batch` and `run_tagging` take the provider factory as an argument. Layers: `base`, `schemas`, `deps`, `validation` <- `wash`, `uploads`, `garment_fields`, `profile_rules`, `garment_out` <- `tag_queue` <- the route modules (`listing`, `laundry`, `garments`, `photos`, `profile`, `tagging`); route modules never import each other, no module is over 800 lines, and route order is the contract (see Today above). Logger names are `closet.wardrobe.<module>`. A monkeypatch of a name another wardrobe module imports (`owner_today`, `convert_upload`, `make_garment_image`, `resize_webp`, `read_capped`, `derived_dirty`) lands on each module that reads it. No OpenAPI key changed.

The public routes (`public/`, #1117) are a package, lifted from the `create_public_router(factory)` closure and split from the old `public.py` with no behaviour change; the nine `public_*.py` modules moved in as `public/comics.py`, `issues.py`, `lists.py`, `next_cache.py`, `next_inputs.py`, `outputs.py`, `pick_for_me.py`, `picks.py` and `watched.py`. `public/routes.py` is `ROUTERS` and `install(app, PublicDeps())`, which sets `app.state.public` (the `next_cache` and `pick_cache`, one pair per app) and includes the five route modules flat, in order (`collection`, `feeds`, `comic_pages`, `item_detail`, `list_routes`); each builds its router with `deps.new_router()` (prefix `/api/public`, no `require_admin`: the gate is the data). Route order is the contract. A test installs it with `tests/public_support.py` (`install_public`); a monkeypatch of a name several public modules read (`datetime`, a loader, `_resolve_key`, `_run_dates`, `_last_played`) goes through `patch_public(monkeypatch, name, value)`. `OWNER_TZ` is imported from `core.clocks`. No OpenAPI key changed. See `public/README.md`.

## Item slugs (readable URLs, #479)

`items.slug` (migration `0029`, nullable, partial unique index `ux_items_slug`) is the
item page's URL key: `/shelf/catherine-full-body/`. `item_slugs.py` holds the generator
(`slugify`, `unique_slug`, `backfill`) and imports nothing from the app, because the
migration uses it. Rules: lowercase ASCII, hyphens, at most 80 characters, the item type
when the title has nothing usable, `-<first 6 hex of the id>` on a collision, a reserved
page name (`games`, `next`, `year`...) or a UUID-shaped slug. **Set once at insert and
never changed by a retitle** (shared links). Every ORM `Item(...)` insert gets one from the
`before_insert` listener at the foot of `shelf/models.py` (re-exported from `models`); the bulk import (`shelf.commit.commit_items`,
a Core `pg_insert`) calls `_new_slug` itself. `test_item_slugs.py` fails if another Core
insert of `Item` appears. The public reads under `/api/public/items/{key}` (item, `/issues`,
`/issues/{n}`, `/volumes/{slug}`) take a slug or a UUID (`public.shaping._resolve_key`); rows that
link to an item carry `item_slug` (`slug`, `series_slug`, `title_slug` on the item and
issue pages). `analytics/domain.py` counts slug paths and `public_path_filter` keeps a slug page
only while its item is public, and a comic part, year or month page only when that page exists
(`analytics/README.md`). Admin routes stay keyed by id.

**Item deletes go through the ORM (#1153).** `models.py`'s `Item` `before_delete` hook makes the linked watch title private when the item is private, before the DB's `ON DELETE SET NULL` unlinks it; a Core `delete(Item)` would skip it, so `test_item_slugs.py` fails on one. New watch titles are private (`WatchTitle.is_public` mapper default false; the column's server default stays true).

**Flush order:** SQLAlchemy flushes unrelated mappers (no `relationship()`) in `module.Class` order, so `shelf.models.Item` sorts after `models.PickEvent`, `Playthrough`, `PlaySession` and the like. Code that adds an Item and a row with an FK to it must `await session.flush()` after the Item (tests: flush items first).

## ISBN lookup, test login

- **ISBN lookup (story #336).** `sources/openlibrary.py` (Open Library,
  keyless, not a registry adapter) and `intake/isbn_route.py`
  (`GET /api/intake/isbn/{isbn}`); read `sources/README.md` ("Open Library") and
  `intake/README.md` ("ISBN lookup") first. Rules when editing: validate the
  ISBN (`normalize_isbn`) before any request; a lookup failure is a 200
  `found: false` with a `reason`, never a 500 and never a block on saving;
  the cover is linked, never copied; an `isbn` on a typed book
  (`payload.books[]`) is checked in `comic_books.typed_books` (422 at the
  entry) and written to `comic_volumes.isbn` by `volume_plan.write_volume`;
  no model call, no migration.
- `POST /api/auth/test-login` (`backend/e2e_login.py`) is mounted only with
  `E2E_TEST_LOGIN=1` on an http://localhost `FRONTEND_URL` (config refuses to
  boot otherwise), is never set on Render, and `smoke.sh` checks it answers
  404. The admin suite runs against its own `joeyhaas_e2e` database, never the
  pytest one. CI covers one page per dynamic shelf route from
  `frontend/e2e/fixtures/` (synthetic; keep in step with `fetch-snapshot.mjs`
  and the issue/volume endpoints).

## Closet

- **Sandbox answers file (#1298).** `frontend/src/content/closet-sandbox.json` is generated by
  `closet/sandbox.py` from the real rules over an invented wardrobe. After any change to a closet
  rule or that wardrobe, run `./.venv/bin/python scripts/record_closet_sandbox.py` and commit the
  result (`tests/test_closet_sandbox.py` fails otherwise). Never edit it by hand.
- **Week planner snapshot (#982).** `make_week` calls `closet.snapshot.load_snapshot`
  once (8 statements: profile, garments, wears, feedback, hours, outfits, overrides, plan
  rows) and plans every day from the `ClosetSnapshot`; a 7-day re-plan went from 122
  statements to 22. `make_plan`, `follow_on`, `_projection_before`, `_later_pinned_tops`,
  `_body_day` and `names_inactive` take an optional `snapshot`; without one each runs
  today's per-call queries, so single-day routes are unchanged. The snapshot is the run's
  view: a wear or feedback another request writes mid-run is not seen by later days of
  that run, but plan rows are kept current (`set_plan` / `drop_plan` after every write).
  A day or range outside what was loaded raises `ValueError`. `store()` upserts with
  `RETURNING` and returns the stored row, or None when nothing was written (`auto` skipped
  a pinned or worn row, or `skip_worn` found the row worn, at its locked read or in the
  upsert's conflict `WHERE`). `make_week` re-reads a row `FOR UPDATE` before any write
  that is not `store` and skips it when the row went worn or changed; a day worn or
  changed after the snapshot is reported as it now is and counted for later days.
  `make_week(used=…)` hands back the snapshot's profile, which `_plan_week` ranks and
  weather-checks with. Parity with the per-day loaders is pinned by
  `tests/test_closet_snapshot.py`; the module is data access, not on the purity list.
- **Saved looks (#835).** `closet/looks_routes.py` (CRUD: `GET`/`POST /looks`, `GET`/`PATCH`/
  `DELETE /looks/{id}`; the module-level `looks_routes.router`) and `closet/looks_schemas.py`
  (loose write bodies so every refusal is a plain-message 422) over `Look` and `LookGarment`
  (migration 0044; one piece per slot, a hard garment delete cascades the slot). Reads take a
  constant number of statements. A look piece is `available` when active and still in its
  slot's category; the look is `available` when all pieces are and top, bottom and shoes are
  present. `in_wash` (hamper or `derived_dirty`) is shown, never blocking. `POST/PATCH` read
  the chosen garments `FOR SHARE ORDER BY id`; `PATCH`/`DELETE` read the look `FOR UPDATE`;
  an `IntegrityError` at commit is a 422 "A piece of that look is gone". **Apply** is
  `POST /plans/{day}/look {look_id}` in `closet/today/plans.py` beside `swap_plan` (same
  `job_lock`, day window, 404/409). Lock order: plan row `FOR UPDATE`, then the look
  `FOR UPDATE`, then its garments `FOR SHARE ORDER BY id`. 422s name the slot: a lost core
  slot, not active, changed category, turned down for that day, in the wash (the plan's own
  lock piece is exempt from the last two, no other piece is). It replaces the lead, clears
  `alternatives` (a stale one would unpin the day), drops `shared_top`/`short`/`relaxed`/
  `footnote`/`model_note`, clears the lock when its piece is not in the look, pins the day,
  sets `look.last_applied_on`, and runs `follow_on`. `lead.look_id` is a hint: `swap_plan`
  pops it when a piece changes and swapping back does not restore it, and it can dangle after
  the look is deleted; consumers must tolerate both. A look's occasion and bike are tags, not limits.
  **In the ranking prompt (#837):** `closet.looks_routes.liked_looks(session, occasion, excluded)` hands
  `closet.rank.build_prompt(looks=…)` the garment names of up to `closet.rank.LOOKS_CAP` (3) looks tagged
  with the request's occasion (untagged looks match none; bike ignored), `last_applied_on` desc nulls last,
  then `created_at` desc. A look with any inactive, re-categorised or turned-down piece (`excluded` also covers tops reserved for later pinned days; a locked piece is not
  counted as turned down) is left out whole
  and does not use up the cap. Read with the other pre-model reads in `make_plan`, only when the model is
  called; no extra model call. The week call's prompt does not carry looks.
- **Plan writers vs a concurrent Wore this (#1123).** Wore this marks today's row worn
  under `wore_lock(day)`, not `job_lock`, so every other writer of a plan row either holds
  the row `FOR UPDATE` (swap, pin and apply-a-look do) or uses `store(skip_worn=True)`: the week planner, `follow_on`
  (with or without a snapshot; its pin notes go through `_rewrite`, which re-reads the row
  locked), and `GET /today`'s unpin path (which also deletes a stale row only with a
  state guard and serves the row a wore left). The queue drain reads each row
  `FOR UPDATE` before and after its model call and rolls back on every early `continue`.
  `_weather_check` holds the row `FOR UPDATE` and reads it again before it writes a note, and
  skips a worn one: it can meet a wore only when the job runs across midnight. `PATCH /profile` takes no lock: it
  writes no plan row, and every reader acts on one read of the pattern.
- **Backfill and undo a past wear (#833).** `POST /wore` takes an optional `day` (today
  unless named; 422 after today or before today - 14, before any lock, one `today()` per
  request). Today keeps the old path: `require_active`, `wore_lock`, no `job_lock`, no
  `follow_on`, `moved: []`. A past day checks only that each garment exists and has a
  category (any status), takes `wore_lock(day)` then `job_lock` without waiting (409
  "Planning is already running", re-checked inside `wore_lock`), and runs `follow_on` from the
  worn day (an in-memory `ProjectedDay`) through `today + 14` (always past the planning week's end); the
  answer is `{worn, moved}`. `DELETE /wore/{day}` (same window, 204, `response_model=None`)
  takes `wore_lock(day)` only: it deletes the day's outfits and wears and returns worn plan
  rows to `projected` with a new body without `worn_garments` (a template row whose queue is
  `none` goes back to `waiting`). No `follow_on`, so an undo never 409s; a pin note a backfill
  wrote can linger until the next `follow_on` or week job. A stale (laundry) day that repeats
  a backfilled piece is left alone, as `follow_on` always does.
- **Review's flags are data; the model only comments.** The cull is
  `closet.domain.flags_for` / `closet.domain.deck` (pure): unworn, condition, rare,
  duplicate, and out of season only while a season turn is open, each
  with the sentence the card shows. `closet/opinion.py` (pure, in
  `test_physical_imports.py`'s purity list) is a second pass over the deck:
  the model answers with card numbers, so an opinion attaches only to a
  piece already flagged and never adds one. It is shown last, labelled
  "Opinion:". A failed Sunday run keeps last week's `opinion.batch` and
  writes the reason to `opinion.last_run` (the Jobs page's Closet opinions
  row reads it through `GET /api/closet/status`).
- **Sale price (#1343, migration `0053`):** `POST /garments/{id}/sold` takes an optional
  `sold_price`, kept on that sale's `garment_decisions` row (Undo drops both) and repeated in the
  answer. `GET /review` lists every `listed` garment, categorised or not. A hand save that brings
  a `gone` garment back writes a `kept` decision.
- **Current sale (#1344, #1345, `closet/sales.py`):** a `gone` garment's latest decision
  (`decided_on`, `created_at`, `id`, all descending) when it is `sold`. Every reader takes the
  rule from `sales.standing`. `GET` and `PATCH /garments/{id}/sale` read and correct its price
  (`{decided_on, sold_price}`; 404 with no current sale). `PATCH` requires the `sold_price` key
  (`null` clears it), shares Mark sold's limits and locks the garment row first. The "Sold or
  donated" tile counts garments, not rows: `gone`, latest decision `sold` or `donated`, dated
  this year.
- **Review writes go through `closet/review_routes.py`**: one
  `garment_decisions` row per outcome, and one level of undo under
  `closet_settings["review.undo"]` that puts back exactly what the last
  write changed. A stale token gets a 409 whose `detail` the page shows
  itself, because `errorMessage` words every 409 as the catalogue lock.
  Dismissing the season-turn banner closes the turn on the server, and with
  it the out-of-season flags; One by one and Skip are client-only.
- **The Closet badge is the review count** (`tiles.flagged`), loaded by
  `AdminLayout` on sign-in and again on the way into `/admin/closet*`
  (a nightly opinion or a season turn changes it), and kept current by the
  Review page invalidating the matching query key; Home's Closet card shows To review
  and Untagged.
- **A garment can be a real product (epic #392).** `garments.color_name` is
  the store's own wording, verbatim; `primary_color` stays the plain colour
  family that filters and `closet.domain.duplicate_clusters` key on, derived from
  the store name by `closet.colors.colour_family` (pure keyword table, no
  model; no match leaves it empty and Check asks). `color_source`
  (`vendor`, `manual`, `model`) says who set the colour: a hand edit sets
  `manual` only when the colour actually changed, and the tag job keeps a
  vendor or manual colour, hexes, a set brand and a vendor name while it
  still fills warmth, formality and seasons. `garment_products` is one row per
  garment (source, url, order reference, item number, title, price, a JSONB
  snapshot of the parsed product, `fetched_at`); `size` is per garment and
  wins over the profile size on the Sell checklist.
- **Formality and graphic re-tag** (#548, #550): `garments.tag_scale` is the formality scale a
  piece was tagged on; `closet.tag.SCALE_VERSION` is the current one. To start a
  re-tag after changing the formality anchors in `closet.tag.INSTRUCTIONS`, raise
  `SCALE_VERSION`: the nightly tag job (never Tag now), once nothing is untagged,
  re-tags `formality` and `graphic` (scale 3; graphic on tops only) on
  `tag_source = model`, `active`/`packed` pieces below it. A top whose graphic
  comes back unusable is struck, not marked done. Progress is `retagged` /
  `retag_remaining` in `tag.last_run`. A fill queue (#549) runs before it:
  `manual` pieces missing warmth or formality, and `manual` tops with a NULL
  `graphic`, get just those (COALESCE, `tag_source` stays `manual`); progress
  is `filled` / `fill_remaining`. `closet.domain.score` takes `WEIGHTS["graphic"]`
  (4.0) off a graphic top for the office only; `is_tagged` ignores graphic.
- **Piece feedback** (#551, `garment_feedback`, migration `0033`): the owner turns a
  piece down for a day (`not_today`, `too_cold`, `too_warm`: that day, every occasion)
  or for an occasion until removed (`never_for_occasion`). The day is the owner's
  (`owner_today()`) unless the body names one. `closet.today.reading.feedback_in_force`
  reads the rows; `make_plan` (so `POST /plan`, the nightly job and Match this) and
  `GET /candidates` pass them as `Request.excluded`, which `slot_pool` drops outside the
  relaxation loop (never relaxed, `slot_fallback` included). **A lock wins**: a locked
  piece stays, and the prompt does not call it turned down. Adding feedback rewrites no
  stored plan; the client re-plans. The ranking prompt gets "Turned down for this day:
  name (too warm); never for office: name." (`closet.rank.turned_down_line`, at most 8,
  newest first). `GET /garments` adds `temperature_flags` (too cold / too warm counts
  over 60 days) for the Closet page's "Check warmth" button; no tag is ever edited by
  feedback. A stored plan naming a piece turned down for its day and occasion (the lock
  excepted) is stale and re-planned on the next `GET /today` (`stored_only` answers no
  plan, as for an inactive piece). Feedback on a non-active piece is hidden from
  `GET /feedback` and the flags, and returns when the piece is active again. `GET /feedback`
  rows also carry `name`, `slot`, `primary_color` and `primary_hex` (`FeedbackRowOut`) for the
  never-rules panel on Today. POST takes a `day` of today to 14 days ahead (`OVERRIDE_DAYS_AHEAD`). Outfit-level Not
  this (`outfits.not_this`) is unchanged.
- **Laundry routes** (#830, `closet/wardrobe/laundry.py`, admin-only, none a job route). `POST` / `DELETE
  /garments/{id}/hamper` set (keeps an earlier time) and clear `in_hamper_since`; 404 unknown,
  409 unless the piece is `active` or `packed`. `POST /laundry` locks the hamper rows, clears
  them, sets `last_washed_on` to `owner_today()` (a module global of each wardrobe module that reads it, read at call time; Today and
  Review take `today` through their router factories) and answers `{ids, washed_on, token}`;
  only active and packed pieces are washed; an empty hamper changes nothing and answers `token: null` (no Undo to offer). Both routes take
  one advisory lock first, then garments by id, so they cannot deadlock.
  Undo is server-side like Review's: the
  run stores `closet_settings["laundry.undo"]` (`washed_on` plus each piece's old two columns),
  and `POST /laundry/undo {ids, token}` (a token that is not the current record's is 409) restores the named ids that still read as the run left them
  (not back in the hamper, not washed again), answers `{restored, skipped}`, then clears the
  record; no record is 409. `GarmentOut` carries both columns (read-only: PATCH ignores them)
  and `counts.in_hamper` counts active and packed pieces in the hamper.
  **Thresholds (#832, migration `0039`):** `closet_profile.wears_before_wash` (JSONB keyed by
  category, default `{}`; `GET`/`PATCH /profile` validate known categories and whole numbers
  1..30, null drops a key, a missing key is no threshold). Dirty is **derived at read time and
  never stored**: `closet.wardrobe.wash.derived_dirty(session, rows)` (one profile read, one grouped
  `wears` query) answers the active or packed pieces whose wears dated strictly after
  `last_washed_on` (all wears while it is NULL; a wear on the wash day counts as washed) have
  reached the category's threshold. A derived piece counts as in the hamper wherever the
  explicit flag does: `load_pieces` (the `laundry` RULES row), `names_in_hamper` (Week/Today
  `stale: "laundry"` and the unpin), the swap refusal, `counts.in_hamper` and
  `GarmentOut.in_hamper` and `wears_since_wash` (read-only: explicit or derived; the count is null without a threshold; `in_hamper_since` stays the explicit
  stamp). `POST /laundry` finds the derived pieces, locks them with the explicit ones by id
  (advisory lock first), re-checks, and washes them all; their Undo record holds a null
  `in_hamper_since`. `DELETE /garments/{id}/hamper` on a derived piece also sets
  `last_washed_on` to `owner_today()` (it would read dirty again otherwise); a piece that is
  clean without the flag keeps its `last_washed_on`.
- **Price paid** (#838, migration `0040`, additive): `garments.paid` Numeric(8,2) NULL and
  `ix_wears_worn_on` on `wears(worn_on)` (for the insights queries, #810). The effective price
  of a piece is `paid`, else the linked product's price (`garment_products.price`, unchanged),
  else unpriced. `GarmentFields` takes `paid` (0 to 999999.99, two decimals, null clears;
  422 otherwise) and `GarmentOut` carries `paid` and `product_price`, both decimal strings
  ("12.50") or null. `closet.wardrobe.wash.product_prices(session, ids)` loads the product prices in
  one query; `GET /garments`, `_one_out` and `GET /review` use it, so the other
  `garment_out` callers (create, upload, Today) leave `product_price` null. Both fields are
  admin-only: no public serializer carries them.
- **Fit check** (#842, `closet/fitcheck_routes.py`, `closet/fitcheck_schemas.py`): admin-only
  `POST /api/closet/fit-check {url, colour?}`, "does this go with what I own", writes nothing
  (no garment, product, intake entry or plan). 503 before any network call when the
  `FitcheckDeps.provider_factory` is unset or it raises `LLMError`; 422 for a bad body (`url` stripped, 1..2000
  chars; `colour` 1..200) or a `colour` that is not an `external_id` of the product. Everything
  else is a 200 with a `state`: `read`, `refused` (the resolver gave no product; `message` is
  its sentence with the intake tail cut) or `no_photo` (no image for the colour, fetch or decode
  failed, the tag call failed or was unusable, or the tag left warmth or formality null: never
  guessed). The provider is built first, `release_transaction` runs before `resolve`,
  `fetch_image` (the guard above) and the one-photo `closet.tag` call, and the closet is read
  only after, ending in an empty `session.commit()` (probe in
  `test_no_transaction_across_slow_calls.py`). The store's title and colour name win over
  the model's (`store_piece`; the family from `closet.colors.colour_family` when it maps).
  The weather is a typed dry read in the middle of the piece's warmth band (`BAND_MIDDLE`),
  and the day is a neutral one: hamper pieces count, `repeat_top_days=0`, no recent outfits,
  only standing `never_for_occasion` feedback excludes (`standing_never`). Occasions are the
  week's, most frequent first, kept when `closet.domain.fits_occasion`, at most 3 (none: `fits`
  `[]` and a message). Per occasion, `pairs` is the uncapped `closet.domain.slot_pool` size (with
  its relax steps) for each core slot but the piece's own, never a product of pool sizes;
  `outfits` (up to 3, from `closet.domain.candidates` and `closet.domain.template`) is `[]` when any slot
  pairs with 0 and drops any outfit missing a core slot; the reason is "Built around the
  <name>." `closet/today_routes.py` (now `closet/today/`) is untouched: its module-level helpers (`load_pieces`,
  `_transient`, `_outfit_out`, `TRANSIENT_ID`) are imported as they are, and since its
  `make_plan` takes a `TodayDeps` (a model call is not wanted here) the rule-only plan is assembled here from `closet/domain.py`.
  Load limits: at most `MAX_IN_FLIGHT` (2) fit-checks run per router, a third is a 429
  ("A fit check is already running; try again in a moment") checked before any network
  call; the photo decode runs behind a module-level `Semaphore(1)` (one at a time); the
  store's photo above `REMOTE_MAX_PIXELS` (16 MP, `make_thumbnail(max_pixels=)`) is refused
  from its header and is `no_photo`. `photo` (required, nullable) is the photo it read: the 400px
  thumbnail shrunk with `closet.images.resize_webp` to `FIT_PHOTO_EDGE` (240px), sent as a
  `data:image/webp;base64,` URL only when at most `FIT_PHOTO_MAX_BYTES` (24,000; else null and an
  info log), because the policy's `img-src` (report-only today) allows `data:` but not store hosts. It is set on `read`
  and on a `no_photo` whose decode worked (tag failed); null on `refused`, fetch or decode
  failure, no colour or no image. User-facing wording is American ("color"); code names keep
  `colour`. A fetch failure is the fixed fragment "the store's photo
  could not be fetched" (the original text and host are logged); a `refused` message is the
  resolver's sentence about the owner's own link, kept as it is.
  Overlap and gap (#843), both `null` on `refused` and `no_photo`. `overlap`: the active pieces
  `load_pieces` already loaded (hamper ones count: owned is owned) whose
  `closet.domain.duplicate_key(category, primary_color, formality)` equals the transient piece's (the
  key the cull's `duplicate_clusters` shares: colour stripped and lower-cased, None when any part
  is missing, so no colour is `{key: null, count: 0, warn: false, pieces: []}`, never a guess);
  the answer's `key` is built from the tuple ("navy", not "Navy"); `warn` from `OVERLAP_WARN`
  (2) owned, lower than the cull's `DUPLICATE_MAX`; pieces ordered
  `(-wears_30, -last_worn, name.lower(), id)`, no extra query. `gap`: one
  `read_gaps(session, day, limit=None, profile=profile)` (the Gap Finder query, every group not
  the top 10, the route's own `day` and loaded profile, made before the final `commit()`).
  `gap_bands(slot, warmth)` sweeps every morning low -20..110 with high = low + each whole-degree
  Denver `closet.domain.NORMALS` daily swing (`GAP_SWINGS`, 26..31: a gap row is keyed by its low, and
  `top` / `bottom` read the high / the average), and keeps the `band_for` bands where the picker
  asks for the slot (`closet.domain.layer_slots` for `outer` / `mid`) at that warmth
  (`closet.domain.targets`); `accessory` is `[]` (no gap names it); a light outer (warmth 1-3) is never asked for, so it answers no gap.
  Bands come coldest first (under 35, 35-49, 50-61, 62+). If the gap read raises, the route
  logs a warning and answers `gap: null`; the rest of the answer and the commit stand. A row
  matches when its slot is the piece's category, its band is one of
  those and `count >= GAP_RECURRING` (2). `fills` per match is `closet.domain.fits_occasion(piece,
  row.occasion)` (an override or a fourth weekly occasion judged on its own) and the piece not
  `closet.domain.clearly_out_of_season` at the band's warmest low (shorts and linen in a cold band); the top-level
  `fills` is any match's. `top_stage` is the insights shape or null (no rule cut anything).
  Matches are ordered by count desc, occasion, band.
- **Trip capsule solver** (#845, #1290, `closet/trip.py`, pure, in `PURE_MODULES`):
  `plan_trip(pieces, days, laundry_every=None, pack_light=False)` returns a `TripPlan` (capsule of
  `CapsuleItem`s, a `DayPlan` per day, and `gaps` as `(day, slot)` pairs). Inputs
  are neutral (D4): each piece loses `last_worn`, `wears_30` and `in_hamper`, transient pieces
  are dropped, and each day is a `Request` with repeat rules off plus a typed `WeatherRead`, so
  home history cannot change a trip. Pools come from `closet.domain.slot_pool` and are ranked as
  `candidates` ranks them (a test pins the parity). The cover slots pass `min_pool=1` (#1143): a
  strict pool is used as is and only an empty one relaxes, only until it holds a piece (the first
  relax step that adds one), so a piece cannot win a day it fits only after relaxation; tops keep
  relax-to-`MIN_POOL`. Shoes and outer are greedy set cover (most uncovered days, then tagged,
  then higher summed score over them, `name.lower()`, id) and may repeat every day.
  **By default the outfits vary:** a mid or bottom is worn on at most `MID_DAY_LIMIT` /
  `BOTTOM_DAY_LIMIT` (2) days (a day-to-piece matching with a capacity per piece, preferring a
  packed piece), then an arranging pass keeps the same pair off consecutive days (in a slot whose
  limit is already broken it may go up to that slot's highest count); a top is worn
  `TOP_WEAR_LIMIT` (2) times between washes (`laundry_every` washes it that many days after its
  last wear). Tops are chosen over the whole trip: fewest wears past the limit, then fewest of an
  unsuitable top (graphic, out of season, or shorts/linen on a cold day), then day-by-day
  preference (exact when no wash falls in the trip, else a search bounded by
  `TOP_SEARCH_BUDGET`). A limit never leaves a day undressed;
  `missed_limits(worn, laundry_every)` names the ones broken. **`pack_light`** takes the fewest
  pieces instead: bottom and mid are set cover too, and tops go one unworn per day, reused once
  washed or when none is left. A slot no piece fills on a day is a named gap; other days still
  plan. `day_pool(pieces, day, slot)` is one day's ranked pool for a slot (what a swap may choose
  from; `ValueError` for a slot the day lacks). **Weather** (#1291): `TripDay.wet` and `snow`
  (default false) go into the typed `WeatherRead`; rain changes no pick. Shoe and outer pools reach past the
  strict rules (`_slot_ranked`, so planner, `day_pool`, swap and `kept_swaps` agree): a snow day's
  shoe pool with no boot adds boots by `slot_pool(<boots>, min_pool=1)`, and candidates (the boots
  on a snow day with any) holding nothing warm enough add the warm ones the same way; the steps
  join the day's `relaxed`, and a piece relaxing cannot admit stays out. Then, in the planner only (not
  `day_pool`, so a swap still offers the whole pool), a snow day's shoe pool narrows to boots
  ("boot" in name or subtype) when it holds one, then shoe and outer pools narrow to pieces with a
  known warmth less than `SHOE_COLD_STEPS` (2) / `OUTER_COLD_STEPS` (1) below the day's target when
  any has. `too_cold(day, {slot: warmth})` names the shoes or outer slots that still fall short
  (no warmth, or a slot the day lacks, never warns). Deterministic, writes nothing, never touches
  `make_plan`, the stores or `garments.status`.
- **Saved trips** (#846, `closet/trips_routes.py`, `closet/trips_schemas.py`, migration 0046
  `closet_trips`, no FKs): admin-only `/api/closet/trips` (list, create, get, patch, delete),
  `POST /{id}/plan`, `PUT /{id}/swaps`, `GET /{id}/pool?day=&slot=` (#847: the ranked `day_pool` the swap
  validates against, `[{id, name, image, primary_hex, available}]`), `PUT /{id}/checked`; bodies are loose, every refusal a plain
  422. Stored JSON holds ids only: `plan` `{laundry_every, pack_light, days[{day, occasion, low, high,
  wet?, snow?, outfit{slot:id}, relaxed, gaps}], capsule}`, `swaps` `{iso_day:{slot:id}}`, `checked` `[id]`;
  names, photos and the packing list (effective outfits, swaps applied, grouped by slot) are built
  at read, and a hard-deleted garment reads `available: false`. Plan and re-plan are one call; a
  re-plan keeps swaps still in that day's `day_pool` and ticks still on the packing list, and drops
  the rest. `stale` is true when the plan was made from other days, `laundry_every` or
  `pack_light`. **Weather and laundry** (#1291, no migration): a `days` entry takes optional
  booleans `wet` and `snow` (else 422; absent is false), stored on `days` and plan days only when
  true, so an older trip is not stale; read `days` and `day_plans` always carry both. Computed at
  read from the current garments, never stored: `day_plans[].cold` (`too_cold` on the effective
  outfit) and `packing[].items[].needs_washing` (in `LAUNDRY_STATUSES` with `in_hamper_since` set or
  `derived_dirty`, one
  call per `read_trips`; a missing piece is false; the planner still ignores the hamper). **Pack light** (#1290, no migration): a boolean on create and patch (else 422; a
  patch that omits it keeps it), stored as `"pack_light": true` on each `days` entry only when on
  (`DAY_KEYS` hides it from the read and the stale comparison). `TripSummary` carries `pack_light`;
  `TripOut` carries `missed` `[{slot, limit}]` (mid, top, bottom), computed at read from the
  effective outfits and the plan's laundry interval. A plan without the key predates the limits:
  not stale while the trip is off, `missed` empty, and a re-plan gives it the variety behaviour. A tick on a
  swapped-out piece stays stored, hidden, and returns on swap back. Swap eligibility is the
  solver's own `day_pool` for the day and slot, not any active piece of the category. Locking:
  every write reads the trip row `FOR UPDATE` (`populate_existing`) so two phones ticking serialise
  (a JSON column is replaced whole); no `job_lock` or `wore_lock`, since no plan row or wear is
  touched. D4: the routes write only `closet_trips`, never import `make_plan`, `store`,
  `make_week` or Review, and never set `garments.status`, so nothing becomes `packed`
  (`tests/test_closet_trips_d4.py` pins it).
- **Insights** (#839, `closet/insights_routes.py`, `closet/insights_schemas.py`): admin-only
  `GET /api/closet/insights?window=30|90` (any other value 422), read-only, no model call.
  Active means `status = active` (`packed` is out, as `counts` keeps it apart). Price is
  `coalesce(garments.paid, garment_products.price)`. Cost per wear (all-time wears, top 5
  best and worst, `per_wear` half-up to cents), most/least worn and unworn value (365 days)
  and distribution read the active pieces in grouped SQL, a constant number of statements
  whatever the closet's size; only rotation reads `window`. The gap finder (`read_gaps`)
  selects the last 90 days of `outfit_plans` and walks the bodies in Python: a plan with no
  `funnel` or no real `weather.forecast` (pre-#553, NORMALS) is `plans_skipped`; each short,
  non-fixed slot is one gap keyed (slot, occasion, `band_for(weather.low)`), the bands built
  from `closet.domain.LAYER_RULES`. A `Stage.count` is the pieces left, so a rule's cut is the count
  before it (the slot's `total` for the first) minus its own; `top_stage` is the rule with
  the largest cut summed over the group's gaps (`removed` is the per-gap average; ties go to
  the rule earlier in `closet.domain.RULES`). A bike plan is banded by `low - BIKE_CHILL`, the
  morning the picker used. A body that is not shaped as `funnel_out` writes it (`parse_plan`)
  counts in `plans_skipped`, never a 500. Least worn ties go to the piece owned longest.
  `recovered` (#1344) is all time and reads current sales, active pieces or not: `sales`,
  `unpriced`, `recovered` (the sum of sale prices), and over the `paired` sales (a sale price
  and a price paid) `sold_for` and `paid_for`, both null when none.
  Tests freeze `owner_today` (defined in `core/clocks.py`) on each module that reads it (`closet.wardrobe.garment_out`, `listing`, `laundry`, `closet.insights_routes`, ...), which the route reads at call time.
- **Funnel** (#553): `closet.domain.RULES` is the one ordered table; `eligible`, `slot_pool` and
  `funnel` all read it, so the counts cannot drift from the picker. `body["funnel"]` comes
  from `funnel_out`, per slot: `total`, `stages` in order with their counts and numbers,
  `relaxed` steps, `pool`, `short` and `fixed` (`lock` or `photo`, in which case the slot
  carries no counts). Every body writer builds it in `make_plan` or spreads `row.body`, so
  a body planned before #553 has no funnel until it is planned again, and the UI copes.
  The footnote's `fit` is the sum of the final pools, fixed slots out.
- **Week plans** (#557, migration `0034`): `outfit_plans.state` is `projected` (planned
  ahead, replaceable), `pinned` (kept by a re-plan; the pin route toggles it) or `worn`
  (set by Wore this). `closet_day_overrides` holds a per-day occasion and/or bike over
  the weekly pattern; `GET /days` (at most 31 dates), `PUT`/`DELETE /days/{day}` take a
  day in today..+14, a NULL field means the weekly pattern, and PUT replaces the whole
  override. `effective()` is the only way to pick a day's occasion and bike (every
  former `defaults_for` caller uses it). `make_week` plans rule picks only (no model
  call), in order, each day seeing the earlier planned days as projected wears
  (`closet.domain.with_projection`); the seed reads today-on unworn rows. Worn days and past
  wears come from `wears` (`worn_history`) and are never projected. Kept pinned and
  worn rows keep their garments; only their repeat notes are rewritten. The projection
  holds planned or pinned days (rows seeded from today on and those the run makes or
  keeps pinned). Repeat notes check a separate history that includes real wears.
  **Pins are never overwritten by automatic paths:** the nightly step skips a chip whose
  row is pinned or worn, and `GET /today` serves a pinned or worn row as it is and never
  deletes one (a pinned row naming an inactive piece is the exception: it is unpinned
  and planned again, with the note "Unpinned: a piece is no longer in the closet", and
  `make_week` does the same for a kept pinned day). An explicit re-plan (`POST /plan`:
  chip, Build around, Not this) resets a pinned row to projected and leaves a worn row
  worn. Wore this marks the day's effective row `worn` in the same transaction and
  writes `worn_garments` (the ids actually worn) into its body; repeat notes and history
  read `worn_garments` when present, else the lead. **Look-ahead:** the projection only
  counts earlier days, so `make_week` passes the tops of the run's later pinned days as
  `reserved` (excluded for earlier days; a day whose plan then has no lead or a short or
  relaxed top pool is planned again without it). **Override change:** `PUT`/`DELETE /days/{day}` that moves the effective
  (occasion, bike) unpins a pinned row under the old key (PUT answers `unpinned: true`;
  DELETE is 204 and gives no body) and answers 409 "This day is already worn" for a worn
  one. `POST /week/plan` takes 1-7 days, runs under `job_lock` and answers 409 when
  busy, and commits per day: a failed run leaves earlier days stored and a re-run
  converges. `POST /plans/{day}/pin` (#936): 422 outside today..+14, 409 while `job_lock` is held or when worn, 404 with no row; it takes `job_lock`, like swap, and reads the row `FOR UPDATE`. None of these
  routes is in `JOB_ROUTES`. **`GET /week?day=` (#562) is the read-only week:** seven
  days from the Sunday of `day` (`week_span`, `WEEK_START`; day within 7 back to 14
  ahead, else 422), each day's stored row under `effective()`'s key with `read_row`'s
  state, queue fields (`queue_fields`, shared with `answer()`), notes and `stale`
  (the three stale tests run over `week_facts`, one garments select, one `derived_dirty` and one feedback select for the week, not per row, #937)
  (`inactive`, `laundry` or `turned_down`, never fixed here; a worn row is never stale), plus the
  weather. A worn row also carries `worn`: its `worn_garments` (de-duplicated, in order) resolved into the plan's tile shape
  (`qualifier` null, `transient` false; a deleted garment has no tile; a garment with
  no category has a null `slot`), else null, for the whole week in one
  `Garment.id.in_()` select plus one for photos; the week's rows are one `day.between`
  select; a pinned row is stale only when `inactive` or `laundry` (a piece in the wash, #829; `GET /today` unpins it with its own note); the lead is not what was worn. It
  plans, stores, deletes and commits nothing and takes no `job_lock`. `WEEK_START`
  (Sunday) is the one place #560 moves the week's first day. **Editing (#563):** `GET /week`
  also answers `edit_until` (today + `OVERRIDE_DAYS_AHEAD`, 14), `plan_budget` (the
  profile's), `queue_strikes` (`QUEUE_STRIKES`, 3) and per day `usual` (the weekly pattern
  under any override) and `queue_attempts` (strikes so far; null unless the row is
  projected). **`POST /week/plan` `mode`:** `replace` (default) plans a valid projected day
  again; `fill` keeps it; `redo` keeps the plan (only its repeat notes are refreshed) and re-queues it (`waiting`,
  strikes 0, note cleared), so a `failed` day gets a fresh three. A day with no row or a
  stale one is planned by rules in every mode (and in `fill`/`redo` a `failed` one starts
  over as `waiting`). The answer is `{days, moved, queued}`: `queued` is the days now
  waiting because of the call, `moved` the later days of the week the follow-on check
  planned again. Body `rekeyed: true` (an override just moved the day's effective row)
  makes a plan kept under the new key count as changed for that check. **`follow_on`** runs after a plan change (override, swap, answer, a
  ranked Try now whose lead changed): it plans again, by rules, the later days of the same
  week that now repeat a changed day, each seeing the earlier ones as projected, and the
  change carries forward. It only moves a projected, valid day; a pinned day is never
  moved (its repeat notes are rewritten); a day that conflicts only with an unchanged
  day, a stale day and a worn day are left alone (Plan my week, `fill`, fixes stale ones).
  **`POST /plans/{day}/swap`** (`{slot, garment_id}`, no model call) puts a server-built
  tile in the stored lead, records the original in `lead.swaps` and sets `lead.swapped`
  (both cleared when swapped all the way back), appends "(you swapped the <slot>)" to the
  reason, clears a Build-around lock on that slot, **pins the day** and runs `follow_on`;
  the queue fields are untouched, so unpinning puts the row back as it was. 404 with no
  row; 409 when worn or while `job_lock` is held; 422 for a day outside today..+14, an
  inactive or wrong-category piece, one turned down for that day, or a slot the lead lacks.
  `GET /candidates?day=` reads that day's forecast, feedback and override, and counts the
  stored plans before it as worn. **The edit horizon is 14 days** (`OVERRIDE_DAYS_AHEAD`,
  also `FEEDBACK_DAYS_AHEAD`): overrides, pins, swaps, candidates and piece feedback accept
  today..+14.
  **What-if (#564), `GET /whatif` is read-only:** `day` (default today; 7 days back to
  365 ahead, else 422), `occasion`, `bike`, `low`, `high` (each -20 to 110). Unset
  occasion and bike come from `effective()`; neither `low` nor `high` reads the day's
  weather (a forecast only when every waking hour, 7 am to 6 pm, is cached, #561; else the month's normals); both give a typed
  `WeatherRead(typed=True, forecast=False, dry)` with no hours; one alone, or a low above
  the high, is 422. Rule picks via `make_plan(use_model=False, read=…)`, the one route that
  passes `read`. It counts real wears, applies `feedback_in_force` and the date's Not-this
  keys, and adds no projection or reserve (this week's plans are not counted). It
  stores, ranks and locks nothing: no provider, no `job_lock`, an empty commit only.
  `read_sentence` words a typed read like a forecast ("No forecast" is for neither).
- **Planning queue** (#558, migration `0035`): `outfit_plans` gains `queue_state`
  (`none`, `waiting`, `running`, `failed`), `queue_attempts` (strikes) and `queue_note`;
  `profile.plan_budget` (default 4, 0..20) is the nightly drain's call count. `store()`
  marks a row `waiting` when it has no model answer (week engine rows, a day plan whose
  call failed or was skipped, `use_model=False`), is for today or later and is not worn;
  a model answer clears it to `none`, a re-store keeps a waiting row's strikes, and
  only a model answer clears `failed`. Pinned and worn rows read as not queued and are
  never drained. `_drain(session, budget, deadline, sent)` (after the tag queue's
  `_run`) gives each waiting row (strikes < 3, by day) one model call, once per run (a
  per-run `sent` set). The drain plans each row with its stored Build-around lock
  (`kept_lock`) and the look-ahead (`reserved` = tops of later pinned rows, with
  `plan_reserved`'s retry without it, shared with `make_week`). **Strike rule:** only an
  unusable or unreadable answer, or another non-transient error, is a strike with
  `queue_note`; the third makes the row `failed` (it keeps its picks; the note is the
  cause alone, the state says failed). An outage (`is_outage`, read from
  `_failure_note`'s wording: quota, rate limit, overload, 5xx, timeout including the
  run-deadline cutoff, unreachable), a spent deadline or no provider stops the run
  with no strike and leaves the row waiting with the reason as its note. A `running`
  row left by a crash is reset to waiting at the start of a run. The nightly step
  drains from tomorrow (its cron runs in the Denver evening, today's rows are spent)
  after tomorrow's chips with the same 270 s deadline (`JOB_DEADLINE_S`) and reports
  `plan.last_run.queue` `{ranked, struck, failed, waiting, skipped}`; it is skipped
  (`queue.skipped`) when the night's own budget already failed, so one outage does not
  strike unrelated rows. The button ("Try now" on a waiting plan's line on Today) is
  `POST /plans/queue/run`: one call from today, no deadline, under `job_lock` (409 when
  busy; not in `JOB_ROUTES`); Today then reads the plan again and says "Ranked by the
  model." or "Still waiting: <reason>". **`redo` re-queue (#563):** an explicit
  `POST /week/plan` with `mode: "redo"` moves a `failed` row back to `waiting` (strikes
  reset), and so does `fill` for a stale `failed` row it plans again (the owner asked for
  the day); `replace` never does. The stored plan stays on screen and a redo queues the
  row in place, not replaced by rule picks. The nightly `_plan_tomorrow` skips a chip
  whose row is a model-ranked plan waiting again (a redo): the drain asks the model for
  it, and a failed call leaves the plan on screen. Try now with a body also answers `moved` (the later
  days the follow-on check planned again when the call ranked the target and its lead
  changed; empty without a body). Migration `0035` does not backfill: rows stored
  before it join the queue when next stored (rewriting rows in a migration is an
  always-stop). **Per-call deadline:**
  `rank(deadline=)` (a `time.monotonic()` time) gives each call what is left as
  `budget_seconds`, skips it with under `MIN_CALL_SECONDS` (20) left, and wraps it in
  `asyncio.wait_for`; `ChainedProvider.complete_json` and `AnthropicProvider` take
  `budget_seconds` (it only shortens their timeouts, Gemini capped at
  `TOTAL_BUDGET_SECONDS`). **Third order** (#559): `llm.JUDGEMENT_ORDER` (3.6, 3.5, 3.8, 3.7
  full Flash, then the two lites) via `build_judgement_provider(config)`: a bare `GeminiProvider`
  with `JUDGEMENT_PROFILE` (full models at LOW thinking, lites their own level; budget
  `JUDGEMENT_BUDGET_SECONDS` = 2 x `TIMEOUT` + retry delay, no share split; a timeout moves
  straight down the order, only an overload status gets one same-model retry: S12's Flash LOW
  answers ran up to 110 s, so 120 s is a hang and retrying it would starve the order), never chained to Haiku. Pass a `CallTrace` and read `trace.answered_by`;
  nothing answering raises `ModelUnavailable` and the caller keeps the work queued. No request
  counter protects 3.6 for it: the week step runs first in `nightly.yml` instead (#560).
  `JOB_MODEL_BUDGET_S` is gone. `GET /today` answers
  `queue_state` and `queue_note`, `plan_budget` is on the profile; Today shows the
  waiting and failed lines and the Jobs row says "N plans waiting".
- **Garment photos are 800px** (`closet.images.GARMENT_LONG_EDGE`; shelf and
  Match-this photos stay 400). `GET /api/closet/garments/{id}/image?size=thumb`
  makes the 400px rendition on read, with its own ETag; older garments stay
  at 400 until re-uploaded.
- **Garment cutouts** (#850, migration `0048`): `garment_images.cutout` is an
  optional background-free WebP (alpha kept) and `cutout_state` is `none`
  (default), `ready`, `rejected` or `off` (a check constraint). Nothing
  generates one yet (#851). `GET /garments/{id}/image?variant=cutout`
  (`original` is the default and unchanged; anything else is a 422) serves it
  only when the state is `ready` and the bytes exist; otherwise it is a 404
  "That garment has no cutout", never a fall back to the original. ETags add
  `-cutout` and `-cutout-thumb` (so four distinct tags per garment). For the
  cutout the row is read before the `If-None-Match` check, so a cached cutout
  ETag gets a 404, not a 304, once the cutout is off or gone. Replacing the
  photo (`closet_product.store_photo`) sets `cutout` NULL and state `none`.
  `cutout` is a deferred column (ordinary `GarmentImage` reads skip it) and a
  second check, `ck_garment_images_cutout_ready_has_bytes`, keeps `ready`
  from standing without bytes. A cutout URL must carry the same
  `?v=<updated_at version>` as the original: Cache-Control is max-age 86400,
  so an unversioned cached URL would never revalidate after off or replace.
  #852 should build the cutout URL in `GarmentOut` next to `_image_url`, only
  when the state is ready.
  `?variant=preview` (#1253) serves the same stored bytes in any state that holds them (`ready`, `off`, `rejected`;
  ETags `-preview`, `-preview-thumb`; 404 when no bytes, same `?v=` rule) so the garment page can preview a cutout before
  it is turned on; `variant=cutout` stays ready-only.
  `PUT /garments/{id}/cutout` `{"enabled": bool}` answers
  `{"cutout_state": ...}`: on from `off` or `rejected` while a cutout is
  stored, off from `ready`, the same state again a 200 no-op, anything else a
  409, an unknown garment or one with no photo a 404. A real change locks the
  garment row, touches `updated_at` (every ETag moves) and commits. The
  listing's `GarmentOut` has no state field yet (#852).
- **Ways into the closet that carry a product**, all through the intake
  sitting and Check, none making a model call: the **seed file**
  (`intake/seed_file.py`, `seed_import.py`; CSV columns in
  `intake/README.md`) and **pasted links** (`closet/resolver.py`: Shopify
  per-product JSON, then JSON-LD `Product`/`ProductGroup`, then kept as
  typed; a candidate is a colour, not a variant; a product with no colour
  option takes its colour from a `color_` tag, else the title's ` | ` or ` - `
  suffix). A garment is created at
  commit, never at upload; the piece's photo is held in `intake_photos`
  until then. Imported garments arrive `untagged` with `tag_source` NULL so
  the nightly tag queue fills the rest. "Don't own this" is remembered in
  `closet_settings["import.not_owned"]` (`{"keys": [...]}`), and the
  duplicate and not-owned keys carry size and colour, so a re-export never
  asks twice. The server-only payload keys (`seed`, `link`, `image`,
  `image_error`) are never taken from a client (`keep_server_keys`).
- **Every server-side fetch of an address applies one address rule**,
  `core/safe_http.is_public_address` (every resolved address globally routable: private, loopback,
  link-local, multicast, reserved and unspecified refused, also inside an IPv4-mapped
  address; NAT64 refused), and the whole guard (URL rules, the per-hop redirect loop, the
  capped uncompressed body read) lives once in `core/safe_http.py` (#1104; tests
  `tests/test_safe_http.py`, one per protection). It is reached two ways, each keeping only
  its policy: `seed_image.fetch_image` for photos (https on
  443, no userinfo, redirects followed by hand and re-checked, total deadline, no
  compression, byte cap; `ImageFetchError`) and `closet.resolver`'s own `check_url` /
  `Fetcher` for product pages (`LinkError` instead of `ImageFetchError`; same site only,
  robots per hop). Both parse once with
  `core.safe_http.parse_https_url` (`httpx2.URL`; backslash and control characters refused),
  resolve that parse's `raw_host` and hand the same parsed URL to the transport, so the
  address checked is the address fetched. A malformed address or redirect target is an
  error of the module's own class, never a 500. Guard messages are generic (no status,
  content type or exception text reach an owner); the class and host are logged, never the
  path or query. Robots and the per-host throttle come from `physical_sources`. Pinning the
  connection to the checked IP was rejected (it needs a custom transport for SNI and
  Host); DNS rebinding is an accepted limit (admin-only routes, third-party pages and
  images decoded as images only).
- **On an existing garment** (`closet/product.py`): `POST
  /garments/{id}/photo` adds or replaces the photo and touches no field;
  `POST /garments/{id}/product` reads a link and writes nothing; `PATCH
  /garments/{id}/product` (PATCH by convention; CORS allows PUT since #638) re-resolves the
  link itself and takes only the chosen colour id and size, so the client
  cannot send a price, colour or image address. A hand-set colour, size or
  brand is kept unless its `replace_*` flag is sent, and an existing photo is
  never overwritten. The network work runs first and the write runs after a
  `FOR UPDATE` on the garment.
- **Ranking can send thumbnails** (`closet.rank.image_picks`, at most 4 per
  slot, under the 20 MB payload ceiling, each tied to its garment number), but
  only while `closet_settings["rank.images"]` is the JSON boolean `{"enabled": true}`
  (`closet.wardrobe.profile_rules.rank_images_enabled` reads it for the plan and the profile).
  It is off until Joey switches it on from the Profile checkbox
  (`rank_images` on `GET`/`PATCH /profile`, #555). A plan ranked from photos
  records `photos: {sent, without}` in its body, null otherwise (and on older
  plans). A refused payload retries once text-only, then falls back as before. Run `scripts/closet_rank_images_probe.py` (see
  `scripts/README.md`) on a local database with photos before turning it on
  (#400).
- **Purchase history stays out of the repo.** Seed files live in
  `~/Developer/closet-seed/`; test fixtures are synthetic, or recorded from
  public product pages by `scripts/record_closet_fixtures.py` and never
  edited by hand. The Stitch Fix export script that makes the seed file is
  `frontend/scripts/closet/` (item fields only).

## Media tracker
- **Migrations are applied to Neon by the Deploy API workflow when a PR merges**, before the API is
  deployed (by hand is break-glass only: `backend/scripts/migrate_neon.py current` then `upgrade`;
  worktrees have no `.env`, the script reads the main checkout's). `schema_check` refuses to boot
  behind the schema, which is it working, not failing. A database *ahead* of the code boots with a
  warning, because the deploy order is migrate-then-deploy; that is only safe because **migrations
  are additive**: add tables and columns, never rename or drop in the same release (see
  `backend/migrations/README.md`). The list of revisions is `backend/migrations/versions/`.
- **Copy fields are decided in one place: `backend/formats.py`.** Every
  write path (PATCH, create, bulk create, bulk set) passes through
  `apply_copy_fields`. `platform` and `format_source` are derived there and
  never accepted from a request; a cart ID decides the format and refuses a
  contradicting one rather than overriding it. The frontend's platform list
  in `ItemForm.jsx` mirrors `PLATFORM_NAMES` in `sources/igdb.py`, which is
  the authority.
- **The physical catalogue** lives in `backend/physical_sources/` (read its
  README first) with routes in `physical_routes.py`, all admin-only. Its
  parsers are pure and a test holds them to it: no FastAPI or SQLAlchemy in
  their import graph, which is why `formats.py` imports its shared constants
  from `physical_sources/limits.py`. **Fixtures first**: nothing reads a store
  or the sheet until its real response is recorded by
  `backend/scripts/record_physical_fixtures.py` and a test runs on it;
  re-record when a store's handles change, never edit a fixture. `STORES` in
  `stores.py` is data: eleven stores (Atari is behind a bot challenge and
  out; GameFairy was dropped on 2026-11-10 for persistent 503s, and a
  refresh archives a dropped store's listings). robots.txt is honoured per RFC 9309, not `urllib.robotparser`, whose
  first-match rule lets Shopify's leading `Allow: /` allow everything.
- **The collapse rule** (`collapse.py`): any full cartridge in the home region
  makes a game a cartridge, because the registry row and a boutique listing
  usually describe different editions; otherwise the most useful known
  format; tiers only break ties between rows saying the same thing, and the
  sheet always beats `switch2-tracker` for its region. A cartridge elsewhere
  is a note, never a relabel. **Switch 1 is the exception:** it is region-free
  (`REGION_FREE_PLATFORMS` in `limits.py`; no Game-Key Card, no region lock),
  so a full cartridge in any region makes the game a cartridge. Switch 2
  keeps the home-region rule.
- **The registry writes formats in exactly one way:**
  `formats.apply_registry_format`, which raises for a format the owner
  recorded (`manual`, `cart_id`, `photo`). The sync after each registry
  refresh writes only unprotected owned Switch 2 copies; the rest are
  disagreements, shown on `/admin/catalogue` and the edit page, where "Use
  registry value" PATCHes `edition_id`. The registry's cart ID is never
  copied: `items.cart_id` means "printed on my copy".
- **The Switch 1 registry** is the r/NSCollectors "Switch Physical
  Releases" sheet (a different spreadsheet from the Switch 2 one), read by
  `physical_sources/registry_switch1.py` into `nscollectors_ns1` editions on
  platform 130, all regions, and bulk-matched by `switch1_ingest.py` against
  IGDB's Switch list paged by name (`switch1_titles.py`, pure). One exact
  match is AUTO/EXACT; anything else is IGNORED with `match_confidence`
  UNCERTAIN, the automatic-ignore marker (`resolve.ignore` writes a human's
  with NULL; only the matcher and `release_listed_ignores` revisit
  automatic ones), unless a live Switch 1 store listing carries the key,
  which is left to Resolve, also after later store refreshes. Automatic
  ignores never enter Needs match: `/admin/catalogue` shows "N Switch 1
  titles unmatched" (`totals.switch1_unmatched`) and lists none. IGDB is
  still never a physical source for Switch 1 (`refresh-platform` refuses
  130). The sheet's dates are never registry dates
  (`collapse.REGISTRY_SOURCES` leaves it out), so none of them is public: a
  Radar row known only from the sheet is listed on `/api/public/next`
  undated, under Later. Keep it out. Its keys are not in
  `test_physical_keys.py`'s corpus. No migration: after deploy, press
  Refresh Switch 1 once on `/admin/catalogue`; expect `rows_seen` near
  10,000 (editions, not titles), and check the run's errors, since IGDB
  pages beyond the first are first walked there.
- **The store list** (`/admin/store-list`) reads
  `GET /api/recommendations/store-list`: What's next's sections from
  `next_list.sections` in admin mode, over pending rows only, so an answer
  leaves it at once. Got it is Already own
  (`POST /api/recommendations/{id}/own`). **The public What's next is
  frozen to the batch** (Spine Next spec, S9): `load_next(public=True)`
  adds the answered rows of the latest generation (Discover per kind,
  Radar per platform) while it still has a pending row, so an answer
  changes `/api/public/next` only at the next generation. The private-title
  scan is lifted only for an owned frozen row the page renders, selected by
  identity (never by a title alone) and only while the item still carries
  that rendered row's title (`next_load.taste_sparing_owned`).
- IGDB fixtures for the snapshot are recorded from the live API with
  `backend/scripts/record_igdb_fixtures.py` (see `backend/scripts/README.md`);
  re-record when `FIELDS` changes.
- Metadata sources live in `backend/sources/`, one module per API behind a
  common interface — read that package's README before adding one. Their
  credentials are optional config checked lazily, so a missing key disables
  one media type rather than stopping the service; `main.py` logs which
  sources are configured at startup.
- `/shelf*` and `/stats` are public and **do** call the API, unlike every
  other public page; `/shelf/next` reads `/api/public/next`. `/api/public/picks` and
  `/api/public/radar` are retired (404, pinned by `smoke.sh`). `/shelf*`
  pages paint the build-time snapshot first
  (`frontend/public/snapshot/*.json`, written by
  `frontend/scripts/fetch-snapshot.mjs` on Render and refreshed nightly at
  00:17 UTC by `.github/workflows/nightly.yml` through a deploy hook, after
  its refreshes), then swap in live data; "Waking the server" shows only
  when there is no snapshot. The snapshot is gitignored and never committed.
  See README → Collection snapshot.
- **Items are private when created.** `is_public` defaults to false, including
  for photo imports, so nothing reaches `/shelf` until it is published
  from the admin collection page — per row, or with the bulk publish control.
  This was missing at first: the public API, page and filter all shipped
  without a way to set the flag, so the showcase was unreachable.
- **Playthroughs** (migration `0011`, `note` from `0012`) are one row per
  run of a game, written only by `backend/shelf/playthroughs.py`. Every status
  change goes through `POST /api/items/{id}/status` (`apply_status`;
  create, bulk create, the pin route and the comics Got it call it too),
  and every hand edit through the edit page's playthrough table. The
  route's `today` is the owner's local day (tolerance and the misclick
  rule); the optional `on` backdates a Finished, Paused or Abandoned move
  (never after today, never before the run's start) and `note` (≤ 500) is
  the one line written on the run it touches, both refused on other
  moves. On the shelf those three moves open the Wrap up sheet
  (`WrapUpSheet`, `statusMoves.isWrapUp`) instead of writing at once. Each write ends in `sync`,
  which recomputes the cached item columns in the same transaction:
  `started_at` the earliest start, `finished_at` the last finish,
  `times_completed` the finished runs. Readers keep using those columns, so
  PATCH refuses status and the three columns (422). Paused keeps the run
  open with `paused_on`; Replay and Try again open a new run. A **misclick**
  (a run opened today, never paused, no journal day, closed back to its
  previous outcome) is deleted, not recorded. Publicly an item carries
  `paused_on` and `finishes` (dated finishes, ascending); the item page's
  `started_at` is run 1's start, not the column (with run 1 undated the
  column would be a replay's), and `playing_since` is the open run's start
  on an active or paused game only, which before playthroughs was what
  `started_at` said. The admin row names its moves through
  `lib/statusMoves.js`. Status moves and the pin route take the owner's
  local `today`. The backfill counts a finish date as a finish whatever
  `times_completed` says, and gives a backlog or abandoned game with a date
  one abandoned run. **Deploy order:** apply `0011` to Neon, then merge, and
  change no status between the two: the old code's status writes skip
  `playthroughs`. A code rollback needs the schema at `0010` first, since
  the old code does not know the `paused` status. `migrate_neon.py` has no
  downgrade command: run `alembic downgrade 0010` by hand from `backend/`
  with `DATABASE_URL_DIRECT` set from the main checkout's `.env`. It drops
  `playthroughs` (the replay history goes with it) and moves paused games
  back to active, so take a Neon restore point first (see
  `backend/migrations/README.md` → Restore).
- **Favourites are capped at four**, the size of the favourites row. The
  API refuses a fifth with a 409 on PATCH, create and bulk create
  (`FAVORITES_LIMIT` in `shelf/commit.py`); unfavouriting is never refused. Rows
  favourited before the cap are kept, not trimmed: the admin row lists them
  all with a note until they are, and the public row shows the top four.
- **Radar** (E8c) is `backend/radar.py` (pure: sections, score, reasons,
  caps), `backend/radar_load.py` (the catalogue, items and past answers as
  views) and `backend/recommendations_routes.py` (admin only). It reuses
  Play Next's profile: score = 0.55 affinity + 0.35 similarity + 10 × hype
  (taste-led, the owner's choice) + 15 when a pre-order closes within 30
  days; the tuning points are `TASTE_WEIGHTS`, `URGENCY_BONUS` and
  `URGENCY_DAYS`. Generate **regenerates only** — it
  never walks the stores (that is `/admin/catalogue`) — and shares one
  write lock with the catalogue (`main.py`), so the two never overlap.
  Lane 3 ("Digital so far") reads IGDB `release_dates` per platform, never
  `first_release_date` (the earliest date on any platform), and drops
  cancelled and Switch 2 patch releases; its fixture is recorded with
  `backend/scripts/record_igdb_fixtures.py --upcoming`. A dismissed, wanted or
  owned game is out of Radar and Discover for good; a skipped one returns
  at the next generation, and an answered suggestion takes no second
  answer. Only an **open** pre-order (window not closed, or no window and
  the game not out) counts as one. **Radar and Discover rows reach the
  public only as `PublicNextRow`s on `/api/public/next`** (Spine Next spec,
  B5): title, platform, format, release date and precision, cover, IGDB
  link, reasons, `top_pick`, `new`, and `item_id` on Wanted rows only.
  Never a store, price, stock, pre-order window, score, rank, lane or
  recommendation id. A date shows only when its `release_source` is in
  `next_list.PUBLIC_DATE_SOURCES` (the registry); a store's, IGDB's or the
  Switch 1 sheet's date is withheld and the cartridge goes undated to the
  end of Later (cut first by its cap). Links are igdb.com only
  (`IGDB_URL_PREFIX`). Reasons are rebuilt over public games; Discover's
  model sentence passes only `next_list.public_reasons_for`'s gates (cited,
  all-public, no private title, not second or third person), and the
  stored store lines never do. The rows
  are frozen to the batch (S9, see the store list).
  `tests/test_public_outputs.py` pins the fields (`NEXT_ROW_FIELDS`) and
  walks the body for `FORBIDDEN` keys. Want creates an ordinary item (no
  owned copy, backlog, public), shown in What's next's Wanted list; Already
  own creates a private one with a physical copy. Both record a format only
  when the registry decided it.
- **Discover** (E8b) is `backend/discover.py` (pure: released filter,
  pre-score, seeded shuffle, prompt, schema, validation, fallback) behind
  the same router, loader and lock as Radar; `kind` tells them apart. A
  Radar generate replaces its pending rows on the platforms it covered; a
  Discover generate replaces **all** of Discover's pending picks, so its
  list is always one batch under one ranking note. Pre-score = 0.45 affinity + 0.35 similarity + 0.20 quality
  ± 15 × popularity by mode (safe +, balanced 0, deep −), +10 buyable
  now, −10 unknown format; the tuning points are `DISCOVER_WEIGHTS`,
  `POPULARITY_WEIGHT`, `BUYABLE_BONUS` and `UNKNOWN_FORMAT_PENALTY`. The
  top twenty are shuffled with a seed from the batch id (position bias)
  and sent in **one** `complete_json` call per generate; the model answers
  with **indices** into that list, so it can never introduce a title, and
  `validate` drops bad or repeated indices and foreign `based_on`
  numbers. Any model failure (quota, timeout, unreadable answer, no
  provider) or no valid pick falls back to the deterministic top eight
  with template reasons, and the reason is stored as `model_note`: the
  feature never blocks on Gemini. `_failure_note` words the reason from
  `llm.py`'s own messages ("used up" for Gemini's per-day 429, "rate
  limit" for the rest); change one and the other has to follow — the
  route test builds its errors with `_quota_message` to catch that. Everything dated after today belongs to
  Radar, never Discover; "after today" means the release's whole period
  (a "Q4 2026" game is upcoming until 31 December). For catalogue releases,
  out, upcoming and open pre-order are decided only in
  `physical_sources/release_rules.py` (owner-typed item dates carry no
  precision and compare by day).
- **Play Next** scoring lives in `backend/shelf/picker.py`, pure and tested without
  a database; `shelf/picker_routes.py` only loads rows and records events. The watch
  log's unlinked titles join the admin profile as `movie`/`tv` items
  (`picker_routes.load_log_items`, never owned, so never picked; a disc-linked
  film is read through its item; `dropped` weighs as `abandoned`); similarity
  stays games-only and the public set never reads the log (#1067). The
  tuning points are `PICKER_WEIGHTS` and `MOOD_BUCKETS`. The buckets hold
  exact IGDB strings taken from the collection's own snapshots (genres and
  themes capitalised, keywords lower-case) — never typed from memory. Shown
  events are written at most once per game per UTC day, with the slot they
  were offered in (`pick_events.slot`, migration `0009`; NULL before it).
  The second pick is "Change of pace", a strong game that contrasts with
  the last finish (size band or genre), and "Short and sweet" only when
  none does; the third is "Overdue classic" until acquired dates span 90
  days, then "Waited longest". Sizes are `SIZE_BANDS` (short up to 6 hours,
  medium up to 15, long beyond) on IGDB's "normally", shared by the Size
  filter and the pill; a finish counts for more while it is recent
  (`RECENCY_BONUS`, halving every `RECENCY_HALF_LIFE` days).
  Pinning is its own route (`POST /api/items/{id}/pin`) because it clears
  the previous pin and records an event in one transaction.
  **The public picks are live** (recommendation engine spec,
  `docs/planning/2026-11-09-recommendation-engine-design.md`):
  `backend/public/picks.py` builds `tonight.picks` (three games),
  `tonight.read_next` (two comics) and `tonight.watch_next` (two movies),
  `LANE_SIZES`, as a pure function of public rows of every type with their
  play records, the "never" events dated before today's UTC midnight, and
  the UTC day. The profile is public rows only, so a reason can name
  nothing private; each type's pool comes from its strategy
  (`strategies.py`, facets from `shelf/facets.py`) and is scored on
  `LANE_TERMS` (no waiting, which reads the private `acquired_at`; jitter
  seeded by the day). No shown, skipped or pinned event is read, so using
  Play Next changes nothing public and finishing something does, at the
  next refetch; `generated_at` no longer dates the picks. The pool is
  public, owned, backlog or paused, unpinned and not in hand (a game being
  played leads Tonight as its Continue card); a comic with nothing left
  to read is out. Best fit leads; Change of pace is labelled only when the
  last public finish exists and the contrast reason has something to say
  (that reason leads; a later private finish changes nothing, since
  withholding the label would say one exists); Overdue
  classic is the oldest release at or above the median affinity ("Out
  since 1999" leads). Waited longest and Pick it back up read private data
  and are never public. A card carries `size` {unit, value} and
  `progress` {read, of} (comics). Signed in, Tonight pins with the pin
  route and answers "Not tonight" with `POST /api/picker/events` (Play
  Next's own record); Read and Watch this tonight is a status move to
  Active. `tonight.last_finish` is the "Just finished" chip: the most recent
  *public* finish within `JUST_FINISHED_WINDOW` (60 days), else null --
  never hidden because a later finish is private, which its absence would
  hint at. Both finish queries count a NULL `owned_format` as owned, as
  picker does. Hours go out unrounded, so the page's size band is
  picker's. Reasons are first person everywhere ("which I rated 9").
- **Pick for me** (`/shelf/next#pick-for-me`, README → `GET
  /api/public/pick-for-me`) is `picker.public_pick_table` (pure, no model)
  served by `public/pick_for_me.py` through a second `PublicNextCache` on
  `/next`'s key, so anything new it reads must have a
  revision trigger (see the cache section below). All 88 size and mood combinations are precomputed; the
  band only looks one up. It publishes `score` and `terms` and nothing else
  `/next` forbids. `frontend/src/lib/pick-for-me-keys.json` is the key
  contract both test suites read: regenerate it when `combo_keys` changes.
- **Comics** are ordinary `items` rows of type `comic`, one per series
  (Comic Vine volume), never one per issue: `items` has no issue rows. Issue
  detail lives in the separate `comic_issues` table (below).
  Migration `0010` adds `issues_owned` and `issues_skipped` (range text,
  "1–54, 60"), `editions` (JSONB, `[{kind, label, from, to}]`), `read_to`,
  `shelf_format` (`comic_shelf_format`) and `following`.
  **`backend/comics/domain.py` is the one range parser** (spec, D7): every write
  path canonicalises through it and answers a bad range with a 422 the
  form shows beside its field; `lib/comics.js` only expands the canonical
  text and checks an edition row's shape. The pull list's short
  Comic Vine snapshot (10 issues) per followed series lives in
  `source_metadata.issues` (`sources/comicvine.py` `fetch_issues`, one call
  per series; an answer naming another volume is refused whole); every
  issue of every series lives in `comic_issues`, not there. The pull list (`comics/routes.py`, admin only) groups
  issues into weeks of Wednesday to Tuesday in UTC days (D4); Got it adds
  the number to `issues_owned`, Skip to `issues_skipped`, and Skip refuses
  an owned issue; every item write path refuses it too
  (`comics.domain.check_skips`, a 422 from `apply_comic_fields`, which reads the
  stored row for whichever field a request leaves out). **Only public
  series are shown publicly** (D5): a series reaches
  `/api/public/comics`, Out this week and `comics_this_week` on
  `/api/public/next` only when its row is public
  (owned and published, or a Want). Following alone is private, and so is
  every skip: `public/comics.py` never emits `issues_skipped`, a price or a
  store. **A run is drawn one way everywhere** (comic series display
  spec, `docs/planning/2026-11-11-comic-series-display-design.md`): the
  pure `lib/comicRun.js` derives per-issue state (held = a single or in an
  edition, counted once; read; missing; skipped in admin only) from the
  ranges, `editions` and `read_to`, and three views draw it: `RunLanes`
  (Run and Read on one axis, a fixed-width hatched tail while ongoing; the
  card and Runs row draw them from `segments`), `RunBox` (a book per
  edition, a cell per issue, a bundle for 12 or more same-state issues
  outside an edition, opening on a tap; no issue cap) and the admin's
  `ComicRunEditor` (tap modes Owned, Read to here, Skip over the box). The
  card's "read next" is the public `read_next`. Missing is hollow (a
  `--run-missing` outline) and the tail `--hatch`, chosen on measured
  contrast (3.30 dark, 3.25 light on `--surface`, 3.50 and 3.17 on `--bg`;
  `--line-strong` measured 1.73 and 1.66 and was refused): changing either
  means measuring again. The public `owned_text` already merges editions,
  so only the admin can tell an issue held twice. Intake draws the same
  cells for a series it adds to: every entry the intake routes answer
  with carries `on_shelf` (the matched series' run now, or null), Check
  lists those under "Already on the shelf · adds issues"
  (`SeriesGrewRow`, `comicRun.seriesGrowth` and `nearCells`), and Done's
  "Series that grew" reads the commit's `series_grew`. **A comic sitting
  (`kind = 'comic'`) reads books, not titles** (comics item 5a,
  `docs/planning/2026-11-13-comics-book-design.md`): `intake/reader.py`
  sends `importer.COMIC_EXTRACTION_PROMPT` and `COMIC_DETECTION_SCHEMA`
  (still one request per photo) and makes one entry per book, never merged
  by series, with `issue_number` (whole numbers 1 to 9999 only; "#4", "No. 4"
  and "4 of 4" read as 4, and #0, ½ and annuals as none: `importer.
  normalise_issue_number`), `number_source` (`read` when the model says it
  saw the number, `typed` once an edit changes it, else `none`), `format`
  (`single`, `collected`, `unknown`) and, for a collected book, its
  `collects_from`/`collects_to`, `edition_kind` (one of the five volume
  kinds `trade`, `hardcover`, `omnibus`, `compendium`, `ogn`; the model reads
  it from `COMIC_DETECTION_SCHEMA`'s enum, default `trade`, still one request
  per photo), `reprint_note` and `line_number`. A
  mixed sitting keeps the shelf prompt. A series whose best match is not
  exact and whose title ends ": <story>" is searched again without it
  (`reader._without_story`). The mark under a number is `number_check` on
  the entry (`intake/comic_books.py`, pure): in the run, not in the run,
  read, typed or none, from the match's Comic Vine `issue_count` or the
  highest issue the series on the shelf has (`on_shelf.issue_max`); never
  the model's opinion. `PATCH /api/intake/entries/{id}` validates a comic
  entry's number, format, edition kind and range (422) and a changed number
  becomes `typed`; `line_number` (the book's number in its line, typed at
  Check) is a whole number 1 to 9999 or blank, and an `edition_kind` outside
  the five is a 422. **The commit turns a single into an issue and a
  collected book into a volume** (story #328, `intake/volume_plan.py`).
  A single: `issue_number` becomes `issues_owned` (unioned per series,
  `got_issues` for a series on the shelf), as before. A collected book never
  writes `items.editions`: it is a `comic_volumes` row (owned, unread,
  `edited` true; label = the detected
  title up to 80 characters, `kind` = `edition_kind` or `trade`, `line_number`,
  slug `vol-<n>` with the smallest unused n, position last) on a title: the
  matched series (on the shelf, or made from the match as before), or, with
  no usable match, a title with no external ids: an existing one of the same
  name (`volume_plan.title_key`: case, a leading "The" and punctuation do not
  count; the oldest by `created_at`, `id`) is **reused**, so books of one
  name land on one title across sittings and add-bar adds, and only when
  there is none is a new **private** one made with the detected name. Books
  of one name in a sitting share it, and the books typed in Details are
  volumes on it too. A collected book with no match is never an error, and one marked
  `owned` with no match writes nothing (counted as already owned). Its contents are `photo` collects
  entries: the printed `collects_from`/`collects_to` as `#a-b` (or `#n`),
  linked to the title when the series is matched and the range is 1 to
  9999, then the entries `comics.contents.parse_contents` reads from
  `reprint_note` (rules only, never the model), skipping any that repeat the
  range, linked only by the contents route's rule (own title, one plain range
  within the known issue count, a bracketed year that is the title's, else
  text only). The links are what make the marks derive: `sync_marks` runs for
  every touched title, and a linked range takes its issues out of the
  title's skipped ones. **The same issues in two books are two books**: the
  old "a photo of a book already recorded" skip by `(from, to)` is gone.
  **Idempotent:** a volume carries `intake_entry_id` (migration `0023`, no
  foreign key, a partial unique index), so committing the same entry again
  (a retry, a second device) finds its volume and writes nothing; a second
  writer that wins the unique index is read back, not an error. The add bar
  (`commit_one`) writes a book the same way (its `entry_id` argument is the
  idempotence key, a fresh one per call by default). The answer gains
  `volumes_new` (`id, slug, label, kind, line_number, title, title_id,
  title_created`) and `titles_created` (`id, title`) beside the unchanged
  `series_new` (which also lists `volumes`) and `series_grew`. **Check's
  preview** is built by the same `volume_plan.book_plan` the commit uses: every
  comic entry the intake routes answer with gains `adds` (`{kind: "issue",
  issue_number}` or `{kind: "volume", label, edition_kind, line_number,
  title, title_id}`) and `title_will_be_created`, and a collected book
  `contents_preview` (`[{series_name, issue_text, will_link}]`, exactly the
  entries the commit writes) and `already_held` (null, or `{volume_id, slug,
  label}` of an owned volume of the same title and kind that already links
  the same range: a warning only, the commit still writes the second book);
  an entry with Details' typed books also carries `books_preview` (`[{label,
  edition_kind, from, to, isbn}]`, one per volume the commit writes, `isbn` null
  when none; `volume_plan.books_preview`), a sibling of `adds`, never inside it,
  so `adds` keeps its pinned shape (a new key must also join `EntryOut` in
  `intake/schemas.py`, or the response model drops it);
  `title_will_be_created` is false when a same-named title will be reused;
  no model call, no network. **Add-bar retries:** `POST /api/intake/add` takes an optional
  `request_id` (uuid, one per add action in the page, reused by its retries);
  the route derives the transient entry id from it
  (`volume_plan.add_entry_id`, a uuid5), so the volumes' `intake_entry_id`s
  repeat and a second request writes nothing (200, `already_owned` 1, not the
  first answer again: no result is stored). No id behaves as before. Only
  books are idempotent this way; a closet garment add is not. **Typed books (3b/5):** the collected books Details types on a comic entry
  (`payload.books`, rows of kind, label, from, to; trades or omnibus rows of
  an entry that is not a photographed book) are volumes through the same
  `_write_volumes`: slug `vol-<n>`, `edited`, one `typed` collects row linked
  to the title and range, `kind_raw` the typed kind, idempotent per book
  (`volume_plan.typed_key`, a uuid5 of the entry id). Two books over the same
  issues are two volumes. Intake never writes `items.editions`: a non-empty
  `editions` on an entry, add or patch payload is a 422. `series_grew[].
  books_added` and `series_new[].books` carry the typed books
  (`{kind, label, from, to}`, for Done; renamed from `editions_added` and
  `editions` in the retire plan's PR 4).
  **Which title a matched book goes to (#330, `comics.domain.shares_title`; the
  commit, the add bar and Check's preview all decide it in `commit._placed`):**
  a book that matched a series joins its title only when BOTH hold: (a) its
  title (`detected_title`, else `title`; the series' name if neither) with
  volume and format words removed (`Vol`, `Volume`, `Book`, `Deluxe`,
  `Edition`, `Omnibus`, `Compendium`, `Hardcover`, `TPB`, `Trade`, `Paperback`
  anywhere; `one`..`twelve`, numerals and roman numerals up to XII when they
  trail; `HC` is a format word) equals the series' name under `comics.contents.normalize_name`
  (case, `&`, a bracketed year, a leading "The"), punctuation ignored; and
  (b) when its contents are known (the printed range plus the reprint note's
  entries), at least `SHARE_MIN_FRACTION = 0.6` of their issues (a range counts
  its length, an entry with no number counts 1) are the series' own by
  normalised name; empty contents leave (a) alone to decide. A title of ONLY
  volume and format words ("Vol. 1", "HC", "Compendium One") names nothing, so
  (a) holds vacuously: the match wins and (b) still applies as stated. "Saga Book Two",
  "Saga Compendium" and "Batman Vol. 3" share; "Batman: Year One" and "Saga:
  The Complete Collection" do not (extra words are not on the list). 5 of 8
  issues shares, 4 of 8 does not. A book that fails is placed as unmatched: it
  goes to its own manual title (the reuse-by-name path above), its series
  issues recorded as text (`series_name` = the series, no link, since the
  volume is not on that series' title); the preview agrees (`adds`,
  `title_will_be_created`, `will_link` false). **No existing volume moves**
  (no migration): the rule only places new books.
  The answer's `series_new` lists a created series' issues for Done. The comic `issues_owned` field
  is `in_details: false`, so Details does not ask for it (the add bar still
  does). Check lists the books (`ComicBooks`, `lib/comicBooks.js`, words in
  `content/comicIntake.js`) and holds Next until every kept single book has
  a number. **Deploy order:** apply
  `0010` to Neon, merge, follow series on `/admin/pull-list`, then Refresh
  followed once (or wait for the nightly).
- **The watch log** (migration `0045`, #1061, epic #933; spike
  `docs/planning/2026-12-14-watching-spike-findings.md`): `watch_titles` (a film or show by
  `(media_type, tmdb_id)`, optionally linked to a disc item by a unique `item_id`, SET NULL on
  delete; `rating` 1..10, `seen_before`, a show's `state`, `is_public`) and `watches` (one row
  per sitting: `watched_on`, private `where_watched` and `note`, `minutes_in` for a stopped
  film, at most one stopped watch per title, `season`/`episode` for a show, `playthrough_id`
  the disc run it is, SET NULL). **`watch_log.py` is the only writer.** A finished watch of a
  linked film is a finished run: `apply_status(FINISHED)` the first time, `add_past` on a
  rewatch (moving to the status an item already has writes nothing), never undone as a
  misclick (`undo_misclick=False`). A title's `snapshot` is filled from stored data only (the pool's
  over the disc's TMDB `source_metadata`, over its own; an empty value (a runtime of 0 included) never overwrites, and the
  disc counts only while `external_id` is still the title's film; never a TMDB call, never public,
  #1283) on log, rating and link, and for every title by the weekly queue job, committed before the
  build so no title lock is held into the queue swap. Intake enriches a disc after it links, so the
  job, a log or a rating is what brings its metadata over.
  **A want-list film (`owned_format` none) is never linked** (#1277): `link` refuses it, and
  `PATCH /api/items/{id}` keeps the link in step. A patch whose result is `none` unlinks the film
  (also when it was already `none`, the repair for an old wrong link). A `none` film that becomes
  owned (or unset) links through `watch_log.link_owned_item` to its title, made private when new,
  except when the title already holds a disc, or title and item differ in `is_public` and the title is public
  or holds a rating or any watch (a fresh or empty private title links). No new link puts a private title's
  rating or watches on a public item (`watch_log.link_would_publish`, #1318): bulk create and Rate a few
  skip that link, and `link` refuses it. Nothing retries a skipped link on its
  own (publishing the item later does not): the owner sets the item to the want list and back to owned once the
  visibilities match, or `POST /api/watching/rate` with a rating links an unlinked owned disc (under the
  same #1318 rule; the Rate a few page hides titles already rated or watched). So a public disc on a private title with
  data, patched to the want list and back, ends unlinked on purpose: it keeps its rating and runs, and later log
  entries do not sync to it until it is linked again. A stop leaves the item alone; the next finish closes it.
  `set_rating` writes the title and the item. `link` pushes a title's rating and finished
  watches onto the item. For a linked film the item routes (`PATCH` rating, `/status`,
  `/playthroughs` add, edit, delete) call `watch_log`'s `set_rating` and `item_*` functions,
  which log the run a finish writes, move a watch with its run's date and delete it with its
  run; deleting the disc keeps the watches. Nothing reads TMDB here, and nothing is public yet.
- **The streaming pool** (migration `0049`, #1068, epic #933; `watching_pool.py`,
  `watching_pool_routes.py`, `sources/tmdb_discover.py`): `streaming_pool` is keyed by
  `(media_type, tmdb_id)` with a `snapshot` (the discover row's fields, plus the detail call's once
  fetched), `services` (the `POOL_SERVICES` keys `prime`, `hbo_max`, `disney_plus` whose discover held
  the title this build), `last_seen_at` and `detail_fetched_at` (null: waiting for detail).
  `POST /api/watching/jobs/pool` (in `JOB_ROUTES`; nightly.yml calls it Mondays, or on the
  `watching_pool` dispatch input) runs `TmdbSource.discover` per service and type, five pages, `flatrate`,
  US (Prime's query ORs its ad tier in), fetches at most `DETAIL_CAP` (200) details for new titles, most
  popular first, then ones older than 30 days, then swaps the whole table in one transaction
  (`replace_pool`). `release_transaction` runs before the TMDB calls; a discover failure or an empty
  result is a 502 and the old pool stays; one failed detail is skipped and a rate limit that survived
  the retry ends the detail phase. No TMDB token: 200 `{ok: true, skipped: "tmdb not configured"}`.
  A second call while one runs is a 409. No model call. `TmdbSource._get` retries once on a 429 or 5xx.
  The film mapping is tested on a recorded movie discover page, `discover_movie_netflix.json`
  (`sources/README.md`).
- **The weekly queue** (migration `0050`, #1069, epic #933; `watching_queue.py`,
  `watching_queue_routes.py`): `watch_queue_slots` holds one row per queue entry (`position`, `kind`
  `carry` or `new`, `slots_used` 1-3 of three 60-minute slots, a show's next `season`/`episode`/`episodes`,
  `score`, `reason`, `services`, `snapshot`, `status` default `open` whose moves belong to story 11).
  `POST /api/watching/jobs/queue` (in `JOB_ROUTES`; nightly.yml, Mondays or the `watching_queue` input,
  right after `watching-pool`) reads Postgres only and swaps the table in one transaction
  (`replace_queue`); an empty pool is 200 `{ok: true, skipped: "pool empty"}` and leaves the queue, a
  build that raises is a 502 with the old queue kept, a held lock a 409. Carry-overs first (stopped
  film: `ceil(left / 60)` slots; `watching` show: next episodes by runtime within one slot, from
  `watch_log.next_episode`), then pool titles the log has not finished, dropped, seen before or linked to
  a disc, greedy by score. Scoring reuses `picker.score_pool` (terms `affinity` and `quality`, only
  `quality` while the profile is empty) on the log's taste (`load_log_items`; Play Next's disc items are
  not read) with a `TV` strategy defined in the module, outside `STRATEGIES`; a workout-fit factor marks
  down, never excludes. `services` are admin only; the public queue (#1071) never exposes them. nightly.yml's
  `call()` lists a 200 body with a top-level `skipped` as skipped, not ok.
- **The queue page routes** (#1070, `watching_queue_admin_routes.py`, admin only, `install(app,
  QueueAdminDeps(registry))`; no job-token route): `/api/watching/queue` GET, `POST /recheck`, and
  `POST /{id}/watched|stopped|swap|skip`. Each action locks the slot row, 404s a missing id and 409s one
  not `open`. Watched/stopped reuse `watch_routes._lock_item` / `_require_same_link` and `watch_log` (lock
  the disc item, then the title; a show logs `episodes` from `season`/`episode`, rolling seasons by the
  title's or the pool's `seasons`, and a title with no state becomes `watching` so next week carries it).
  `swap` holds the `watching_queue` lock (`require_lock`, 409 "The queue is being rebuilt or swapped; try again.") for its run; `_planned_episodes` drops episodes the title already has a watch row for; `EntryOut` adds `title_id`/`title_public` (admin only). `/recheck` rebuilds a `new` slot's `reason` via `watching_queue.reason_for`, and calls `release_transaction` before its (at most three) `watch_providers` lookups, rewrites
  `services` from `POOL_SERVICES` and stamps `snapshot.availability_checked`: `available` is that stamp
  present and `services` non-empty, `false` when empty, `null` with no stamp. A lookup failure keeps the
  entry untouched; no TMDB token is 200 `skipped`. Swap = `candidate_entries` over the pool minus the log's
  excluded titles, then `pick_swap` (fits `slots_used`, not in any slot row); none is 409. `services` and
  `score` never reach a response.
- **The public queue** (#1071, `public/queue.py`, route in `public/feeds.py`): `GET /api/public/queue` ->
  `{entries}`, each exactly `{title, year, poster_url, media_type: film|show, state: up_next|watched|paused}`
  from the slot's `snapshot` (status `open|watched|stopped`; `swapped`/`skipped` never shown), position
  order, one statement. A slot with a `title_id` needs a public log title that is unlinked or linked to a
  public item (mirrors the diary's `_VISIBLE`; `test_the_diary_and_the_queue_hide_the_same_titles` pins
  both); no `title_id` (a `new` pick still `open`) shows; a carry or logged slot with none is hidden (ON DELETE SET NULL). The model is the privacy gate: no `services`, `reason`,
  `score`, minutes, episodes, `slots_used`, `tmdb_id` or id. `queue` is in `item_slugs.RESERVED` and
  `analytics.domain` PAGES; render.yaml has the one `/shelf/queue` rewrite. smoke.sh scans the body with
  `QUEUE_PRIVATE_KEYS` (kept out of `PRIVATE_KEYS`, which scans bodies that legitimately carry `minutes`
  and `score`).
- **The film log routes** (`watch_routes.py`, #1062, admin only, mounted in `main.py` with the
  registry): `GET /api/watch/search?query=` always answers 200 with `{state: ok | not_configured |
  failed, reason, results[]}` (no TMDB token is `tmdb.SHORT_REASON`, never an error);
  `GET /api/watch/log?limit=` (`{entries[]}`, newest first); `POST /api/watch/log` (answers `created`, true only for a new watch row; modes
  `watched`, `stopped`, `seen_before`; a refusal is a 422 with a string `detail`);
  `DELETE /api/watch/log/{id}` (a run-linked watch is a 422, an unknown id a 404). **Lock order, everywhere: the disc item
  first, then the title.** A film log write reads the title unlocked, locks its linked item (if any),
  then takes the title lock and answers 409 if the link changed meanwhile; the item routes on a
  linked film (`status`, `playthroughs` add/edit/delete) lock the item, then `lock_title_row`. The
  title lock: `watch_log.lock_title` is `SELECT ... FOR UPDATE` on the
  `(media_type, tmdb_id)` row, creating a missing title in a savepoint; the loser of a create race
  rolls back to the savepoint, re-selects and locks the winner's row. `link` locks the title the
  same way (`lock_title_row`). Two concurrent stops serialise: the second moves the first's one
  stopped row on (not a refusal, not a 500). `link` also matches a pending watch to an unlinked
  finished run of the same day (a finish counts once) and gives every other dated finished run a
  `disc` watch. **A created TMDB film, unless it is a want-list row or a public disc whose private title holds data (#1318), links in `commit_items` through `watch_log.link_new_items`** (#1065, batched in #1230): one ordered `FOR UPDATE` over the batch's titles, one bulk insert of the missing ones, and an in-memory link for a new title and an item with no finished run; any other case calls `link`. A 1,000-film commit is about 1,010 statements (was 13,000); `tests/test_bulk_link_cost.py` pins the extra. Title locks are taken in `tmdb_id` order before the (invisible, uncommitted) new items' locks.
- **The disc shelf views** (`watch_disc_routes.py`, #1073, admin only, `install(app)` in `main.py`, no deps, no TMDB call, no migration): `GET /api/watching/discs?view=unwatched|upgrade|on_service` answers the view's `rows` plus `counts` for all three views, `disc_count`, `unlinked_count` and `unlinked` (discs with no TMDB id, which cannot join the pool), `pool_empty` and `pool_built_at` (the pool's newest `last_seen_at`). **A disc** is a movie `Item` with `owned_format` NULL or not `none` (the rule `continuing.py` and `shelf/lists.py` use). *unwatched*: one rule for every disc; watched means `times_completed > 0`, or a finished playthrough on the item (a dateless finished run has no `watches` row), or a linked title with a `watches` row with `minutes_in IS NULL` or `seen_before`. *upgrade*: `disc_format = 'dvd'` (format only, no price claim). *on_service*: the disc's TMDB id (its linked title's, else the item's own `tmdb` external id) has a movie `streaming_pool` row with non-empty `services`; only this view's rows carry `services`. Sorted by title, `ROW_CAP` 500 with `truncated`. Page: `/admin/watching/discs` (`pages/WatchDiscs.jsx`).
- **Rate a few** (`watch_rate_routes.py`, #1072, admin only, `/api/watching/rate`): `GET ?kind=all|movie|tv|disc&page=`
  lists 24 unrated cards a page (owned TMDB film discs, `owned_format` NULL or not `none`, first, then `streaming_pool` rows by snapshot `popularity`;
  `{cards[], has_more, pool_empty}`). A title with a rating, `seen_before` or any watch, or a rated disc, is left out; a pool film
  that is also a disc shows once, as the disc, with its services. Stored rows only. `POST` `{media_type, tmdb_id, title, year,
  poster_url, rating}` locks the disc item then the title (as the film log), links an unlinked disc (also for a known title with no disc; not a public disc whose private title holds
  a rating or a watch, #1318: the rating stays on the title), and calls
  `mark_seen_before` (a show rates too), or `set_rating` only when the title has dated watches (a disc's finished runs); the answer is
  `TitleOut` plus `undoable` (false then); `rating: null` clears it, never links, and is refused (422) once the title has a watch.
- **The play journal** (migration `0007`, `play_sessions`) is logged on the
  admin item page (`components/PlayJournal.jsx`, `shelf/journal_routes.py`): one
  row per day played, optional minutes, a private note. The public diary,
  `GET /api/public/diary?year=`, carries only public games and never the
  note (`PublicDiaryEntry`, pinned in `test_public.py`); Year in review
  reads it live (no snapshot) and reads complete without it. **Deploy
  order:** apply `0007` to Neon, then merge.
- The Games page reads `GET /api/public/stats?type=game` (the `stats`
  snapshot is that same games-only read, `LIVE_PATHS` in
  `frontend/src/lib/snapshotSchema.js`); `test_public_outputs.py` pins the type filter
  (same fields, no comic in `?type=game`, no private row either way).
- Editing lives at `/admin/collection/:id`. A wrong external match is fixed
  there by re-linking through the metadata picker, which re-fetches cover,
  creator and the snapshot server-side. Deleting and re-adding is not
  necessary. **Delete and Redo** are on a card's panel (Games and Comics,
  `CardActionsShell`), on each List row, and on the edit page (Delete);
  the List view's selection bar has Delete N. Every one is a `ShelfConfirm`
  that reads `POST /api/items/delete-preview` when it arms and names the
  row and its playthroughs, journal days and issue records before it will
  go ahead (nothing deletes unconfirmed, and nothing uses a browser
  dialog). `POST /api/items/bulk-delete` is all or nothing (an unknown id
  is a 404 and deletes nothing); both are POST paths because `DELETE
  /{item_id}` would shadow a `/bulk`. `POST /api/items/{id}/redo` deletes
  the row and leaves one intake entry (state `check`, the item's match as
  `chosen`) in the newest shelf sitting of that kind (never a mixed one), or a new one, opened on Check, with the old match listed as a candidate; the
  page then opens that sitting. None of the three is in `JOB_ROUTES`. A
  lone unfinished sitting's line on the shelf has Discard.
- The photo importer sends images to the model and keeps nothing after the
  request (Starlette spools an upload over 1 MB to a temp file until the
  request ends). Each photo is capped at `MAX_PHOTO_BYTES` before it is read.
  Confidence is computed from string distance, never self-reported by the
  model — see `backend/shelf/matching.py`.
- **The importer sends one photo per request.** Three in one request took
  seven to eight minutes with no feedback. Nothing was timing out — Render
  allows 100 minutes, and IGDB resolution measured ~25s of it — so this is
  about progress and failure isolation, not a limit. It also keeps each
  payload under Gemini's 20MB inline ceiling.
- Source attribution is required by IGDB's, TMDB's and Comic Vine's terms,
  not decoration: Games credits IGDB and Comics credits Comic Vine, on the page
  that shows their data. The TMDB line (verbatim) comes back with a Film & TV
  page; there is no film on the shelf today, so no page carries it.
- **Comic issue pages** (migration `0016`, additive: the
  `comic_issues` table, keyed `(item_id, number)`, `ON DELETE CASCADE`, and
  `items.issues_synced_on`). `comics.issues.sync_series` pages a linked
  series' every issue from Comic Vine (`sort=id:asc`, one request per 100
  issues, descriptions included) and sets `issues_synced_on` only when the
  last page was reached; a partial run leaves the series stalest and the
  next one restarts at offset 0 (upserts make that idempotent).
  `POST /api/comics/issues/sync?budget=` is in `JOB_ROUTES`: stalest series
  first, budget 1 to 190 requests (default 120). The same sync runs on
  Follow and Want create and on "Refresh from Comic Vine" (budget 1: one page of up to 100 issues, the
  nightly finishes longer runs). Each run of the
  sync is a `catalogue_runs` row (source `comic_issues`), read by `GET
  /api/comics/status` (admin only, not in `JOB_ROUTES`) for the Jobs page's
  Comic issues row. The followed refresh (`comic_refresh`) and the tag job
  (`comic_tags`, partial when the budget or time ran out with series left,
  failed on a model stop, no model or an exception) are recorded the same
  way, and the same read returns `issues.last_run`, `refresh.last_run` and
  `tags.last_run` for the Comic refresh, Comic issues and Comic tags rows. An
  book links to its Comic Vine issue by `cv_id` (`GET
  /api/comics/issues/search`, then the volume's own `PUT
  /api/comics/volumes/{id}/link`); `PUT /api/comics/{id}/editions/{slug}/link`
  is gone (retire plan PR 3).
  Public reads: `GET /api/public/items/{id}/issues`, `/issues/{n}`,
  `/volumes/{slug}`, and `GET /api/public/comic-issues` (the snapshot the
  build prerenders from). Frontend routes `/shelf/<id>/<n>/` and
  `/shelf/<id>/<slug>/` (`ed-<from>-<to>` or `vol-<n>`; `ComicVolume.jsx`); the cover wall replaces `RunBox` on the
  public series page when issue rows exist (no toggle there; `RunBox` is
  unchanged otherwise); the owner's range edits are shared in
  `lib/comicEdits.js`. **Deploy order:** apply `0016` to Neon, merge, then
  run the sync once by hand (`POST /api/comics/issues/sync` with the job
  token) or wait for the nightly.
- **Comic volumes** (migration `0021`, book-first epic #323, design
  `docs/planning/2026-11-17-comics-book-first-design.md`): `comic_volumes` is
  one book of a title (an `items` row), `ON DELETE CASCADE`, with `slug`
  (unique per title; `ed-<from>-<to>` for rows copied from `items.editions`,
  `vol-<n>` for new ones), `kind` (check: trade, hardcover, omnibus,
  compendium, ogn) beside `kind_raw` (the original free text), `line_number`,
  `isbn`, `pages`, `owned`, `read`. `comic_volume_collects` lists its
  contents (`series_name`, `issue_text`, `source` migrated/typed/parsed/photo/metron,
  an optional link `item_id` SET NULL + `from_number`/`to_number`). The
  migration copied every `editions` entry into a volume plus one collects row.
  `items.editions` is unmapped (no model attribute; nothing reads or writes the
  column) and is dropped by migration `0026` in the release after this one (the
  retire plan's PR 5b, so the old code never maps a missing column): the compat shim that mirrored it into `ed-*` volumes is gone,
  and an `ed-*` volume is an ordinary volume.
  **Volumes are the source of the marks (#326):** `comics.store.sync_marks` counts a
  row's loose singles plus the linked ranges (`collects.item_id` = the row,
  both bounds set) of every OWNED volume, a cross-series link marking the
  other title's issues; a volume with `read` marks those issues read; text-only
  or unlinked collects mark nothing. `comics.store.load_holds` is the one query,
  `held_ranges` turns it into the `{from, to, label}` entries the pure
  functions always took for editions. **The public issue page body** (`GET /api/public/items/{id}/issues/{n}`, #332) has no single-edition `held_as`/`edition` fields; it carries `held_single` (the number is in `issues_owned`, so the page can say single only, volumes only or both) and `also_in`, a list (empty when none) of every OWNED volume, of any PUBLIC title (`items.is_public`), that has a LINKED collects entry (`item_id` = this title, `from_number <= n <= to_number`), as `{slug, label, kind, line_number, title_id, title, same_title}`: one query in `public_issues._also_in` (it needs the volume's kind and title, which `load_holds` does not carry), each volume once, same title first, then title name, `line_number` nulls last, position. A text-only or unlinked entry, an unowned volume and a private title's volume never appear, and the private title's id and name never leak; no skip, intake id, `edited`, `source`, position or collects text is in the body. The links go to `/shelf/<title_id>/<slug>/`. **Volume writes:** `PATCH /api/comics/volumes/{id}`
  `{owned?, read?}` is the volume's own write: it re-syncs every title the
  collects touch and keeps `read_to` in step. `shown_status` takes
  `volumes_owned`/`volumes_read` (owned unread volumes are never caught up;
  `comics.domain.volume_counts`); only the admin wall passes them until #329. Every
  reader of a comic's run counts the owned volumes (`load_holds_many`):
  `_state`, the followed-only unfollow check, the pull list, the item list's
  `comic_run`, intake's `SeriesGrew` and Check's on-shelf run, Play Next and
  the public picks (`to_picker_item(held=...)`), and the public series, wall,
  issue page, index and stats (`series_of(item, held)`, `public_holds`). The
  public `editions` fields (the wall's `PublicWallEdition`, the detail's
  `PublicEdition`, the row's `edition_labels`) no longer read `items.editions`
  either: `comics.domain.own_editions(holds)` builds them from the OWNED volumes of
  that very title, one entry per linked range (slug = the volume's own slug,
  `kind` = `kind_raw` else the mapped kind, cover = the volume's), so a
  `vol-*` book with a linked range shows too and a column entry with no volume
  shows nowhere; no extra query (the holds were already loaded). Nothing reads
  `items.editions` any more; an un-owned `ed-*` volume no longer shows on a book page. **Known limits (follow-ups):** (1) un-reading a volume keeps issues that are singles or read
  through another volume, but `read_to` cannot protect them (it is derived from
  the marks). `comics.domain.title_kind(volumes, issues)` derives a
  title's kind (`run`, `book_line`, `single_book`, `both`); it is never stored.
  **Public title kind and slots (#330, PR 7a):** `PublicComicDetail` (the
  item page's `comic` block, and `GET /api/comics/{id}/wall`'s, which shares
  the model and also serves private titles) gains `kind` (`title_kind` of the
  OWNED volume count and the loose issues: `issues_owned` held singles; the
  issue marks are not used because they also mark what a volume links),
  `volumes` (owned only, line order: numbered by number, then position; each
  `{slug, label, kind, line_number, cover_url, read}`), `volumes_owned` and
  `slots` (only for a `book_line`: `[{number, slug|null}]` for 1..the highest
  owned `line_number`, null where nothing owned has the number; `[]` when no
  owned book is numbered, never a size beyond the highest owned number). Each
  `PublicComicRow` of `GET /api/public/comics` gains `kind`,
  `volumes_owned` and (#331) `volume_numbers` (the line numbers 1..9999 of the
  OWNED books that have one, ascending, each once; never the line's size;
  one grouped query, `owned_volume_shelf`, for the whole shelf, no N+1) and `volumes_unnumbered` (how many OWNED books have no `line_number`; two books sharing a number are both numbered, so the card's "and 1 book with no number" is this field, not `volumes_owned` minus the numbers listed; the admin `comic_run` carries it too, from `comics.domain.title_shape`). The
  admin item read's `comic_run` carries the same three keys (`comics.domain.title_shape`,
  from the row's own owned volumes), so the admin shelf says the same words, and each
  `comic-issues` index row gains `kind` (what the build's prerender reads; it
  does not read comics.json). Never published: non-owned volumes, intake ids,
  `edited`, source, `kind_raw`, position, collects, skips, following.
  The pre-migration audit script (`scripts/audit_comics.py`) was removed with the column.
  **Public comics stats, book-first (#333, PR 10):** `PublicComicStats` gains
  `books_owned`, `volumes_missing` and `issues_read` (additive; every older
  field and number is unchanged), all over PUBLIC titles only, from the one
  grouped `owned_volume_shelf` read and the existing read-marks read (no extra
  query, no N+1). `books_owned` = owned volumes, plus one per title with NO
  owned volume that is a one-issue Comic Vine volume (`released == 1`, not
  ongoing) with its issue held (Comic Vine models some trades as one-issue
  volumes); a title that has an owned volume never adds it, so nothing counts
  twice; an unowned volume counts nothing. `volumes_missing` = for each
  `book_line` title (2+ owned volumes, no loose issues) the line numbers from
  1 to the HIGHEST owned number that no owned volume has; never past the
  highest owned, no line size invented, unnumbered books add 0.
  `book_lines_started` is not published. `issues_read` = the count of
  `comic_issues` rows with `read` (a mark per (title, number), so an issue read
  as a single and through a volume is one; `sync_marks` makes read imply
  owned); it is not `read_percent`, which stays the read-to marker over owned
  issues. Definitions live in `book_figures` and `comic_stats`; the hand-count
  tests are `tests/test_public_comics_stats.py`.
  **Admin volume editor (#334, PR 4a, migration `0022`):** `comic_volumes.edited`
  (default false) is set by every hand edit (create, replace, move, link). Routes in
  `comics/routes.py`, all admin-only with response models: `GET
  /{item_id}/volumes` (the Books panel: a title's books in line order, owned
  or not, each `id, slug, label, kind, line_number, owned, read, edited,
  collects_count, cover_url`; 404 for an unknown title), `GET
  /volumes/{id}` (full view, private titles included: `edited`, title with
  `is_public`, collects with `link {item_id, title, from/to, is_public}`,
  `prev`/`next` in the line owned or not, `held_issues`), `POST
  /{item_id}/volumes` (slug `vol-<smallest free n>`, position max+1), `PUT
  /volumes/{id}` (fields plus the whole collects list; an entry sent back by
  `id` unchanged keeps its source, a new or changed one is `typed`, an unknown
  id is a 422; 422 `detail` is FastAPI-shaped, `loc` `["body","collects",i,...]`),
  `POST /volumes/{id}/move` (keeps the slug unless the new title has it;
  answers `slug_kept`/`previous_slug`; marks the volume edited), `GET /volumes/{id}/delete-preview` (`issues_unheld` per title,
  `read_marks_lost`), `DELETE /volumes/{id}`, `PUT /volumes/{id}/link`
  (Comic Vine cover and description fetched server-side, never from the
  client). Every write locks the touched `items` rows first in sorted id
  order, then the volume, and ends in
  `sync_marks` for every touched title (old and new title, old and new link
  targets) plus the `read_to` follow-up, in one commit. a `PUT` that changes `kind` clears `kind_raw`; the old `PUT /{id}/editions/{slug}/link` is
  gone and the item API takes no `editions` (below).
  **Editions writers retired (plan `2026-11-18-retire-items-editions-design.md`,
  PR 3/5):** the item API no longer writes `items.editions`. For one release a non-empty
  `editions` on `POST /api/items`, `POST /api/items/bulk` or `PATCH
  /api/items/{id}` was a 422, "editions are retired: add books as volumes" (to
  find a forgotten writer; removed in PR 5a). `ItemOut`
  no longer carries `editions`, and `editions` is out of `items.MARK_FIELDS`.
  PR 5a unmapped the column and removed
  `ItemIn.editions`/`ItemPatch.editions` and `items._refuse_editions`: a stray
  `editions` key in an item body is now ignored like any unknown field, not a 422. The compat shim, `validate_editions`,
  `edition_slugs` and the mirror-removal in the volume move/delete routes were
  removed in PR 4/5. `apply_comic_fields(changes, is_comic, current, held)` takes
  the owned volumes' `held_ranges` as `held`, so a skip on a held issue is still
  refused (`check_skips`); `item.editions` is not read. Tests seed a comic's
  books with `tests/volume_seed.py` (`seed_volumes`, `make_item`).
  **Contents parse (#327, PR 5, no migration):** `comics/contents.py` (pure,
  in `test_physical_imports.py`'s purity list) turns a description or reprint
  note into `Entry{series_name, issue_text, year}`. `parse_contents` is rules
  only and never guesses: it needs a trigger (collects, reprints, includes,
  contains, originally published in) and reads `#1-6`, lists, "issues 1-5",
  "No.", "Vol. N" (dropped from the series), a bracketed year (kept on the
  entry, not the name), en/em dashes, `&`/and/commas/semicolons between runs
  and `Annual`/`Special` (kept as issue text, one entry per range element). A
  clause with anything that is not a title before a number (a stray `/`, a
  bare year), or prose after it ("#1 sold 1 million"), is dropped whole; an
  unnamed run ("Collects issues #1-5") counts only when nothing else is said
  in the clause ("of Aquaman", "plus Hellboy #3" drop it). Caps: 20 entries,
  series 120, issue text 200. `normalize_name` ignores case, `&`, a bracketed
  year and a leading "the" on both sides of every comparison; the displayed
  name keeps its "The". `POST /api/comics/volumes/{id}/contents/parse`
  `{note?: <=2000}` (admin): text = description + note; rules, then ONLY if
  they find nothing, the text is non-empty and `intake/budget.remaining` > 0,
  one `complete_json` call on the Gemini-only provider (`provider_factory`,
  40 s, `CONTENTS_CALL_SECONDS`, usage recorded by the provider's recorder
  like the tag job's; no retry). The model sees `model_source` (note FIRST,
  then the description, cut to 4000) and its answer is checked against that
  same text by `comics.contents.validate_model`: every clause of an issue text
  must be reproducible from it (the exact `#1-6`/`#7`/`Annual #2`, or "1 to
  6"/"issue 7" for a plain range or number; numbers merely being present is
  not enough), no backwards range, nothing over 9999, a series name that is in
  the text, an empty one only when the text has a contents phrase; one bad
  entry discards the whole answer. Model entries are TEXT ONLY, never linked.
  Response `{entries_added, entries_replaced, entries_removed, used_model,
  reason: null|budget|no_match|model_error|no_text, collects}`. No provider
  or a model error is `model_error`, a spent budget `budget` (model not
  called). The model call runs before any row lock; the write then locks
  items, then the volume (`_lock_volume`). `_apply_parsed` reconciles only
  this volume's `parsed` entries: typed, migrated and photo are never touched,
  a new entry equal to one of them is skipped, a parsed entry found again keeps
  its row and position (and its link: a model answer, which never links, cannot clear a link an earlier parse set; a rules answer that no longer qualifies still can), one no longer found is deleted (`entries_removed` is
  those with nothing replacing them), the rest are appended, and a parse that
  finds nothing deletes nothing. An empty series takes the title's name. A
  RULES entry is linked to the title only when its normalised series equals
  the title's, its text is one plain range or number 1..9999 **within the
  title's known issue count** (`source_metadata.issue_count`; unknown or 0
  means no link), and any bracketed year equals the title's year (unknown
  title year means no link): the only auto-link (marks then derive through
  `sync_marks`). A parse does NOT set `edited`. `PUT /volumes/{id}/link` runs
  the same with RULES ONLY on the copied description (never the model, never
  budget), in a savepoint so a failure cannot fail the link or leave a partial
  write. `sync_marks` inserts its stub rows in chunks of `INSERT_CHUNK` (1000)
  so a large range cannot pass asyncpg's bind limit. **Reprint note from a
  photo:** the comic intake schema's optional `reprint_note` (<=300 chars)
  lands in a collected book's entry payload when non-empty; PATCH checks it
  (`comic_books.edit_book`) and keeps it when a payload omits it. Nothing
  consumes it at commit yet: story #328 will pass it to `parse_contents` and
  write the entries with source `photo`. **Known limits:** a no-trigger
  description that the rules cannot read costs one model call on every click
  (no memo of `no_match`); the 12-call reserve protects intake, and two tabs
  clicking at once can overspend the budget by one.
  **Find contents from Metron (#337, migration `0027`):** `POST
  /api/comics/volumes/{id}/contents/metron` (admin) PROPOSES and writes nothing:
  `{status, message, candidates: [{metron_id, title, isbn, pages, resource_url,
  strong, entries, skipped}], replaces}`, status `strong` (ISBN equal),
  `possible`, `not_found`, `not_configured`, `unauthorized`, `rate_limited` or
  `unavailable`; a Metron failure is never a 500. The owner's Accept is the
  ordinary `PUT /volumes/{id}`, which now lets a NEW entry (no id) carry source
  `metron` (a changed entry is still `typed`); the page sends every non-metron
  entry back by id and replaces only the `metron` ones, so typed, photo,
  migrated and parsed rows are never touched, and an entry equal to one of
  those is dropped from the proposal (`skipped`). Metron rows are text only.
  `ComicsDeps(metron=)` takes the `MetronClient`; `METRON_TOKEN`
  is optional config. The public volume body gains `metron_credit: true` ONLY
  when a collects row is `metron` (`response_model_exclude_unset`, so every
  other body is byte-identical); `source` stays unpublished. Accept sends the whole list, so the metron rows move to the end, after the
  rows that stay (their position relative to other rows is not kept).
  Entries already held are compared on issue text with a leading `#`, spaces
  and dash style ignored (`comics.metron.issue_key`); a series listed in two
  years is saved as `Saga (2012)` / `Saga (2018)`; `resource_url` is kept only
  on https://metron.cloud/. Read
  `sources/README.md` ("Metron") first: the search matches by substring.
  **Public read (#335 book-page slice, #329):** `GET
  /api/public/items/{id}/volumes/{slug}` (`public_issues.build_volume_page`)
  serves one OWNED volume of a PUBLIC comic title, `ed-*` slugs included (old
  URLs keep working); a private title, an unknown slug and a volume not owned
  are the same 404 body. Collects come in order with `series_name` and
  `issue_text` as written; `link` is `{item_id, from_number, to_number}` only
  when the entry is linked to a public comic and both bounds are set, and its
  range is clamped to the numbers whose issue page exists (`_page_numbers`:
  held, released or the next dated issue) AND that Comic Vine has synced (a
  `comic_issues` row with a `cv_id`): `from_number`/`to_number` are the first
  and last such numbers inside the entry's range, and no such number means
  null (plain text). A skip is deliberately not read, so it changes no link
  (a skipped number's page is a plain "missing"); the entry's `source` and any private title's id never leave. `prev`/
  `next` walk the title's owned volumes by `line_number` (null last), then
  `position`. `description` is paragraphs (split on a blank line). `GET
  /api/public/comic-issues` rows carry `volumes` (owned volumes of a public
  title: slug, label, kind, line_number, cover_url) and no `editions`; the old
  `GET /api/public/items/{id}/editions/{slug}` endpoint is gone (#329 PR 3b),
  because migrated `ed-*` volumes keep their slug and serve the same URLs (it
  also ignored `comic_volumes.owned`). The prerender reads `volumes`. The wall
  (`/issues`) still lists `editions` for its book tiles, from owned volumes. Both tables have
  `/api/public/next` revision triggers (`public_next_cache`). `analytics/domain.py`
  counts `/shelf/<key>/vol-<n>` (key = id or slug; the `vol-[1-9][0-9]{0,3}` part, beside `ed-*`,
  in `_PATTERNS` and `ITEM_PATH`); App.jsx must accept the same part when the
  page ships. `test_public_issues.py` checks every new key against
  `scripts/smoke.sh`'s `PRIVATE_KEYS`.
- **Issue marks** (migration `0017`, comics-book design 5b): each
  `comic_issues` row carries `owned`, `read` and `skipped`, and a row with a
  null `cv_id` is a stub, a held or skipped book Comic Vine has not synced.
  `comics.store.sync_marks(session, item)` is the one writer of the marks: from the
  ranges, `editions` and `read_to` it sets every row (owned = single or in an
  edition; read = owned and at or below `read_to`; skipped = in
  `issues_skipped` and not held), inserts stubs, and clears rows no longer
  held. It runs in the same transaction as every comic write: item create,
  bulk create and PATCH (`shelf/items_routes.py`), Got it, Skip and the edition link
  (`comics/routes.py`), and intake's commit. `sync_series` never touches the
  marks and fills a stub when the issue arrives; `load_issues` hides stubs
  unless `include_stubs`, so Check and the build's index ignore them. From 5c
  the public wall and issue page read owned and read from these rows (a held
  stub is a numbered blank cover; a skipped one is no page) and `skipped`
  stays private. The one-shot `POST /api/comics/marks/backfill` that seeded them
  after the 5b deploy is retired (#996); `sync_marks` is idempotent.
- **The marks are the record (5c, comics-book design).** Read is per
  book: a tap sets one issue's mark, and `sync_marks` keeps every `read`
  mark of a row that stays owned unless the write set `read_to`
  (`from_read_to`, item PATCH) or names the reads (`reads`, the mark
  route); a number newly held reads as `read_to` says. `issues_owned` (the
  singles) and `read_to` (the highest owned issue with every owned issue up
  to it read, what Read next and the lanes mean) are kept in step from the
  marks by the mark route; the API still accepts them, and an explicit
  `read_to` marks every owned issue up to it read and clears those above.
  **`POST /api/comics/{id}/issues/{n}/mark`** `{state: missing | owned |
  read, to?}` is the one write behind every tap (series page wall, issue
  page, admin comic page, the book page's Read to the end with `to`):
  owned adds the single and clears a skip, read is owned plus read, missing
  removes the single and its read mark; a book held only in an edition
  can't go missing (409 "In <volume label>. Edit the volume to change it.",
  the cycle there is owned and read). Admin only, not in `JOB_ROUTES`;
  Undo posts the previous state; the answer's `previous` names what a first
  tap moved on a Want (owned format, status) so Undo can restore it. Skip keeps `POST .../skip` (and the issue
  page's PATCH to un-skip) and stays private. `GET /api/comics/{id}/wall`
  (admin) serves the wall and comic block for any comic, private too, with
  the public builders. Public bodies gain `owned` and `read` on the wall and
  issue page and `issue_count` (Comic Vine's `count_of_issues`, stored as
  `issue_count`) on the comic block; the series read count follows the
  marks. **The comic edit page is `/admin/shelf/comics/:id`**
  (`AdminComic.jsx`: Series, Issues as the same `CoverWall` with taps,
  Editions, Comic Vine match, Delete); `/admin/collection/:id` is games
  only and redirects a comic there client-side. No range text field, read-to
  field or run cells (`ComicRunEditor` is gone). The public series page is
  its mirror minus edit controls and private fields.
- **Tags** (shelf sweep item 7; migration `0018`, additive: `items.tags`, a
  JSONB list of `{group, tag}` NOT NULL default `[]`, and `items.tags_edited`,
  boolean default false). `backend/tags.py` (pure) is the one vocabulary:
  games get Play style, Setting and Tone, comics Genre, Based on and Form
  (`VOCABULARY`, keys only; the words people read are in the frontend's
  `content/tags.js`, and `tests/test_tags.py` holds `content/tagVocabulary.json`
  to the same keys). **Games** are tagged by `IGDB_GAME_MAP` from the
  snapshot's genres, themes and keywords, no model: on create, bulk create,
  intake's commit, Want, refresh and bulk refresh (`core.item_helpers._apply_detail`),
  and by `POST /api/items/tags/backfill` (admin only, not in `JOB_ROUTES`,
  idempotent, skips `tags_edited` rows; answers `{games, changed,
  skipped_edited, untagged, by_tag}`). **Comics** are tagged by
  `POST /api/comics/tags/generate?budget=` (in `JOB_ROUTES`): public series
  with no tags and not edited, one `complete_json` call each with the model
  answering indices into the numbered vocabulary (`tags.comic_prompt`,
  `COMIC_SCHEMA`, `comic_tags_from`), at most `budget` (1 to 50, default 12)
  and never past `intake/budget.remaining`; the row is re-read under lock
  before the write, so an edit made during the call wins; a model error
  stops the run and is never a strike. An unusable answer adds a strike
  (`items.tag_attempts`, migration `0019`, never public): at
  `TAG_ATTEMPT_LIMIT` (3) the series leaves the queue and the summary's
  `gave_up` lists it; the Jobs row says "N series given up on" from a live
  count in `GET /api/comics/status`. Saving tags, and a Comic Vine refresh
  that changes the description, reset the count to 0.
  The owner saves tags with `PATCH /api/items/{id}` `{tags: [...]}`, checked
  against the type's vocabulary (422 otherwise), which sets `tags_edited`.
  `tags` is on `PublicItemOut` (so the item list, the detail and, through the
  items trigger, the `/api/public/next` key) and on
  `PublicComicRow`; `tags_edited` is never public. `facets_of` reads the
  curated tags as facets too (`("curated", "group/tag")` pairs from
  `facets.snapshot_tags`) for a comic always, and for a game only when
  `tags_edited` (IGDB stays an unedited game's source), so a comic's "why
  this pick" reasons can name one. The comic job builds a Gemini-only
  provider (`llm.build_free_provider`), gives each call 40 s, stops after
  480 s (`stopped: "time"`), and answers `ok: false` when it stopped on
  `"model error"` or `"no model"`.
  **After deploy:** apply `0018` to Neon before merging, then
  `POST /api/items/tags/backfill` once and `POST /api/comics/tags/generate`
  once, signed in (or with the job token for the second), or wait for the
  nightly for the comics.
- **Job token:** `require_admin` accepts `Bearer JOB_TOKEN` only on
  `core.auth.JOB_ROUTES`, matched on the routed template, and
  `tests/test_job_token.py` is the point of it: it pins the whitelist
  exactly, so a new route cannot become reachable by the token unnoticed.
- **Cutout job routes (#851):** `GET /api/closet/jobs/cutouts/pending?limit=` (1-100, oldest first, each with the
  photo's md5 and the garment's `category`, null when untagged; the script's quality gate counts the two largest parts
  together for `shoes` only, the largest alone otherwise, #1281), `GET .../{garment_id}/photo` (served only while `cutout_state` is `none`, else 409; `Cache-Control: no-store`), `POST .../{garment_id}?photo=<md5>&result=ready|rejected` (raw WebP body
  for `ready`: WebP, alpha, the photo's size, at most 2 MB; 409 for a changed photo or a state not `none`, 422 for a bad
  body) and `POST .../summary` (stored at `closet_settings["cutout.last_run"]`, one of `STATUS_KEYS`, so it shows in
  `GET /api/closet/status`). All four are in `JOB_ROUTES`; the code is `closet/wardrobe/cutout_jobs.py` and the runner
  script is `scripts/cutouts.py`. They never serve a cutout. A `rejected` result may carry a body (the runner
  sends the gate-failed cutout): it is validated like a `ready` body (WebP, alpha, photo's size, <= 2 MB, else 422) and
  stored with its `cutout_luma`, state `rejected`, no `updated_at` move; an empty body (undecodable photo) stores nothing.
- **Cutout luma (#1253, migration `0051`):** `garment_images.cutout_luma` (REAL, NULL) is the mean luma (0.299R+0.587G+0.114B
  over 255, so 0..1) of the cutout's pixels with alpha above 50%, computed by the API in `cutout_jobs.py` when a `ready`
  cutout, or a `rejected` cutout with bytes, is stored and set NULL wherever the cutout is cleared (`closet_product.store_photo`). Cutouts made before 0051 are
  filled lazily: the nightly `POST /jobs/cutouts/summary` measures up to 50 stored `ready` or `off` cutouts per call (`rejected` rows are skipped), one row and
  one blob at a time with a commit each, writing only that column (no `updated_at`); a cutout with no opaque pixel or
  bytes that do not decode is stored as `-1` (`UNMEASURABLE_LUMA`, read as null by `cutout_luma_of`) so it is not
  measured again, and a row that raises unexpectedly stays NULL without stopping the rest. Payloads that carry `image` and
  `primary_hex` (garments, Today/plan tiles, trips, looks, fit-check overlap) also carry `cutout_luma`, set only while
  `cutout_state` is `ready` (else null); the state travels as a `PhotoState` (a `str` with `.luma`) from `image_states`
  and the batched queries, so there is no extra statement. The week snapshot is unchanged: its tiles read null and the
  stored plan is stamped on read by `restamp_images`. The client falls back to `primary_hex` when it is null.
- **Nightly order:** the forecast job first (`POST /api/weather/refresh`, no
  model call, so it costs nothing ahead of the rest), then the Closet's
  weekly baseline (`POST /api/closet/jobs/week`, #560, in `JOB_ROUTES`:
  before every step that can spend `gemini-3.6-flash`, the #559
  reserve-by-order decision; it acts only on the night before the Profile's
  `plan_day`, and from #561 on every other night re-plans the days whose weather moved and notes the pinned ones; it writes `week.last_run` every night), then the followed comics' refresh
  (`POST /api/comics/refresh`, in `JOB_ROUTES`; early because it is cheap
  and the catalogue steps can run the job into its timeout), then the
  comic issue sync (`POST /api/comics/issues/sync?budget=120`, also in
  `JOB_ROUTES`, right after the refresh so a followed series' new issues
  land the same night), then the comic tags
  (`POST /api/comics/tags/generate?budget=12`, in `JOB_ROUTES`, one model
  call per untagged public series inside the free-tier budget), then the
  Closet's tag queue
  (`POST /api/closet/jobs/tag`), then tomorrow's outfit plans
  (`POST /api/closet/jobs/plan`), then registry,
  then the WooCommerce stores on Render, then the Shopify stores walked on the runner
  (`backend/scripts/walk_stores.py`, posting each to
  `/api/physical/stores/{key}/ingest`: Shopify rate-limits Render's IP), then Switch 1
  (Sunday evenings in Denver), then resolve (up to 5 rounds), then Radar,
  then Discover (Sunday evenings),
  then the Closet's Review opinion (`POST /api/closet/jobs/opinion`, Sunday
  evenings, or any night started by hand with `closet.opinion`), then the
  page-view rollup, then the snapshot compare and the deploy hook.
  The forecast job (`POST /api/weather/refresh`, `weather_routes.py`, summary in
  `closet_settings["weather.last_run"]`) runs first, every night.
  The week job (`closet/today/jobs.py`, `closet/today/week.py`, `closet/week.py`): the rule week
  (`make_week`, mode `fill`: pinned, worn and valid stored days are kept), then
  one call through `llm.build_judgement_provider` (the `judgement_factory` of
  the closet today router; Gemini alone, its own 242 s budget) for the days
  that are neither pinned nor worn, photos once per piece. No transaction is
  open across the call. A valid answer day is stored as a model plan
  (`picked_by: "full"`); a day that did not hold up, or no answer, keeps its
  rule pick `waiting` for the drain, with no strike. Every plan body says how
  it was picked: `picked_by` `rules` | `quick` (the single-day call: nightly
  plan, drain, Today) | `full` (the week call), and model plans `answered_by`
  (the model id; the single-day path knows it only when the provider is
  Gemini's). There is no picks step: the public picks are
  computed live, and `POST /api/picker/next` is out of `JOB_ROUTES`.
- **`next_list.py`** (pure, with `next_load.py` loading the rows) is the one
  sectioning authority for `/api/public/next` and
  `/api/recommendations/store-list`. In public mode only registry dates
  count. Public reasons are rebuilt over public games, and Discover model
  text must pass both the id check (every cited game public) and the title
  scan (no private game named, numeral and edition variants included).
  `/shelf/next` paints `/snapshot/next.json` when present; `fetch-snapshot`
  writes it as an optional snapshot.
- **`/api/public/next` is cached on a revision counter** (#1008,
  `backend/public/next_cache.py`, one entry per app; Pick for me has its own
  instance on the same key); admin routes are not, and the store list stays
  live. The key is `(UTC day, public_revision.rev)`, so a cache hit is one
  primary-key read. `rev` is bumped by triggers (migration 0043, and the same
  DDL attached to `Base.metadata` so `create_all` test databases have it) on
  every INSERT, UPDATE and DELETE of `items`, `recommendations`,
  `playthroughs`, `play_sessions`, `comic_issues`, `comic_volumes`,
  `comic_volume_collects` and `catalogue_runs`, and on TRUNCATE of each. The
  list is `models.PUBLIC_REVISION_TABLES`. **Anything new either body reads
  must have a trigger**: add the table to that tuple and write a migration
  that creates its two triggers (copy 0043), or the page serves it stale.
  `test_public_revision.py` writes to every table in the tuple and checks it
  against the tables the old xmin fingerprint covered. The row trigger is a
  deferred constraint trigger: it fires at the writer's COMMIT, once per
  transaction (`bumped_txid` skips repeats), so the counter row is locked only
  at the commit instant and two transactions writing different covered tables
  never queue on it (a statement-level trigger would hold the lock to commit;
  `test_a_transaction_open_on_one_table_does_not_block_a_write_to_another`
  fails with it). The bump commits with the data, so it covers every writer
  (ORM, bulk SQL, `psql`, scripts, a second worker) and an earlier
  transaction committing later; no sequence, because a sequence is bumped
  before the data commits. The Continue card's open run and journal and
  Tonight's comic read marks are covered because their tables are. The old
  xmin digest is kept as `legacy_fingerprint` until a rollback is no longer
  needed. A restored "never" shows at the next UTC midnight.
  `test_the_bodies_read_only_tables_the_triggers_cover` records the SQL both
  loaders run and fails if either reads a table outside the tuple (plus
  `pick_events`). **Never delete the `public_revision` row**: `rev` would
  restart and could repeat a key a cache still holds (the upsert recreates it
  at 1 after a TRUNCATE, which is why the suite's reset is safe). Migration
  0043 sets `lock_timeout = '5s'`, because CREATE TRIGGER locks a hot table; a
  timeout fails the deploy fast and Deploy API can be rerun. **Roll back code
  first, then downgrade**: new code on a downgraded schema returns 500.

## Shelf lists and the take (migration 0036)

`shelf_lists` / `shelf_list_entries` (position unique per list, note <= 200) and `items.take`
(<= 200, trimmed, empty clears). Admin: `shelf/lists.py` under `/api/lists` (CRUD; `PUT
/{id}/entries` replaces the whole ordered set in one transaction). Public: `public/lists.py`,
`GET /api/public/lists[/{slug}]`; only public lists and public items, positions renumbered 1..N
over what is shown, and the entry note is published as `entry_note` (smoke's `PRIVATE_KEYS`
matches `note`). `PublicItemOut` gains `take`; the detail gains `lists`. No server cache.
