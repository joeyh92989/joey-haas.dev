---
type: design
status: done
pr: 1259
issue: 1255
epic: 933
kind: fix + small UI
mode: auto
---

# Watching queue: follow-ups from #1070 and #1071 (#1255)

Closes the loose ends the lane report left on the admin queue (PR #1252) and public queue (PR #1254). Plan docs:
`2026-12-17-watching-queue-page-design.md`, `2026-12-17-watching-queue-public-design.md`. No migration.

## Decisions ("my call", auto mode)

1. **Reason vs recheck contradiction.** A recheck rewrites `services` but leaves a new pick's `reason` ("On hbo max; 120
   minutes"). Fix on the backend, so the stored row is true: after a recheck, a `kind="new"` slot's reason is rebuilt
   from its services by the same function the build uses (`watching_queue.reason_for`): "On <services>; ..." when some
   pool service carries it, "Not on your services now; ..." when none does. Carry reasons name no service and stay.
2. **Other-service titles.** Kept as is: recheck maps to pool services only, and "no longer on your services" is correct
   for a title on a service Joey does not have. Do not widen the pool. The copy is already about Joey's services, not
   streaming ("It was not on any of your services when checked just now."); a test pins that wording so it cannot drift
   to "left streaming".
3. **Races.** Swap takes the existing queue-build lock (`app.state.watching_queue.lock`, the one the weekly job holds;
   convention of `core.deps.require_lock`, ADR 0012) for its whole run: a swap while a build runs, or while another swap
   runs, answers 409 "The queue is being rebuilt or swapped; try again." Two swaps of different slots could otherwise
   pick the same pool title. The build already 409s on a held lock, so it also yields to a swap. Tested with held-lock
   cases and two concurrent swaps.
4. **Double-logged episodes.** `_planned_episodes` drops episodes the title already has a watch row for (season, episode),
   so an episode logged through the Film log after the build is not logged twice. If all are already logged, nothing is
   logged and the slot still closes as watched.
5. **Per-entry recheck: out of scope.** The page rechecks all open entries once on open (at most three lookups, one
   admin). A per-entry control adds a route, a button and states for no gain. Left as is, noted here.
6. **Make public (Joey, 2026-12-18).** Visibility stays as built: a title acted on from the queue starts private and
   only goes public when Joey says so; nothing widens it. The admin queue row had no way to do that. Admin `EntryOut`
   gains `title_id` and `title_public` (null until a log title exists); a row whose title exists and is private shows a
   quiet "Make public" button that calls the existing `PATCH /api/watch/titles/{id}` (`setTitlePublic`); a public title
   shows "Public" with "Make private". UI direction (my call): a small ghost button in the row's action area, text
   state beside it, not a toggle switch, no confirm (reversible). If the title is hidden by a private disc item, the
   answer's `hidden_by_item` shows a plain note "Still hidden: its disc is private." The public queue route is
   untouched and still returns exactly `{title, year, poster_url, media_type, state}`.

## Privacy

Never widens: no code path in this PR sets `is_public` true except Joey's explicit button. The public queue shape and
visibility rule do not change (a test pins the keys). `title_id` and `title_public` are on the admin route only.

## Tasks

1. Backend (Sonnet): `watching_queue.reason_for` + recheck rewrite; swap lock; `_planned_episodes` dedupe; `EntryOut`
   `title_id`/`title_public`. Files: `backend/watching_queue.py`, `backend/watching_queue_admin_routes.py`,
   `backend/tests/test_watching_queue_admin.py`, `backend/tests/test_public_queue.py` (shape pin only), backend READMEs.
   Tests: reason after recheck (on, off), swap 409 on held lock, two concurrent swaps, episode dedupe incl. all-logged,
   title_public values.
2. Frontend (Sonnet): `QueueRow.jsx` Make public / Make private control, `WatchQueue.jsx` handler,
   `lib/watchQueue.js` typedef, tests, e2e fixture, `frontend/changelog.md` entry. Files owned: those only.

## Ship notes

No migration. Smoke check: `scripts/smoke.sh` (167/0 expected); admin queue routes 401 signed out; public queue view
unchanged for private titles.

Gemini plan gate: OWED (quota, exhausted until 2026-12-21); logged in `~/.claude/docs/planning/gemini-owed.md`.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1259 merged as d14cccb6; batched with PR #1261). Model: gemini-4-neon-high. Conversation: 65dad71b-186b-4663-9dc9-c21253831712. Verdict: fix first. No denied actions. Findings checked against main; nothing was changed. Every finding is admin-only UI, test or doc quality; none changes what a public route returns.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `EntryOut` omits `hidden_by_item`, so the queue row can read Public for a title hidden by a private disc | Important (Gemini); Minor (verified, admin display only) | noted |
| 2 | `watched` with every episode already logged skips the future-date check and drops the note | Important (Gemini); Minor (verified, admin only, no data lost) | noted |
| 3 | The plan's `_planned_episodes` rationale is wrong (the film log is film-only) | Important (Gemini); Minor (verified, doc) | noted |
| 4 | `watched`, `stopped` and `skip` do not take the queue lock a build holds | Important (Gemini); Minor (verified: the window is the weekly job's few seconds, one admin action) | noted |
| 5 | `swap` reaches `app.state.watching_queue` across routers, against ADR 0012 | Important (Gemini); Minor (verified) | noted |
| 6 | The e2e fixture never renders `TitleVisibility` | Important (Gemini); Minor (verified, test gap) | noted |
| 7 | A 409 from the title PATCH reads "A refresh is already running" | Minor | noted |
| 8 | `TitleVisibility` ignores `busy` and has no status line | Minor | noted |
| 9 | Plan lists a 401 smoke check that does not exist | Minor | noted |
| 10 | `reason_for(minutes or 0)` could print "0 minutes" | Minor | noted |

Bugs filed: none.
