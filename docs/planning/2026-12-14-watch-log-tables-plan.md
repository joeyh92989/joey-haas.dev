---
type: plan
status: done
pr: 1139
issue: 1061
epic: 933
kind: feature / fix (data model settled by spike #934)
mode: auto
---

# Watching: the watch log tables and writer

## Problem

The Watching epic (#933) needs a log of films and shows watched, streamed or on disc, before any page can show
one. Spike #934 (`docs/planning/2026-12-14-watching-spike-findings.md`, "What it shows: the model", decisions 1, 3
and 4, and story 2) settled the shape: a title row that may link to a disc item, a row per watch, and one writer
that keeps a linked disc's playthroughs and rating in step. This story adds the tables and that writer. No page,
no route of its own, no TMDB call.

## Scope

In: additive migration 0045 (`watch_titles`, `watches`); their models; `backend/watch_log.py` (pure rules plus the
one writer); routing a linked movie's rating (`PATCH /api/items/{id}`), status control
(`POST /{id}/status`) and playthrough edits (`POST/PATCH/DELETE /{id}/playthroughs…`) through it; link-time
reconciliation; tests. Out: every page and route of stories 3 to 14, TV parsing, the pool and queue, linking from
intake (story 6 calls `link`). No TMDB key or env var is read.

## How it works today (verified)

- `playthroughs.py` is the only writer of `playthroughs`; `apply_status` plans a move with `plan_transition` and
  `sync`s `started_at`, `finished_at`, `times_completed`. Moving to the status the item already has does nothing
  (`plan_transition`: `target == current`), so a rewatch of a finished item must go through `add_past`.
- `is_misclick` deletes an open run instead of closing it when it was opened today, never paused, has no journal,
  and the previous run ended the same way (`playthroughs.py:115-147`). A logged watch is never a misclick.
- `items.rating` is a SmallInteger with a 1 to 10 check (`models.py:166`).
- The item routes are in `items.py:1510-1721`. `PATCH` refuses status fields (`STATUS_FIELDS`).
- `test_migrations.py` compares the migrated schema against the models and runs a downgrade/upgrade cycle, and
  requires a single head.

## Decisions (my call, auto)

- **Tables** (spike decision 1). `watch_titles`: `id` uuid; `media_type` text (`movie`, `tv`, checked);
  `tmdb_id` int; unique `ux_watch_titles_tmdb (media_type, tmdb_id)`; `item_id` uuid nullable, unique,
  `ON DELETE SET NULL`; `title`, `year`, `poster_url`; `snapshot` JSONB (default `{}`); `rating` 1 to 10;
  `seen_before` bool; `state` (`watching`, `finished`, `dropped`, null; shows only); `is_public` bool default true;
  `snapshot_fetched_at`, `created_at`, `updated_at`. `watches`: `id`; `title_id` (cascade); `watched_on` date not
  null; `where_watched` (`disc`, `prime`, `hbo_max`, `disney_plus`, `other`, null); `minutes_in` (null = finished,
  else > 0); `season`, `episode`; `note`; `playthrough_id` (unique, nullable, `ON DELETE SET NULL`); `created_at`.
  Partial unique index `ux_watches_one_open (title_id) WHERE minutes_in IS NOT NULL`: one stopped watch per title.
  Text columns with checks, not Postgres enums: nothing reads them by enum and a check is cheaper to change later.
- **A watch knows its run** (`playthrough_id`), new to the spike's list. It is how the two stay in step without
  matching on dates: deleting a run deletes its watch (`item_delete_run`), and a date edit moves the watch's day.
  The key is `SET NULL`, not cascade: deleting the disc deletes its runs, and the log must keep its history (found
  in Task 4; a test pins it).
- **Stopped watches leave the item alone.** A stopped film is a log row only; the item's runs record finished
  watches. Opening an item run for a stop would date its start on the day of logging and would let the misclick
  rule eat the finish.
- **Finishing a film** (`log_watch`, `minutes_in` None): it closes the title's stopped row if there is one, else adds
  a row. For a linked item: status not finished → `apply_status(FINISHED, on=watched_on)` with the misclick rule
  off; already finished → `add_past(None, watched_on)`. Either way the new finished run is linked to the watch. A
  new keyword, `plan_transition(..., undo_misclick=True)` (passed through `apply_status`), turns the rule off;
  every existing caller keeps the default.
- **The item routes for a linked movie** call `watch_log`: `item_status` (apply_status as today, and when it adds a
  finished run, the stopped row is closed or a `disc` watch is added and linked), `item_add_past` (a dated past run
  adds a linked `disc` watch; an undated one adds none, since `watched_on` is required), `item_edit_dates` (moves
  the linked watch to the run's new finish, or removes it when the finish is cleared), `item_delete_run` (finds
  the run's watch first, then deletes it with the run). An unlinked item takes the routes exactly as today.
- **Rating** (spike decision 4). `set_rating(session, title, rating)` writes the title and the linked item.
  `PATCH /api/items/{id}` with `rating` on a linked movie calls it.
- **Linking** (`link(session, title, item)`): a movie title to a movie item, neither already linked. The title's
  rating, if any, is written onto the item; its finished watches with no run are pushed in date order: `add_past`
  for each but the latest, then the latest as a finish (the `log_watch` rule), each linked to its run. Then
  `item_id` is set. A refused link is a `WatchLogError` (a 422 for later routes).
- **Kind.** Architecture was settled by the spike (its own Gemini gate); this is the feature story that builds it,
  so no separate architecture phase.

## Smoke check

None changes (no route, no public field).

## Plan

1. **Migration and models.** `0045_watch_log.py` and `WatchTitle`, `Watch` in `models.py`. Tests:
   `test_migrations.py` (schema matches models, cycle, one head); a 0045 test that the tables, the unique keys and
   the one-open index exist and are gone after downgrade.
2. **`undo_misclick`.** `plan_transition` and `apply_status` keyword. Tests in `test_playthroughs.py`: a same-day
   replay-then-finish with the rule off is a second finished run.
3. **`watch_log.py`.** The async writer (a planned pure `close_or_add` was never written; `log_watch` and `_log_run` inline which row a finish writes): `log_watch`,
   `set_rating`, `link`, `item_status`, `item_add_past`, `item_edit_dates`, `item_delete_run`. Tests
   (`test_watch_log.py`, real database): first finish → `apply_status` (status finished, one run, watch linked);
   rewatch → `add_past`, `times_completed` 2; finishing a stopped film closes that row; `set_rating` writes both;
   linking pushes rating and watches; refused links.
4. **Item routes.** `items.py` routes call `watch_log` for a linked movie. Tests (`test_watch_log_routes.py`, the
   items router): PATCH rating writes the title; status Finished adds a linked watch; add/edit/delete playthrough
   keep the watch in step; an unlinked movie and a game are unchanged.
5. **Docs.** `backend/CLAUDE.md` note on the log and its one writer; the models' docstrings.

Ship notes: additive migration 0045 (CREATE TABLE and CREATE INDEX only; downgrade drops both tables). Lane H's
closet looks (#1134) merged first as 0044, so this one was renumbered to 0045 (down_revision 0044) with the head pin
in `tests/test_schema_check.py`. No backend route, no public field, no frontend change, no changelog (nothing visible ships).

## Second opinion

Gate: final review (B-tier). Model: gemini-4-neon-high. Conversation: e3c48a32-65b7-42fc-97ef-b104d4e319ad.
Verdict: fix first. Run read-only (no tools run, so no pytest or alembic); each claim was checked against the code.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `unlink_item` leaves `watches.playthrough_id` on the old item's runs, so a later `link` skips them | Critical (judged Important: no data loss) | accepted: unlink clears the title's watch run keys; route test asserts it |
| 2 | PATCH of `external_id`/`external_source` on a linked film does not unlink | Critical | rejected: the link is the disc item (`watch_titles.item_id`), not its external id; a metadata fix on the same disc must keep its log. Revisit in #1062 if a title's `tmdb_id` should be checked against the item |
| 3 | `link` makes no watches for finished runs the disc already has, nor matches same-day pairs | Important | deferred: already a recorded #1062 follow-up (story 6 calls `link`, no route does yet); flagged to Joey |
| 4 | `log_watch` lets a finish dated before a stop overwrite the stop; a backdated finish against a newer open run raises | Important | accepted for the stop (a new row is added, stop stays open); the raise is the documented `PlaythroughError`, kept |
| 5 | Item routes call the writers with no row lock; plan said no route calls them | Important | accepted: status and playthrough routes lock the item row; plan text corrected; title-level locking stays with the #1062 log routes |
| 6 | `add_past` / `edit_dates` accept a future `finished_on`, writing a future watch | Important | noted: an existing playthrough rule (`check_dates` has no upper bound, unlinked items too); `link` refuses such a day cleanly |
| 7 | A run's note does not reach its watch | Minor | accepted: `_log_run` copies it |
| 8 | Tight VARCHAR lengths and missing DB checks in 0045 | Minor | noted: the code checks hold; changing the schema is a follow-up |
| 9 | `link` default `today` is UTC, one day behind a client day | Minor | noted: only without `today`; callers pass it |
| 10 | Doc and docstring drift (`state` writer, `close_or_add`, `models.py:166`); no SET NULL check in the migration test | Minor | accepted: docs and docstring corrected; migration test check noted |

## Finish review

- Opus whole-branch review: nothing critical. Fixed: a PATCH with `rating` and a colliding re-link was a 500
  (the title lookup autoflushed outside `_write_or_conflict`), now a 409 again; a past run added on the item no
  longer swallows a stopped watch, and a status finish dated before the stop leaves it; an undated run later given
  a finish becomes a watch; `link` on a disc with an open run started after the latest watch adds it as a past run;
  a film retyped away unlinks its title (watches stay).
- `/code-review` (medium): the same past-run and dated-run findings, plus: `link` copies the disc's rating onto an
  unrated title; `check_watch` refuses a season or episode below 1 and an episode with no season. Both fixed. The
  PATCH rating 500 it raised cannot happen (the request model bounds rating 1..10).
- Gemini final review: run after the quota reset (see Second opinion); findings 1, 4 (stop), 5, 7, 10 fixed.
- Left for the stories that add the log routes (#1062 on): two concurrent stops or finishes on one title can hit
  `ux_watches_one_open` or the unique `playthrough_id` (lock the title row `FOR UPDATE` or answer 409); `link` does
  not match a logged watch to a finished run the disc already has on the same day, so linking such a pair counts
  the finish twice. The item status and playthrough routes in `items.py` already call `set_rating` and the `item_*`
  functions; they now lock the item row (`_load(..., lock=True)`), but the future log routes (#1062) still must
  serialize two concurrent stops or finishes on one title (lock the title `FOR UPDATE` or answer 409).
