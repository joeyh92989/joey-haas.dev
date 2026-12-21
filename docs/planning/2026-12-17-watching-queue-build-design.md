---
type: design
status: done
pr: 1247
issue: 1069
epic: 933
kind: feature (backend, additive migration, job route)
mode: auto
---

# Watching: the weekly queue build (#1069)

Story 10 of epic #933. Spike: `2026-12-14-watching-spike-findings.md` (decisions 2, 6, 8, 9, 11). Reads the
streaming pool (#1068) and the watch log (#1062, #1064, #1067); writes this week's queue. No UI (stories 11
and 12 read it).

## Scope

- Migration **0050** (revises 0049): `watch_queue_slots`. Additive; downgrade drops the table.
- `backend/watching_queue.py`: a pure packer and scoring, plus a one-transaction writer.
  `backend/watching_queue_routes.py`: `POST /api/watching/jobs/queue` (admin router; the job token passes on
  `JOB_ROUTES` only), wired as the pool job is: `items.JOB_ROUTES`, `test_job_token.py` (`EXPECTED`,
  `_real_app()`), `nightly.yml` (weekly block, right after `watching-pool`, `watching_queue` force input).
- Nightly summary: a step whose body carries `skipped` is listed as "skipped", not "ok" (known gap from
  #1068). Folded in because it is a few lines in the same `call()` block.

Out of scope: the admin and public pages, availability re-check at open time (story 11), any model call.

## Decisions (my call)

1. **Capacity** is three 60-minute slots. Each queue entry has `slots_used` (1 to 3) and `position`.
2. **Carry-overs first**: a film with an open stopped watch (uses `ceil(remaining / 60)`, at least 1, at most
   3, where remaining = runtime minus `minutes_in`), then each `watching` show's next episodes. Episodes fill one
   slot by runtime: take consecutive next episodes while the total stays within 60 minutes, at least one.
   Next episode follows `watch_log` progress (highest `(season, episode)` outside season 0). A show with no
   known next episode (past the last) is skipped. Carry-overs that no longer fit capacity are kept in order
   until the three slots are full; a carry-over is never dropped silently, the rest simply wait.
3. **New picks** come from `streaming_pool` titles not already in the log as finished, seen-before, dropped or
   carried over, and not a disc-linked duplicate. A film takes `ceil(runtime / 60)` slots, at most 3; a show
   starts at its first episode and takes one slot. Greedy by score, skipping candidates that do not fit the
   remaining slots, until full or none fit.
4. **Scoring** reuses `picker.quality` (community score) and the existing taste/facet machinery where it
   accepts pool items. While the profile is empty (no reference titles) the score is community score only. A
   TV `Strategy` lives in the queue module, outside `STRATEGIES`. Similarity is not used (games only).
5. **Workout-fit term**: multiplies the score down for a runtime misfit (a film over 150 minutes, or an episode
   over 75 minutes; small, documented constants) and for a subtitled title (`original_language` not `en`).
   Marks down, never excludes.
6. **Failed build keeps last week's queue.** The build computes everything first; the swap (delete all, insert)
   is one transaction, rolled back on error. An empty pool is a 200 `{ok: true, skipped: "pool empty"}` and
   leaves the queue alone. A build that raises is a 502 with the old queue kept.
7. **Route**: unconfigured is not relevant (no TMDB call: the build reads Postgres only). A held lock is a 409.
   `db.release_transaction` before the build's long reads is not needed with no external calls; the writer
   commits once. No model call, no secret or `render.yaml` change.
8. **Privacy**: the queue table is admin-only. Services (`services` from the pool) are stored for the admin
   page and the availability re-check but story 12 must never expose them. Nothing here is public.
9. **Slot row** columns: `id`, `position`, `kind` (`carry` or `new`), `media_type`, `tmdb_id`, `title_id`
   (nullable FK to `watch_titles`, `ON DELETE SET NULL`), `slots_used`, `season`/`episode`/`episodes` (the next
   episode(s), shows only), `minutes` (planned runtime), `score`, `reason`, `services` (JSONB), `snapshot`
   (JSONB: title, year, poster), `status` (`open`, `watched`, `stopped`, `swapped`, `skipped`, default `open`),
   `built_at`. Status moves belong to story 11.

## Files

`backend/migrations/versions/0050_watch_queue_slots.py`, `backend/models.py`, `backend/watching_queue.py`,
`backend/watching_queue_routes.py`, `backend/main.py`, `backend/core/auth.py` or wherever `JOB_ROUTES` lives,
`.github/workflows/nightly.yml` and its README, `backend/README.md`, `backend/CLAUDE.md`.

## Tests

`test_migrations.py` (0050 cycle); `test_watching_queue.py`: packer (carry-overs first, film slots by runtime,
cap 3, episode filling, progress ordering), scoring (empty profile ranks on community score, workout-fit
markdown), swap and rollback keeping the old queue, the route end to end (200 build, skipped on empty pool,
409, 401, 502 keeps queue); `test_job_token.py`.

## Smoke check

Deploy: migration 0049 to 0050 applies; `smoke.sh` unchanged (no public route). After merge the route answers
`skipped` on an empty pool when called with the job token (not called by hand; nightly does it).

## Second opinion

Gemini plan gate owed (quota), logged in `~/.claude/docs/planning/gemini-owed.md`.

### Catch-up review, 2026-12-21

Gate: final review (catch-up 2026-12-21, batched with PRs #1245, #1247, #1239). Model: gemini-4-neon-high. Conversation: 9d1531bd-ffa9-4cdd-a047-6eeea4611984. Verdict: fix first. No denied actions. Gemini could not run pytest, alembic or reach TMDB, so migration behavior and live movie discover were not checked. Dispositions were verified by reading main (a2218df5); nothing was reverted or fixed in this run.

| Finding | Severity | Disposition |
|---|---|---|
| Taste profile is always empty: `WatchTitle.snapshot` is never written, so log titles have no facets | Critical (Gemini) | accepted: bug #1283 (not auth, secrets or data exposure) |
| `classify` reads runtime and season counts from `WatchTitle.snapshot` only, so carry-over films take 120 minutes and shows never roll seasons | Critical (Gemini) | accepted: same root cause, bug #1283 |
| `nightly.yml` `has("skipped")` check runs before `.ok == false`, so `skipped: null` would misclassify | Important (Gemini) | rejected: both job routes use `response_model_exclude_none`, so `skipped` is a string or absent |
| Stray `\|` splits the nightly row of `.github/workflows/README.md` into 4 columns | Important (Gemini), Minor (checked) | noted: the row has 5 pipes where 4 are expected; rendering only |
| `pack` lets a 1-slot new pick go ahead of a waiting 2-slot carry-over | Important (Gemini) | rejected: `pack`'s docstring says a carry-over that no longer fits waits |
| `build_queue` answers 502 for any exception | Important (Gemini), Minor (checked) | noted: the body says the old queue stays; nightly treats it as a warning either way |
| Migration 0050 lacks range CHECKs; test misses the status CHECK and `ON DELETE SET NULL` | Important (Gemini), Minor (checked) | noted |
| Double load of titles and watches; `by_id` rebuilt per media type; `bool` accepted as year | Minor | noted |
| Comment drift in `nightly.yml` and the plan doc's `JOB_ROUTES` path | Minor | noted |

## As built (deviations and calls)

- Taste is the watch log's only (`load_log_items`); disc items Play Next also reads are not, so the queue's
  profile can be empty while Play Next's is not. Widening it is a small follow-up if wanted.
- Carry-over `score` is a fixed 100 (they always lead); only new picks carry a real score.
- A title with no fetched detail uses 120 minutes (film) or 45 (episode). A new show's episodes are filled from
  S1E1 by runtime like a carry-over's, so `episodes` can exceed 1 while it still takes one slot.
- A carry-over that does not fit the remaining slots is skipped for this week and a smaller later one may take
  them; it stays in the log, so it carries again next week.
- Excluded from new picks: any logged title that is finished, seen before, dropped, disc-linked or a
  carry-over. A logged show with no state is not excluded only when it has no watches.
- Route: any exception in the build or the swap is a 502 (session rolled back, old queue kept). Response body
  is `{ok, entries, slots_used, carried, new}`.
- `status` check values are `open, watched, stopped, swapped, skipped`.
