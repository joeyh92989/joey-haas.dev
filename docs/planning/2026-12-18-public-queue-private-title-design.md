---
type: design
status: done
pr: 1261
issue: 1258
epic: 933
kind: fix
mode: auto
---

# Public queue: hide a new pick whose log title is private (#1258)

Found in the #1255 review (`2026-12-18-watching-queue-followups-design.md`). No migration.

## Problem

`backend/public/queue.py` shows any open `new` slot with a null `title_id`, because such a pick is public TMDB data.
But a new pick's `title_id` stays null even when a log title for the same `(media_type, tmdb_id)` is made after the
build (through the Film log). If that title is private, the admin row says "Private" while the public queue still
lists it as up next.

## Solution (my call)

Join the log title on `title_id` **or**, when the slot has none, on `(media_type, tmdb_id)` (unique,
`ux_watch_titles_tmdb`). Visibility: a title row found either way must be public and unlinked or linked to a public
item (the diary rule). The "no log title, new open pick shows" clause applies only when no title row exists at all.
This only ever narrows visibility except in one case: a slot with a null `title_id` whose title is public by key now
also shows (it already showed while open, and a watched/stopped slot is a public title anyway). The response shape is
unchanged (five keys; pinned).

Also folded in (same area): the build job's 409 reads "A queue build or swap is already running", since a held swap
lock also blocks it.

## Tasks

1. Backend (Sonnet): `backend/public/queue.py` join and docstring; `backend/watching_queue_routes.py` 409 text; tests in
   `backend/tests/test_public_queue.py` (private title made after the build is hidden; public title made after build
   shows; no title row shows; carry/logged null-title_id slot with a private key title hidden; shape pin unchanged) and
   the existing test asserting the 409 text.

## Ship notes

No migration. Smoke: `scripts/smoke.sh`; `/api/public/queue` 200 shape unchanged.

Gemini plan gate: OWED (quota, until 2026-12-21); logged in `~/.claude/docs/planning/gemini-owed.md`.
