---
status: planned
kind: feature (board games + Game Night Picker) + UI / UX (3D CRT shader pass, homepage strip)
mode: gated
---

# Mixed-Media 3D Shelf & Game Night Picker (`/shelf`) (epic #908, spike #909)

Decisions and technical notes from spike #909. Line numbers are from `main` at `8c4704cd`.

## What exists

- **Board games already exist in the backend data model, public API, and snapshot:**
  - `ItemType.BOARDGAME = "boardgame"` (no underscore) is already defined in `backend/models.py:48-54` and registered in `backend/intake/shelf_kinds.py:119` (typing-only, `owned_format = "physical"`, `STATUS` + `ACQUIRED` fields).
  - `GET /api/public/items` (`backend/public.py:610-623`) filters only `Item.is_public.is_(True)`, so published `boardgame` rows already flow into `PublicItemOut` (`public.py:112-172`), `snapshot/items.json` (`frontend/scripts/fetch-snapshot.mjs:145-152`), and `search-index.json` (`frontend/scripts/build-search-index.mjs:84`).
  - **What is still games/comics-only:** `backend/tags.py:21-73` (`VOCABULARY` rejects tags on `boardgame`), `frontend/src/lib/useGamesShelf.js:62` (filters `type === 'game'`), `frontend/src/lib/nowLists.js:17-19` and `frontend/src/lib/nowPlaying.js:45-65` (hard-filter `type === 'game'`), and `/shelf` (`frontend/src/App.jsx:81-84,177`), which redirects to `/shelf/games`.
- **BoardGameGeek XML API is currently blocked without a registered Bearer token (`backend/sources/bgg.py:1-75`, `CLAUDE.md:205-208`):**
  - BGG stopped serving anonymous `xmlapi2` / `xmlapi` requests in late 2025 (`401 Unauthorized`, verified 2026-09-01).
  - `BggSource.configured()` is hardcoded to `return False` (`bgg.py:58-64`), raising `SourceNotConfigured` on `search()` / `fetch()` (`bgg.py:66-75`).
  - `Config.bgg_token` (`BGG_TOKEN`) is already wired as an optional env var in `backend/config.py:63,191`.
  - `backend/tests/test_intake_kinds.py:99-106` pins the current unconfigured state (`ways_in == ["type"]`).
- **Homepage "Now Playing" already exists (`frontend/src/pages/Home.jsx:63-64,94-101`):**
  - `Home.jsx` reads static `/snapshot/items.json` (zero API calls) and renders `"Playing"` in the `"At a glance"` `<dl>` via `nowLists(items).playing` (currently games only).
- **3D Shelf (`/shelf/3d`) already runs a custom Three.js post-processing pipeline (`frontend/src/components/shelf3d/`):**
  - Packages (`frontend/package.json:26-35`): `three ^0.187.0`, `@react-three/fiber ^9.8.2`, `@react-three/drei ^10.7.9`. **`@react-three/postprocessing` is NOT installed and explicitly banned** (`docs/planning/2026-12-05-shelf3d-cozy-room-design.md:104-117`).
  - Active `RoomScene.jsx:143-148` uses `frameloop="demand"`, `THREE.ACESFilmicToneMapping`, and `usePostFx.js:34-98` + `room/buildPostFx.js:140-280`:
    `ScenePass` (MSAA `HalfFloatType` + `DepthTexture`) → `DOF_FRAGMENT` `ShaderPass` → `UnrealBloomPass` (skipped on `low` tier) → `GRADE_FRAGMENT` `ShaderPass` (vignette, tint, lift, seeded grain) → `OutputPass`.
  - **Hard performance budgets (`2026-12-05-shelf3d-cozy-room-design.md:155-169`, `useQuality.js:9-13`):**
    - Desktop room: ≤ 260 draw calls / ≤ 110k triangles.
    - Phone room (`medium` tier, dpr 1.5): ≤ 240 draw calls / ≤ 110k triangles, **≥ 45 fps hard gate** (`?hud=1`).
    - `still = reduced || software` (`RoomScene.jsx:116`) freezes idle motion and sets `grainSeed = 0` (`usePostFx.js:9-11`).
    - `frontend/scripts/check-entry-chunk.mjs:16,189-193` guarantees `three` never enters the main entry chunk (lazy `Shelf3D` chunk is ~255 KB gzip).

## Architecture overview

```mermaid
flowchart LR
  BGG["BGG XML API v2<br/>(Bearer BGG_TOKEN, 202 queued retry)"] -->|Cached sync + rate limit| BGGAdapter["backend/sources/bgg.py<br/>+ defusedxml parser"]
  BGGAdapter --> DB["items (type='boardgame')<br/>+ boardgame_meta JSONB"]
  DB --> PublicAPI["GET /api/public/items<br/>-> /snapshot/items.json"]
  PublicAPI --> Picker["Game Night Picker<br/>(/shelf/boardgames or /shelf filter)"]
  PublicAPI --> HomeStrip["Home.jsx Now Playing strip<br/>(zero API calls)"]
  PublicAPI --> Shelf3D["/shelf/3d RoomScene<br/>+ CRT toggle inside GRADE_FRAGMENT"]
```

## Decisions

### D1. BGG XML API v2 caching, rate limits, and `BGG_TOKEN` gate

- **Blocker confirmed:** Because BGG enforces Bearer auth on `xmlapi2` (returning `401` anonymously), live fixture recording cannot run until Joey registers an app on BoardGameGeek and sets `BGG_TOKEN` (`needs-joey`).
- **Rate-limit & retry contract for `backend/sources/bgg.py`:**
  - Endpoint shapes: `GET https://boardgamegeek.com/xmlapi2/collection?username=<user>&stats=1&own=1` (returns `202 Accepted` while BGG builds the cache — poll with exponential backoff `2s → 4s → 8s`, max 4 attempts, calling `db.release_transaction(session)` before waiting per `backend/CLAUDE.md:18-26`) and `GET https://boardgamegeek.com/xmlapi2/thing?id=<csv_ids>&stats=1` (batch ≤ 20 IDs per call, ≥ 5 s spacing between requests to respect BGG's strict `429` throttle).
  - Parse XML exclusively with already-installed `defusedxml.ElementTree`.
  - **Caching strategy:** Store parsed BGG fields on the item row (not live-proxied on public reads), refreshed only on manual admin sync (`POST /api/bgg/sync`) or nightly batch with a 24 h per-item freshness TTL. Public `/shelf` reads `/snapshot/items.json` and `/api/public/items` with zero runtime BGG calls.
  - **Fixture-first rule (`backend/CLAUDE.md:392-395`):** Record real XML fixtures via a `backend/scripts/record_bgg_fixtures.py` script once `BGG_TOKEN` is set; keep parser pure (no FastAPI/SQLAlchemy imports).

### D2. Board game schema: reuse `ItemType.BOARDGAME` + additive columns/JSONB

- **Choice:** Reuse existing `ItemType.BOARDGAME = "boardgame"` (do **not** introduce a duplicate `board_game` enum value). Add nullable, additive metadata columns (or a typed `boardgame_meta` JSONB column exposed through explicit allowlisted fields on `PublicItemOut`):
  - `min_players: int | None`, `max_players: int | None`
  - `min_playtime_min: int | None`, `max_playtime_min: int | None`
  - `bgg_weight: float | None` (1.0–5.0 complexity)
  - `box_dims_mm: { w: int, h: int, d: int } | None` (optional for 3D box proportions; falls back to standard square/rectangular board-game box archetypes when absent)
- **Why:** Additive columns/JSONB keep `deploy.yml`'s migrate-before-deploy safe and avoid colliding with `scripts/smoke.sh` `PRIVATE_KEYS` (avoid keys named `note`, `price`, `region`, `snapshot`).
- **Manual fallback:** Board games without `BGG_TOKEN` can still be entered and edited manually with these fields so the Game Night Picker and 3D shelf are unblocked even before BGG approval arrives.

### D3. Game Night Picker & Homepage "Now Playing" strip

- **Game Night Picker (client-side over `/snapshot/items.json`):**
  - Filter bar over `item.type === 'boardgame' && !item.wanted`:
    - **Players** (`1`, `2`, `3`, `4`, `5+` — matches `min_players <= n <= max_players`)
    - **Playtime** (`≤ 30m`, `30–60m`, `60–120m`, `120m+`)
    - **Weight** (`Light < 2.0`, `Medium 2.0–3.2`, `Heavy > 3.2`)
    - **Quick pick ("Pick for tonight")**: deterministic-or-random pick from the filtered pool with a one-click re-roll, zero API calls.
  - Follows `FilterChips` + `ShelfToolbar` + `PosterGrid` conventions and `readShelfPref`/`writeShelfPref` (`shelf.public.boardgames.*`).
- **Homepage "Now Playing" strip:**
  - Extend `Home.jsx` (which already reads `/snapshot/items.json` and renders `"Playing"` in "At a glance") with a compact, zero-API-call cover strip (reusing `CoverStrip` / `nowLists.js`) showing active video games (and optionally pinned/active board games if Joey opts in). Keep Home visual baselines in mind (`docs/learnings.md:59-61`).

### D4. Lightweight WebGL CRT / Bayer-dithering toggle in `/shelf/3d`

- **Choice:** Fold the CRT/dithering effect directly into the existing `GRADE_FRAGMENT` `ShaderPass` in `frontend/src/components/shelf3d/room/buildPostFx.js:140-280`, gated by a `uCrtAmount` uniform (`0.0` off by default, `1.0` on) — **not** a new `@react-three/postprocessing` dependency and **not** an extra full-screen `ShaderPass` / render target.
- **Why (FPS & bundle benchmark):**
  - **Bundle delta:** **~0.8–1.5 KB gzipped** (pure GLSL math + one toggle button in the DOM twin/rail; zero new npm packages; `check-entry-chunk.mjs` stays green).
  - **GPU / FPS cost:** Adding 0 extra render targets and 0 extra draw calls. Inside the already-running `GRADE_FRAGMENT` fullscreen quad, the CRT branch does:
    1. Mild barrel UV curvature (`~0.03` warp) with soft edge vignette mask.
    2. Subtle horizontal scanlines (`sin(vUv.y * uResolution.y * PI)` attenuated by `0.08` so dark-theme text/spines stay readable).
    3. 4×4 ordered Bayer dithering quantization (`16`–`32` levels per channel, subtle blend `0.25`) — zero texture lookups, pure ALU (~12 fragment instructions).
  - **Expected frame impact:** < 0.2 ms/frame on desktop and < 0.5 ms/frame on mobile `medium` tier (well inside the **≥ 45 fps** phone gate on `?hud=1`).
  - **Reduced motion & accessibility:**
    - When `still = reduced || software` (`RoomScene.jsx:116`), CRT scanlines and dithering stay static (no rolling beam or flicker).
    - Toggle lives in the accessible DOM controls (`RoomRail` / toolbar, `aria-pressed`, persisted via `readShelfPref('shelf.public.3d.crt')`), never canvas-only.
    - Never toggle `light.visible` (per `2026-12-10-shelf3d-interactivity-design.md:27-29`); uniform toggle compiles once with zero shader-program recompile stutter.

### D5. Open questions for Joey before implementation

1. **BGG app registration (`BGG_TOKEN`):** Have you applied for a BGG API token yet, or should we build the manual board-game fields + Game Night Picker first and plug in `sources/bgg.py` once approved?
2. **Route shape:** Should board games live at `/shelf/boardgames` (sibling of `/shelf/games` and `/shelf/comics`, hidden when empty via `snapshot-presence.mjs`), or inside a unified `/shelf` view?

## Stories (sub-issues of #908, in build order)

1. **Shelf board games: additive schema & public snapshot fields** — additive Alembic migration (`min_players`, `max_players`, `min_playtime_min`, `max_playtime_min`, `bgg_weight`, `box_dims_mm`), `PublicItemOut` + `test_schema_check.py` + `test_public_outputs.py`.
2. **Shelf board games: BGG XML API v2 adapter & cached sync** (`needs-joey`: `BGG_TOKEN` registration) — `backend/sources/bgg.py` (`defusedxml`, 202 polling, rate-limited batching, `release_transaction`), `record_bgg_fixtures.py`, admin sync route + unit tests. Waits on 1.
3. **Shelf board games: Game Night Picker & `/shelf/boardgames` page** — client-side player/time/weight filters + "Pick for tonight" over `/snapshot/items.json`, `snapshot-presence.mjs` gating, `STATIC_PAGES`, `render.yaml`, `analytics.py`, `item_slugs.py` `RESERVED` (`boardgames`). Waits on 1.
4. **Shelf board games: Homepage "Now Playing" strip** — compact zero-API cover strip on `Home.jsx` (updating visual baselines in CI).
5. **Shelf 3D: toggleable CRT / Bayer-dithering post-processing mode** — `uCrtAmount` branch in `GRADE_FRAGMENT` (`room/buildPostFx.js`), DOM toggle with `aria-pressed` + pref persistence, reduced-motion static guard, `?hud=1` phone FPS verification (≥ 45 fps on `medium`).
6. **Shelf 3D: board game boxes on the bookcase** — instanced box archetype in `room/caseShells.js` driven by `box_dims_mm` (with fallback dimensions), synced `ShelfList` twin. Waits on 1, 3.

## Ship notes

- Story 1 adds an additive migration (`test_schema_check.py` + `neon-rehearsal` + `test_migrations.py`).
- Story 3 adds `/shelf/boardgames` (requires `RESERVED` in `item_slugs.py`, `_EXACT_PATHS` in `analytics.py`, `render.yaml` rewrite, `STATIC_PAGES`, `changelog.md`).
- Story 4 changes `Home.jsx` and will require regenerating visual baselines via `update-visual-baselines.yml`.
- Story 5 must verify `check-entry-chunk.mjs` stays green and `?hud=1` holds ≥ 45 fps on `medium` tier.

## Smoke check

- `GET /api/public/items` returns `200`, includes board-game fields when public board games exist, and passes `PRIVATE_KEYS` in `scripts/smoke.sh`.
- `GET /shelf/boardgames` (once launched) returns its own `<title>`.
- `/shelf/3d` loads with CRT off by default, toggles cleanly with zero console errors, and keeps `three` out of the main entry chunk.
