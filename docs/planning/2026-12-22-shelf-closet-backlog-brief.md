---
type: brief
status: planned
issue: [1287, 1288, 1289, 1295, 1296, 848]
---

# Shelf & Closet backlog: seven candidate epics

Light codebase dig and epic/spike scoping for the next round of Shelf, Watching, 3D Bedroom, and Closet work (2026-12-22). Filed 2026-12-22; see Filed as, at the end. Where an issue and this brief differ, the issue is right.

## 1. Shelf & Watching

### 1a. Cross-media `/now` and Year in Review (`/shelf/year/:year`)

- **Current state:** `frontend/src/pages/Now.jsx` reads build-time snapshots (`items`, `next`, `meta`) with zero API calls and covers games only. `frontend/src/pages/YearInReview.jsx` uses `useSnapshotThenLive('items')`, `usePublicDiaryState`, and `SaveCardButton` (`renderYearCard`). Public `/shelf/watched`, `/shelf/queue`, and `/shelf/comics` already exist.
- **Light scope:**
  - Extend build-time snapshots with public Watching (diary + weekly queue) and Comics activity so `/now` stays zero-API-call.
  - Add Reading and Watching sections to `Now.jsx` and cross-media stat tiles/highlights to `YearInReview.jsx`.
  - Update `renderYearCard` to support cross-media totals cleanly.
  - Keep private films, notes, and streaming providers strictly out of snapshots (`smoke.sh` and `#1258` guardrails).
- **Spike (2h): Cross-media snapshot shape & privacy check** — Define the minimal public snapshot diff for Watching and Comics, verify `smoke.sh` privacy checks stay green, and sketch the updated `/now` and Year in Review Library Card layouts.

### 1b. Board Games (`sources/bgg.py`) & Game Night Picker

- **Current state:** `backend/sources/bgg.py` stubs `BggSource` (`ItemType.BOARDGAME`) and returns `configured() -> False` until `BGG_TOKEN` is registered and XML parsing is built against recorded fixtures (open item in `CLAUDE.md`).
- **Light scope:**
  - Register the app at `boardgamegeek.com/using_the_xml_api`, set `BGG_TOKEN`, record real XML search/thing fixtures, and implement `_parse_search` and `_parse_detail` in `backend/sources/bgg.py`.
  - Persist `min_players`, `max_players`, `playing_time`, and BGG `weight`.
  - Add public/admin Board Games shelf views and a client-side **Game Night** picker mirroring `/shelf/next#pick-for-me`.
- **Spike (2h): BGG token registration & XML fixture recording** — Obtain `BGG_TOKEN`, record live XML API2 responses into `backend/tests/fixtures/`, and verify rate limits, `202` queued responses, and field mapping.

### 1c. Live Watching & Comics Hooks in the 3D Bedroom (`/shelf/3d`)

- **Current state:** `frontend/src/pages/Shelf3D.jsx` loads owned games via `useGamesShelf({ ownedOnly: true })` and wires `RoomRail`, `RoomFacts`, `RoomStrip`, `RoomWantList`, the lamp toggle, time-of-day lighting, and the CRT TV (`/daily` fallback).
- **Light scope:**
  - Feed lightweight snapshot slices for `/shelf/queue` and active `/shelf/comics` into `useShelfBody`.
  - Add 1–2 low-poly interactive props (e.g., a "This week" tape/disc stack or poster beside the TV linking to `/shelf/queue`, and a comic stack linking to `/shelf/comics`).
  - Mirror new room targets in `RoomRail` and `RoomFacts` for keyboard, phone, and poster-fallback parity.
- **Spike (2h): 3D bedroom cross-media props & perf budget** — Prototype 1–2 low-poly props, measure mobile frame-time/draw-call impact under `useQuality` / `isSoftwareGL`, and confirm focus order and poster fallback.

### 1d. Film/TV Mode for Shelfle (`/daily`)

- **Current state:** `frontend/src/pages/Daily.jsx` is 100% static/client-side (`readSnapshot('items')`, `DAILY_SALT`, `dailyStorage.js`, `dailyArchive.js`), grading guesses on platform, year, genre, and size.
- **Light scope:**
  - Export public watched films/shows (type, year, runtime/seasons, genres, rating) into a static snapshot file.
  - Parameterize `lib/daily.js` grading columns and share grid by mode (`games` vs. `watched`).
  - Namespace `localStorage` keys in `dailyStorage.js` and `dailyArchive.js` so streaks stay independent.
- **Spike (1–2h): Shelfle Watched pool size & grading rules** — Audit public watched pool size and repeat-window math, design the 4–5 grading columns, and decide between a permanent toggle vs. weekend-only round.

## 2. Closet

### 2a. Public Closet Interactive Sandbox (`/closet/how`)

- **Current state:** `frontend/src/pages/IntakeDemo.jsx` proves the static-replay sandbox pattern (`content/intakeDemo.js`, zero API/model calls, reduced-motion support). `backend/closet/domain.py` and `backend/closet/trip.py` are pure and deterministic; ADR 0011 forbids admin class modules in public route chunks.
- **Light scope:**
  - Build a synthetic, sanitized 15–20 piece fixture wardrobe (no personal photos or private data).
  - Add a public route (e.g., `/closet/how`) letting visitors adjust weather/occasion in a client-side What-if picker and watch the rule funnel and capsule packing solver run.
  - Keep public route chunks cleanly isolated from `/admin/closet` modules (ADR 0011).
- **Spike (2–3h): Closet sandbox execution model & ADR 0011 check** — Decide between porting a minimal deterministic rule-funnel/set-cover subset to JS vs. precomputing fixture scenarios, and verify `npm run build` chunk-isolation checks stay green.

### 2b. Destination Forecasts on Closet Trips (`/admin/closet/trips`)

- **Current state:** `backend/closet/trip.py` (`TripDay(day, occasion, low, high)`) uses hand-typed temps with `WeatherRead(..., wet=False, snow=False, forecast=False, typed=True)`. `backend/weather.py` already has `fetch_hourly(client, lat, lng)` against NWS (`api.weather.gov`), kept off page GET paths per `test_physical_imports.py`.
- **Light scope:**
  - Store optional destination label and `(lat, lng)` on saved trips.
  - Fetch multi-day forecast (low, high, precip/snow) on save/refresh—never on a page GET—and pass `wet`/`snow` into `TripDay` / `plan_trip` so rain/snow layers pack automatically.
  - Fall back to seasonal climate norms or typed temps for international trips or dates beyond NWS's ~7-day window.
- **Spike (2h): Trip weather source (NWS vs. Open-Meteo) & fallback** — Evaluate NWS (US-only, ~7 days) vs. Open-Meteo (keyless, global + historical climate norms), record a fixture response, and verify `test_physical_imports.py` boundaries.

### 2c. Sell/Donate Listing Helper & Recoup Tracking in Closet Review

- **Current state:** `backend/closet/review_routes.py` handles `keep`/`pack`/`sell`/`donate`/`mark_sold`, returns `listed` garments with `product_price` and `has_image` (with cutout support), resolves garment/profile `size`, and tracks `GarmentDecision` rows with single-level undo.
- **Light scope:**
  - Add a "Draft listing" panel on `listed` garments in `AdminClosetReview.jsx` (and `AdminGarment.jsx`) generating copy-ready title, description (brand, category, color, size, notes), and suggested ask from `price_paid`/`product_price`.
  - Add one-click download of the garment's cutout PNG (falling back to the original photo when cutout is rejected/off).
  - Add optional `sold_price` on `POST /garments/{id}/sold` and surface net recouped spend in Closet Insights.
- **Spike (1–2h): Listing copy fields & `sold_price` schema** — Audit `GarmentOut` / cutout URL fallbacks and confirm whether `sold_price` belongs on `garment_decisions` or `garments` via an additive migration.

## Filed as

| Section | Issue | Note |
|---|---|---|
| 1a Cross-media `/now` and Year in Review | Epic #1287, spike #1292 | No Watching data in a snapshot before #1277 is fixed |
| 1b Board games | Not filed | #908 was closed as not planned on 2026-12-13: decided against board games on the shelf |
| 1c 3D bedroom props | Spike #1295, under #820 | Overlaps #858 |
| 1d Shelfle Watched | Epic #1288, spike #1293, both `deferred` | Needs 30 public films; the diary had 0 on 2026-12-22 |
| 2a Closet sandbox | Epic #1289, spike #1294 | |
| 2b Trip forecasts | Comment on #848 | After #1290 and #1291 |
| 2c Listing draft and sold price | Spike #1296, under #366 | |

## Second opinion

Epic gate, `gemini-4-carbon-medium`, conversation `150313d3-ce80-4674-a1aa-8b86b56a51bb`, 2026-12-22.
Verdict: fix first. It read the drafted issues for this brief and for `2026-12-21-closet-trips-brief.md`.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Shelfle Watched: the public diary is films only, with no genres, runtime or id | Critical | Accepted: films only, waits on #1283, deferred on pool size |
| 2 | A Watching snapshot keeps showing a title after it is made private, and the nightly and smoke checks miss it | Critical | Accepted: spike criteria added, waits on #1277 |
| 3 | Comics have no read date; the year page and its card are hidden with no finished games | Important | Accepted |
| 4 | Trip conditions: old saved trips, warnings after a swap, derived hamper state, undecided wet rule | Important | Accepted; the wet rule is settled in the plan, before building |
| 5 | Trip variety: top re-wear rule undefined, page and schema work unnamed | Important | Accepted; "Pack light" stays open for the plan, as the brief asks |
| 6 | Forecast fetch inside a trip save holds a row lock across HTTP | Important | Accepted: its own action, stored on `closet_trips` |
| 7 | The listing spike ignored the Sell checklist, WebP photos and the active-only insights | Important | Accepted; where `sold_price` lives stays the spike's decision |
| 8 | The build check does not prove a chunk has no admin closet code; rain changes nothing in the rules | Important | Accepted |
| 9 | The 3D room already loads `next`, and has no clickable places on a phone | Minor | Accepted |
| 10 | Docs conventions missing from the spikes; Watching issues not linked | Minor | Links accepted; conventions rejected, since the `docs` CI job checks them |
