---
type: design
status: done
pr: 1254
issue: 1071
epic: 933
kind: UI feature (public GET, public page, route gates)
mode: auto
---

# Watching: the public queue view (#1071)

Story 12 of epic #933. Follows the Watched diary (`2026-12-14-watched-diary-design.md`, #1063) for the gates and
privacy rules; reads the queue #1069 builds. Mockups (out of git): `docs/planning/mockups/2026-12-17-watching-queue-public/`.
Based on the #1070 branch (it adds the shared `JustWatchCredit`); rebased onto `main` once #1070 merges.

## Design direction (my call): A, rows

One 45rem column of rows like the Watched diary: 56px poster (letter tile when there is none), title and year, Film
or Show, a state pill at the row end ("Up next", "Watched this week", "Paused"); lede "The films and shows I've
queued for this week, three at most. The queue is rebuilt every Monday night."; `SpineHeader` with a new
**"This week"** tab after Watched; `PageHeader` with one `h1`. B (drawn slot track) puts the scheduler's slot budget
on a public page and does not survive at 400px. Rulings on the designer's open choices: queue-position order; no
slot hint; titles are not headings and not links (parity with the diary); credits (the shared `TmdbCredit` and
`JustWatchCredit`) show whenever entries are on screen, never in loading, error or empty states; letter tile as the
poster fallback; no "week of" date.

## Privacy (the centre)

`GET /api/public/queue` -> `{entries: [...]}`, each entry exactly `{title, year, poster_url, media_type, state}`
(`media_type` is `film` or `show`; `state` is `up_next`, `watched` or `paused`).
Never: the service or `services`, `reason`, `score`, minutes, episodes, slot counts, `tmdb_id`, ids of any log or
queue table, `note`. A Pydantic response model with only those fields enforces it; tests assert on the raw JSON text.
Rules: slot status `open` -> up_next, `watched` -> watched, `stopped` -> paused; `swapped` and `skipped` are never shown.
A slot whose `title_id` is set is left out when `watch_titles.is_public` is false or its linked item is private (same
rule as the diary: one shared helper if the diary's is reusable, else mirrored with a test pinning both). A new pick with
no `title_id` is public TMDB data and shows, but only a `new` slot still `open`: `title_id` is ON DELETE SET NULL, so a carry-over or logged slot with none may be a deleted private title and is hidden. Queue position order. Outside the public-next cache, no revision triggers,
no migration.

## Decisions

- Acting on a new pick creates a log title that starts private (#1153), so `watched` and `paused` entries appear
  publicly only for titles Joey already made public. Intended; never widen it.

## Scope

Backend (implementer A): `backend/public_queue.py` loader and model, the route in `public.py`,
`item_slugs.RESERVED` (`queue`), `analytics.py` allowlist (`/shelf/queue`), `render.yaml` (one static rewrite rule
only; anything else in `render.yaml` is an always-stop), `scripts/smoke.sh` (route 200 with `entries`, no key matching
a separate `QUEUE_PRIVATE_KEYS` (`services|reason|score|slots_used|minutes|season|episode|episodes|built_at|id` and more) used only for the queue body, not a widened `PRIVATE_KEYS`: that pattern scans bodies that legitimately send `minutes` (the diary) and `score` (pick-for-me); the prerendered
`/shelf/queue` title), tests (`test_public_queue.py`, `test_item_slugs.py`, analytics allowlist test), docs.
Frontend (implementer B): `pages/WatchedQueue.jsx` (or the repo's naming for public pages), data hook, tab in
`SpineTabs`, `pageTitles`, `pages.js`, `App.jsx` route, prerender list and test, entry-chunk pins, design-system Names
row, unit and e2e tests, changelog entry. Mirror exactly the file list of the Watched diary commit and of commit
`bda7404f` (Taste Match), both named in the diary plan.

Out of scope: admin changes, any availability or service on a public surface.

## Tests

Backend (real database): the raw JSON contains none of `services`, `reason`, `score`, `where_watched`, `note`,
`tmdb_id`, the seeded service names and reason text; each entry's key set equals exactly the five fields; a private
title, a title linked to a private item, `swapped` and `skipped` slots are absent; a public-item-linked title and a
pool pick are present; states map; position order; no auth needed; the route sits in `test_rest_response_models` pins.
Frontend: renders title, year, media type, state and nothing else (a fixture with extra fields renders none of them);
loading, error (Try again), empty; credits only with entries; e2e with the API mocked, axe in both themes, 44px on a phone.

## Smoke check

`smoke.sh`: `/api/public/queue` 200 with `entries` and no `PRIVATE_KEYS` key; `<title>` of `/shelf/queue`. No existing
pinned title changes.

## Second opinion

Gemini plan gate owed (quota), logged in `~/.claude/docs/planning/gemini-owed.md`.

### Catch-up review, 2026-12-21

Gate: final review (catch-up 2026-12-21, PR #1254 merged as d9ac3313). Model: gemini-4-neon-high. Conversation: 9751f53f-5c74-4fd3-8ff6-03baa39c9a83 (batched: PRs #1228, #1237, #1254). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | A private TMDB movie item with no log title still lets a matching new or open slot show publicly; the plan predates #1258 | Important (Gemini); Minor (verified: the queue shows title, year and poster only, and reveals no ownership) | noted; the #1258 half is already fixed on main (PR #1261) |
| 2 | Public copy says "Monday night"; the job runs Sunday evening in Denver (00:17 UTC Monday) | Important (Gemini); Minor (verified, copy) | noted: copy fix to queue |
| 3 | `smoke.sh` uses a grep denylist and lacks 401 checks for the admin queue routes | Important (Gemini); Minor (verified) | noted |
| 4 | A hidden title stays in the public cache for up to 6 minutes | Important (Gemini); Minor (verified: the same cache as every public route) | noted |
| 5 | `isinstance(year, int)` accepts `bool` | Minor | noted |
| 6 | API and UI disagree on blank titles and non-http poster URLs | Minor | noted |
| 7 | Tests skip real recheck snapshots and key pinning | Minor | noted |
| 8 | Letter-tile fallback is case-sensitive and has no image error fallback | Minor | noted |
| 9 | The credit line shows for carry-only queues; plan names stale paths | Minor | noted |

Bugs filed: none.
