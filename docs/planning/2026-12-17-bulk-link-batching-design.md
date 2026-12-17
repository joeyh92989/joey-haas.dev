---
type: design
status: done
issue: 1230
pr: 1233
epic: 933
kind: fix
mode: auto
---

# Batch watch-title linking in bulk import (#1230, epic #933)

Gemini plan gate skipped: weekly quota exhausted until 2026-12-21; owed (`gemini-owed.md`).

## Problem

PR #1228 (#1065) links a TMDB film to its watch title in `commit_items`, one `watch_log.link_new_item` per
created item. The review estimated 8-11 extra queries per film. That was an estimate; it is measured below.

## Measurement (local Postgres, `tests/test_bulk_link_cost.py`)

| N | mode | statements | per item | seconds |
|---|---|---|---|---|
| 200 | linked (TMDB) | 2603 | 13.02 | 0.51 |
| 200 | baseline (manual) | 203 | 1.01 | 0.09 |
| 1000 | linked (TMDB) | 13004 | 13.00 | 2.24 |
| 1000 | baseline (manual) | 1004 | 1.00 | 0.49 |

Per linked film at N=1000: 9 SELECT, 1 INSERT, 1 UPDATE, 1 SAVEPOINT, 1 RELEASE. Linking adds a flat 12
statements per film (the estimate was right); cost is linear. The baseline has its own 1 SELECT per item
(`seed_rows` / `sync_marks`), out of scope.

## Decision: batch

Bar: 30 s (the repo documents no request timeout beyond Render's 100 minutes, `backend/CLAUDE.md`; a
browser and a human waiting want 30 s). Local latency is about 0.17 ms per statement; Neon is assumed at
2-5 ms per round trip (assumption, not measured). 13,004 statements x 2-5 ms = 26-65 s for 1,000 discs, over
the bar at the low end; the 12k linking statements alone are 24-60 s. So batch.

## Solution

In `commit_items`, after the items are created and seeded:

1. Collect the eligible items (the guard the old per-item `link_new_item` used, factored as `watch_log.tmdb_movie_id(item)`).
2. One chunked `INSERT ... ON CONFLICT DO NOTHING RETURNING tmdb_id` over all eligible ids, ascending, creates the
   missing titles (title, year, poster from the item); RETURNING records which ids this call created.
3. One ordered `SELECT ... ORDER BY tmdb_id FOR UPDATE` (chunked ascending) locks and reads back every title,
   including any a racing writer made.
4. Each item is linked. A title this commit just created has no watches and no rating, so for an item with no
   finished run and no existing title rating the link is only: `is_public = title.is_public and item.is_public`,
   rating carried both ways, `item_id = item.id`, done in memory and flushed once. Every other case (an existing
   title, or a created item whose seeded runs include a finished one, which `link` turns into `disc` watches) calls
   the unchanged `watch_log.link`, so semantics stay identical.
5. Two items in one batch with the same tmdb id: the second finds the title already linked and is left alone, as
   today (`commit_items` already dedupes on `(source, external_id)`, so this only matters across sources).

`link_new_item` is deleted (its only caller was `commit_items`); `watch_log.link_new_items(session, items, today)`
does the batch, and `commit_items` calls it once. A title not created by this call (pre-existing, or a racing
writer's) always goes through the unchanged `link`.

### Lock order

Inserts go in `tmdb_id` order, then every title is locked in one ordered pass (chunked ascending), so two concurrent
bulk commits take title locks in the same order. The new items are uncommitted and invisible, so no other transaction
can hold their locks and wait on a title: no cycle with the usual item -> title order. The full `link` fallback locks
the new item (uncontended) after the titles, as before.

## Query ceiling

A regression guard in `tests/test_bulk_link_cost.py`: committing N TMDB films with no existing titles costs at most
`baseline(N) + K` statements, constant in N (K set from the measured post-change run, with a little slack), checked at
two values of N to prove it does not grow. A second case with existing titles bounds the fallback path per title.

## Out of scope

The baseline's 1 SELECT per item (`seed_rows` / `sync_marks`). No migration, no TMDB calls, no env changes.

## Results after the change

| N | mode | statements | per item | seconds |
|---|---|---|---|---|
| 200 | linked | 206 | 1.03 | 0.13 |
| 200 | baseline | 203 | 1.01 | 0.09 |
| 1000 | linked | 1009 | 1.01 | 0.66 |
| 1000 | baseline | 1004 | 1.00 | 0.54 |

Linking now adds 3 statements for any N up to 500 (constant) and 5 at N=1000 (two chunks of 500), against 13,004
before. At the assumed 2-5 ms per round trip a 1,000-disc commit is about 2-5 s (1,009 statements), not 26-65 s.
Titles that already exist (the `link` fallback) cost about 7 statements per film (ceiling 8).
Ceilings in `tests/test_bulk_link_cost.py`: `LINK_EXTRA_CEILING = 9` over the baseline for new films,
`EXISTING_PER_FILM_CEILING = 8` per film for existing titles.

## Plan

1. `watch_log`: `tmdb_movie_id`, `link_new_items`; `commit_items` calls it. All of `test_watch_link_intake.py` stays green.
2. Ceiling test and the after-numbers in this doc.
3. Docs: the "Known limits" line of the link-discs design, `backend/CLAUDE.md` watch-log paragraph, `docs/learnings.md` if a lesson.
4. Ship notes: no migration.
