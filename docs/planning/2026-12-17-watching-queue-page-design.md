---
type: design
status: done
pr: 1252
issue: 1070
epic: 933
kind: UI feature (backend routes, admin page)
mode: auto
---

# Watching: the admin queue page (#1070)

Story 11 of epic #933. Reads and acts on the queue #1069 builds (`watch_queue_slots`). Mockups (out of git):
`docs/planning/mockups/2026-12-17-watching-queue-page/` (`direction-a.html`, `direction-b.html`, `NOTES.md`).

## Design direction (my call): A, the list

One "This week" panel, one row per entry, every action on the row, like the Film log diary. B (drawn slot track)
costs a selection state and a second tap for little: the queue holds at most three entries. A gives a slot meter
("2 of 3 used") and per-row slot pips. Reuses the Film log's row, poster, pills, status line and `Panel`.
**"Opening a slot re-checks availability" is read as: when the page opens, one re-check call covers every open
entry (at most three TMDB lookups).** Stated in the PR.

## Scope

Backend (admin router, `/api/watching/queue`), no migration (a re-check rewrites the slot's existing `services`):

| Route | Does |
|---|---|
| `GET /api/watching/queue` | `{built_at, slots_total: 3, slots_used, entries: [...]}`; entries are slots with status `open`, `watched` or `stopped` in position order (swapped and skipped are hidden). Entry: `id, position, kind, media_type, tmdb_id, title, year, poster_url, slots_used, minutes, season, episode, episodes, reason, status, available` (`available` is false only when `services` is empty and a re-check ran; `null` before one) |
| `POST /api/watching/queue/recheck` | For each open entry one `TmdbSource.watch_providers` lookup (US, `flatrate`) against `POOL_SERVICES` provider ids; rewrites `services`. 200 `{ok, skipped?: "tmdb not configured", checked}`. One failed lookup leaves that entry unknown, never marks it gone |
| `POST /api/watching/queue/{id}/watched` | `{watched_on, rating?, note?}`: logs through `watch_log.log_watch` (a show: each planned episode, in order) and `set_rating`; status `watched`. 422 on `WatchLogError`; 409 when the entry is not `open` |
| `POST /api/watching/queue/{id}/stopped` | `{minutes_in}`, films only (422 for a show); `log_watch` stopped; status `stopped` |
| `POST /api/watching/queue/{id}/swap` | Replaces an `open` entry with the best scored pool candidate that fits `slots_used` and is not already queued or logged; the old row becomes `swapped`, the new one takes its position. 409 with `{detail}` when none fits |
| `POST /api/watching/queue/{id}/skip` | "Not this week": status `skipped` |

`TmdbSource.watch_providers(media_type, tmdb_id)` is new (parsed against a recorded shape in
`tests/fixtures/watching/`; a minimal fixture is added if none holds a standalone response).

Frontend: `pages/WatchQueue.jsx` at `/admin/watching/queue`, `lib/watchQueue.js`, a Wrap up sheet for films and
shows (date, 1 to 10 rating, one-line note; the games `WrapUpSheet` is game-specific so it is not reused), the
"Stopped here" inline minutes prompt, the unavailable state ("No longer on your services", Swap primary, progress
kept; Watched stays, Stopped here goes), empty state ("The queue builds Monday night."), credits: the existing
`TmdbCredit` plus a new text-only JustWatch line ("Streaming availability from JustWatch."), `adminAreas.js` entry
"Queue", the lists the research found (`adminAreas.test.js`, `App.test.jsx`, `AdminShell.test.jsx`,
`check-entry-chunk.test.mjs`), unit tests, an e2e spec, a changelog entry.

Out of scope: the public view (#1071), any change to the build job.

## Decisions

- A watched or stopped entry stays on the page with its pill and still counts as used slots until the next build.
- Swap with no candidate that fits: the button shows the reason and is disabled after a 409.
- `services` never leaves the admin router. No public route is added.
- Plain read errors show the Film log's error treatment; TMDB unconfigured on re-check is silent (no error).

## Tasks

1. Backend (implementer A): routes, `watch_providers`, tests (`test_watching_queue_admin.py`, source test), README
   and `backend/CLAUDE.md` notes. Files: `backend/watching_queue_admin_routes.py`, `backend/watching_queue.py`
   (a `pick_swap` helper only), `backend/sources/tmdb.py`, `backend/main.py`, tests, docs.
2. Frontend (implementer B, in parallel; builds against the contract above with mocked fetches): all files under
   `frontend/`, plus `frontend/changelog.md`.
3. e2e spec and mocks once both land; full checks.

## Smoke check

No new public route. After deploy the admin page is auth-gated; `smoke.sh` unchanged. Prerender list is derived
from `ADMIN_AREAS`.

## Second opinion

Gemini plan gate owed (quota), logged in `~/.claude/docs/planning/gemini-owed.md`.
