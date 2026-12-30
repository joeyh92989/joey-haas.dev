# analytics/

First-party page analytics (#1118): the beacon that records a page view, the
public site-stats read, and the owner's admin read and rollup. No third party,
no IP or user agent stored; a visitor is a daily-salted hash.

## Modules

| Module | Owns |
|---|---|
| `domain.py` | The pure core, no FastAPI or SQLAlchemy: `normalise` (the beacon body), path rules (`_EXACT_PATHS`, `_PATTERNS`, `ITEM_PATH`), what the public read may name (`is_public_path`, `KITCHEN_ENABLED`, `KITCHEN_RECIPES`), automated-agent and referrer allowlists (`public_referrer_name`), `daily_salt`, `visitor_hash`, `cap_key`, `client_ip`, `Stat`, `summarise`, `rollup_day`, `range_start` |
| `routes.py` | `AnalyticsDeps`, `SummaryCache`, `get_deps`, `install`; `POST /api/track` (`track_router`), `GET /api/public/site-stats` (`site_stats_router`), `GET /api/analytics` and `POST /api/analytics/rollup` (admin `router`); the loaders (`load_stats`, `load_summary`, `public_path_filter`) |

`submissions.py` imports the hashing and cap helpers from `domain.py`.

## Rules

- `domain.py` stays pure: no FastAPI, no SQLAlchemy, no I/O. `tests/test_analytics.py` fails if it imports either.
- `main.py` mounts the beacon (`track_router`) and site-stats (`site_stats_router`) at their original lines in its public block, so the `/openapi.json` path order does not change. `install()` includes the admin router only.
- The beacon and site-stats routes are unauthenticated and stay so; the admin router keeps `require_admin`. Never add or drop a route dependency in a move.
- A new public route needs a path in `_EXACT_PATHS` or `_PATTERNS` in `domain.py` (and a reserved slug).
- The public read never shows a referrer host as sent: `public_referrer_name` gives the listed domain for it or a subdomain of it, `google.com` for a Google search host, and nothing otherwise (counted in `referrers_other`). The host comes from the unauthenticated beacon. The admin read keeps full hosts.
- The public read is an allowlist: a new public route also needs a rule in `is_public_path`, or it is counted but never named.
- The public read names a number in a path only when that page exists, since the beacon's caller chooses the digits: a comic's issue, edition or volume page as `public.issues.load_comic_index` lists it, and a year or month page only if a public item has a finish, finished run or play session in it, or it is today's or yesterday's (UTC). A year page is also named when a public comic has a dated read in it (the `reads` rule of `public.comic_reads`); a month page shows no comic reads, so a read names none. The beacon, the admin read and the totals are unaffected.
- `KITCHEN_ENABLED` and `KITCHEN_RECIPES` copy `frontend/src/content/kitchen.js` and `content/recipes/`. Change them in the same PR; `tests/test_analytics.py` fails when they differ.
- No module over 800 lines.

## Tests

`tests/test_analytics.py` (the pure core), `tests/test_analytics_routes.py`
(the beacon, the admin read, the rollup, site-stats). A test that patches a name
in the core uses the full path, for example `analytics.domain.json.loads`.
