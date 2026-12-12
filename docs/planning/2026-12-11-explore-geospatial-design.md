---
status: planned
kind: UI / UX (new public page) + architectural (geospatial ingest, CSP update, lazy map bundle)
mode: gated
---

# Unified Geospatial Explorer (`/explore`) (epic #906, spike #907)

Decisions and technical notes from spike #907. Line numbers are from `main` at `8c4704cd`.

## What exists

- **Prior geo/travel features were removed for specific, avoidable reasons — not because maps are off-limits:**
  - *Places & outings* (epic #339, reverted at git tag `places-outings-2026-11-20` / `f0f23ace`, `docs/planning/2026-11-20-places-outings-retrospective.md:6-15,89,162-164`): shipped 12 PRs with 0 rows in production and hardcoded Denver everywhere (`countrycodes=us`, Denver viewbox, Denver-only public filter). Pure utilities (`nominatim.py`, `map_links.py`) remain recoverable from that tag if needed later.
  - *Dark Travel Log* (epic #818, `docs/planning/2026-12-10-remove-travel-design.md:7-46`): deleted `/travel`, `DrawnMap`, `lib/mapFit.js`, and 38 files because it shipped dark with zero published trips while adding ongoing upkeep across routing, prerender, search, and design-system tests.
- **CSP and Permissions-Policy currently block map workers, third-party tiles, and browser geolocation** (`render.yaml:118-130`):
  - `Permissions-Policy: camera=(self), microphone=(), geolocation=()` (`:118-119`).
  - `Content-Security-Policy-Report-Only` (`:129-130`) declares `default-src 'self'`, `connect-src 'self' https://api.joey-haas.dev`, `img-src 'self' data: ...`, `style-src 'self' 'unsafe-inline'`, and **omits `worker-src`** (so `blob:` workers fall back to `default-src 'self'` and are blocked).
- **Design tokens and theming** (`frontend/src/styles/tokens.css:28-259`, `frontend/index.html:2`):
  - Dark is the brand default (`<html data-theme="dark">`), light overrides live under `[data-theme='light']`. Tokens (`--bg`, `--surface`, `--sunken`, `--line`, `--text`, `--text-2`, `--accent`, `--ok`, `--warn`, `--chart`, `--chart-2`) have measured contrast ratios.
  - `typeScale.test.js` and `spaceScale.test.js` enforce `--fs-*` and `--space-*` tokens across CSS; `RootLayout.jsx:65-106` applies `.page-wide` (`75rem`) to `WIDE_ROUTES`.
- **Bundle isolation & route pins:**
  - Heavy visuals isolate behind `lazy()` in `frontend/src/App.jsx:29,160-164` (as `Shelf3D` does) and register in `PUBLIC_CHUNKS` in `frontend/scripts/check-entry-chunk.mjs:39-56` (`check-entry-chunk.test.mjs:79-95` fails if `App.jsx` and `PUBLIC_CHUNKS` drift).
  - Every new public route touches: `App.jsx`, `STATIC_PAGES` (`frontend/src/content/pages.js`), `render.yaml` rewrites (`:24-95`, verified by `prerender-lib.test.mjs`), `backend/analytics.py` `_EXACT_PATHS` (`:60-80`, verified by `tests/test_analytics.py`), and `frontend/changelog.md`.
- **Backend runtime & dependencies** (`backend/requirements.txt:1-16`, `render.yaml:145-169`):
  - Python `3.12.4` on Render free tier (spins down after ~15 min idle).
  - **No geospatial or GPX packages are installed** (`gpxpy`, `shapely`, `pyproj` absent); `defusedxml` is already installed (`requirements.txt`).
  - `backend/public_cache.py:24-69` automatically attaches `Cache-Control: public, max-age=60, stale-while-revalidate=300` and weak `ETag` (`304`) to `200 GET` responses under `/api/public/`.

## Architecture overview

```mermaid
flowchart LR
  GPX["Local raw GPX / Strava export (never committed)"] --> Trim["scripts/ingest_gpx.py<br/>defusedxml + Haversine 0.5mi trim + RDP simplify"]
  Trim --> RidesData["Trimmed GeoJSON fixtures<br/>(backend/data/explore/rides/*.geojson)"]
  Seed["Static seed JSON<br/>(Denver spots + Travel pins)"] --> API["GET /api/public/explore/rides<br/>(FastAPI + public_cache ETag)"]
  RidesData --> API
  Seed --> Snap["Build-time / static bundle<br/>(instant paint on cold API)"]
  API --> Page["/explore (lazy chunk)<br/>MapLibre GL JS + synced accessible list"]
  Snap --> Page
```

## Decisions

### D1. Map engine: MapLibre GL JS (lazy-loaded) over Leaflet

- **Choice:** `maplibre-gl` behind `const Explore = lazy(() => import('./pages/Explore.jsx'))`, paired with a custom MapLibre Style JSON generated from `tokens.css` variables for both `dark` and `light` themes.
- **Why:** Epic #906 calls for a custom zine-palette basemap matching `tokens.css`. Vector styles let us map water, land, parks, roads, and labels directly to `--bg`, `--sunken`, `--surface`, `--line`, `--text-2`, and `--accent` in both themes with crisp typography and zero raster CSS-filter hacks. Leaflet's raster tiles cannot be cleanly re-themed without a third-party tile studio.
- **Bundle budget:** `maplibre-gl` is ~220 KB gzipped. Keeping it exclusively inside `Explore.jsx` (plus a `check-entry-chunk.mjs` marker check analogous to `THREE_MARKERS`) guarantees 0 bytes added to the main entry chunk.
- **CSP update required (`render.yaml:129-130`):**
  - Add `worker-src 'self' blob:` (required by MapLibre's web worker; alternatively use `maplibre-gl/dist/maplibre-gl-csp.js` + a copied worker asset under `'self'` if we want to avoid `blob:` workers altogether — **prefer the CSP worker build** so `worker-src 'self'` stays strict).
  - **Vector tile source:** Prefer **self-hosted PMTiles** (a compact regional extract + low-zoom world overview served via `pmtiles` Range requests from own origin or a dedicated static bucket) to preserve the site's "no third parties" claim on `/colophon`. Fallback if hosting PMTiles is deferred for MVP: allowlist `https://tiles.openfreemap.org` in `connect-src` (no API key, open vector tiles) and document the exception on `/colophon`.
  - Keep `Permissions-Policy: geolocation=()` unchanged — `/explore` needs no user GPS.

### D2. Zero-dependency Python GPX privacy trimming & simplification

- **Choice:** Implement `backend/explore_gpx.py` as a pure module using already-installed `defusedxml.ElementTree` + stdlib `math` (Haversine distance + Ramer-Douglas-Peucker simplification). No `gpxpy`, `shapely`, or `pyproj` dependency.
- **Privacy buffer algorithm (0.5 miles = 804.672 m, rounded up to `TRIM_METERS = 850.0` for safety margin):**
  1. Parse `<trkpt lat="..." lon="..."><ele>...</ele></trkpt>` using `defusedxml` (rejecting XXE/entity expansion).
  2. Compute cumulative Haversine distance `d_start[i]` from index `0` forward and `d_end[i]` from index `N-1` backward.
  3. Keep only points where `d_start[i] >= TRIM_METERS` **and** `d_end[i] >= TRIM_METERS`.
  4. **Guardrail:** If fewer than 2 points remain (e.g., a ride shorter than ~1.1 miles) or the trimmed bounding box collapses, reject the file with a typed `RideTooShortError` rather than emitting untrimmed coordinates.
  5. Compute summary stats (`distance_mi`, `elevation_gain_ft`, `point_count_raw`, `point_count_trimmed`) from the **trimmed** polyline (or round raw totals to 0.1 mi / 10 ft) so exact home-to-trailhead distance cannot be back-calculated.
  6. Run Ramer-Douglas-Peucker simplification (`epsilon ≈ 0.00012°`, ~12 m) and round coordinates to **5 decimal places** (~1.1 m precision).
- **Public-repo privacy invariant:** Raw GPX/Strava files stay local (gitignored, e.g., `~/Developer/explore-gpx/`). Only the trimmed, simplified GeoJSON output is committed or loaded into the backend. A unit test asserts that for every fixture ride, the first and last emitted coordinates are `>= 805 m` from the raw input's start/end.

### D3. Payload size & Render memory footprint budget

- **GeoJSON payload sizing (estimated for 5–10 rides):**
  - A typical 30–60 mile GPX recording has 2,000–5,000 trackpoints (~250–600 KB raw XML).
  - After 850 m endpoint trimming, ~12 m RDP simplification, and 5-decimal coordinate rounding, each ride shrinks to **150–400 coordinates** = **~4–12 KB uncompressed** (**~1.5–4 KB gzipped**).
  - **10 rides combined:** ~50–120 KB raw JSON (~15–35 KB gzipped) — well within instant mobile transfer and negligible in Render free-tier memory (~1–2 MB peak Python object overhead during load, cached in-process or read from compact JSON/SQLite).
- **Cold-API resilience:**
  - Denver spots and Travel pins ship as static JSON modules in `frontend/src/content/explore/` (or build-time snapshot) so `/explore` paints immediately even when Render's API is asleep.
  - `GET /api/public/explore/rides` returns a normalized GeoJSON `FeatureCollection` (cached via `public_cache.py` ETag + `max-age=60, stale-while-revalidate=300`), and `fetch-snapshot.mjs` can optionally snapshot it at build time so the Rides layer also paints without waiting on a cold boot.

### D4. Region-agnostic schema & anti-zombie-feature guardrail

- **Learning from #339 and #818:** Never hardcode `Denver` into the schema or ship an empty dark route.
  - Spots/pins share one normalized shape: `{ id, layer: "denver" | "travel", name, lat, lng, region, neighborhood?, vibe[], tags[], note }`.
  - Keep `/explore` behind `lib/flags.js` (`'admin'`) until at least 5 real Denver spots, 5 trimmed rides, and 3 travel pins are seeded; do not add `/explore` to public nav or `render.yaml` until launch story.
- **Accessibility & reduced motion:**
  - Every map feature is mirrored in a keyboard-navigable, filterable list beside/below the canvas (synced selection, `aria-pressed` layer toggles, 44 px tap targets on mobile).
  - Respect `prefers-reduced-motion`: use `map.jumpTo()` instead of `map.flyTo()` / `easeTo()`.

### D5. Open questions for Joey before implementation

1. **Basemap tiles:** Self-hosted PMTiles (zero third parties, requires hosting a ~20–50 MB `.pmtiles` extract) vs. OpenFreeMap vector tiles (zero hosting effort, adds one third-party `connect-src` host to `render.yaml` and `/colophon`)?
2. **Seed data:** Do you have 5–10 GPX files ready locally to run through the trimming script, plus the initial list of Denver spots and travel pins?

## Stories (sub-issues of #906, in build order)

1. **Explore: GPX privacy trimmer and GeoJSON serializer** — pure `backend/explore_gpx.py` (`defusedxml` + 850 m Haversine trim + RDP simplify + unit tests proving start/end privacy buffer and short-ride rejection) + `scripts/ingest_gpx.py` CLI.
2. **Explore: public rides GeoJSON endpoint** — `backend/explore_routes.py` (`GET /api/public/explore/rides`, allowlisted Pydantic GeoJSON models, `public_cache` ETag, payload-size test). Waits on 1.
3. **Explore: Denver & Travel seed data schema** (`needs-joey`: initial spots/pins & trimmed GPX rides) — validated static seed JSON + schema test.
4. **Explore: lazy MapLibre canvas with zine dark/light styles** — `Explore.jsx` behind `lib/flags.js`, MapLibre CSP worker build, `tokens.css`-derived dark/light styles, `PUBLIC_CHUNKS` + bundle-isolation guard in `check-entry-chunk.mjs`.
5. **Explore: layer toggles, filters, and accessible list twin** — `Denver` / `Rides` / `Travel` toggles, neighborhood/vibe/tag filters, synced keyboard list, `prefers-reduced-motion` handling, mobile 44 px targets. Waits on 2, 3, 4.
6. **Explore: launch and public route wiring** — flag on, `STATIC_PAGES`, `render.yaml` rewrite + CSP update, `analytics.py` `_EXACT_PATHS`, `WIDE_ROUTES`, sitemap/prerender, `changelog.md`, smoke check. Waits on 5.

## Ship notes

- No database migration required for MVP (trimmed ride GeoJSON + static seed files; Postgres storage can be added later if admin editing is wanted).
- Story 6 updates `render.yaml` (new `/explore` rewrite and CSP `worker-src` / tile host if external) and `backend/analytics.py`.
- Run `check-entry-chunk.mjs` on Story 4 to verify `maplibre-gl` stays completely out of the main entry bundle.

## Smoke check

- `GET /explore` returns `<title>` for Explore (not the Home fallback).
- `GET /api/public/explore/rides` returns `200`, valid GeoJSON `FeatureCollection`, `ETag` header, and passes `PRIVATE_KEYS` check in `scripts/smoke.sh`.
- Trimmed ride fixtures assert zero coordinates within 805 m of raw start/end points in backend unit tests.
