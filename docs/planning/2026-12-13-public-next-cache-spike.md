---
type: spike-findings
status: done
issue: 980
epic: 960
kind: spike (decision record, no production code)
issue_note: #980 (epic #960, Backend database, cache, and HTTP performance)
---

# Spike: PublicNextCache invalidation and shared public shelf inputs

## Problem

`PublicNextCache` (`backend/public_next_cache.py`) reads a fingerprint before every
`GET /api/public/next` and `GET /api/public/pick-for-me`, hit or miss. The fingerprint
(`next_fingerprint`) is one `SELECT` of 16 scalar subqueries: a `count(*)` and a
`sum(hashtextextended(id || ':' || xmin))` over each of seven tables (`items`,
`recommendations`, `playthroughs`, `play_sessions`, `comic_issues`, `comic_volumes`,
`comic_volume_collects`, which is 14 full scans) plus two over `catalogue_runs`. Every
request therefore reads and hashes every row of those tables, including the ones that
are never changing, so a "cache hit" is not cheap and cost grows with the library.

A miss is also wasteful. Measured by reading the code (not by profiling):

| Step                                   | File                                       | Reads                                                                                                                                                |
| -------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load_next(public=True)`               | `next_load.py:107`                         | `recommendations` (frozen-batch scan, then the rows, then `max(generated_at)` once per kind), all `GAME` `Item` rows (public and private, for taste) |
| `build_continuing`                     | `continuing.py`                            | open runs and journal for the public games                                                                                                           |
| `public_picks` -> `load_public_inputs` | `public_picks.py:96`                       | every public `Item`, plays, nevers, comic read marks, `load_holds_many`                                                                              |
| `public_comic_items`                   | `public_comics.py:708`                     | public comic `Item` rows again                                                                                                                       |
| `public_holds`                         | `public_comics.py:699`                     | `load_holds_many` again                                                                                                                              |
| `last_finish`, `catalogue_times`       | `public_outputs.py:60`, `next_load.py:207` | one more `Item` and one `CatalogueRun` read                                                                                                          |

`load_pick_for_me` calls `load_public_inputs` on its own, so `/next` and
`/pick-for-me` rebuild the same inputs separately on the same visit.

`GET /api/public/items/{key}` (`public.py:889`) is not cached. It runs about ten
sequential queries (key resolve, the item, **every public `Item` row** for the similar
strip, run dates, last played, comic marks / volumes / holds, play days, shelf number,
list membership, `public_lists`, `shown_entries`). `public_lists.shown_entries` selects
`(ShelfListEntry, Item)`, so each list entry drags a whole `Item` row including
`source_metadata`, although `list_rows` and `lists_of_item` read only `id` and
`cover_url`.

Constraints that shape the answer:

- Production is one `uvicorn` process (`render.yaml`, no `--workers`), but the decision
  should not depend on that: a design that is wrong with two workers is a trap.
- `backend/CLAUDE.md` ("`/api/public/next` is cached on a data fingerprint"): anything
  either route reads must stay covered by invalidation, so a private or changed row is
  never served stale. Staleness is a privacy bug here, not a freshness nit.
- Not a fix for #944. PR #1004 re-reads the fingerprint under the lock so a queued stale
  miss cannot overwrite a newer key. This spike designs on top of that (`get()` reads the
  key, and again once the lock is held); nothing below changes that structure.

## Options

### A. Revision table bumped by triggers (the issue's option a)

One row table `public_revision(id smallint primary key, rev bigint not null)`. An
`AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ... FOR EACH STATEMENT` trigger on each
covered table runs `UPDATE public_revision SET rev = rev + 1`. The fingerprint becomes
`(utc_day, rev)`, read with one primary-key lookup. The covered set is the current
seven tables plus `catalogue_runs` (its `finished_at` UPDATE is what moves the count
today).

- Correctness: the counter update commits atomically with the data change (MVCC), so a
  reader that sees `rev = N` sees every row committed up to N. `get()` reads the key
  before building, so a body is never older than its key. This is the same invariant the
  `xmin` digest gives today, and it holds for every writer: the ORM, bulk SQL, `psql`,
  scripts, a second worker.
- Cost per hit: one indexed single-row read instead of 16 table scans.
- Cost per write: one extra single-row UPDATE per statement on a covered table. The row
  is HOT-updatable (no indexed column changes), so bloat is small; autovacuum keeps up on a
  one-row table.
- Cost to build: one Alembic migration (functions and triggers, additive, downgrade drops
  them; no data is dropped or rewritten). Tests use `Base.metadata.create_all`
  (`conftest.py:94`), not Alembic, so the triggers would be absent in tests. They must be
  attached to the metadata (`event.listen(Base.metadata, "after_create", DDL(...))`) or
  the fingerprint contract test would pass against a schema production does not have.
- Risk: lock queuing. Two concurrent transactions that both write a covered table queue
  on the one row until the first commits. Writers here are one admin and nightly jobs, so
  this is theoretical, but a long transaction that touches `items` (a catalogue refresh)
  would block an admin edit for its duration. Sharding the counter per table removes the
  queue but introduces a deadlock class (two transactions bumping two rows in opposite
  order), so single row is the lower risk. If lock waits ever show, switch the triggers to
  `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED` (row-level, fires at commit, so
  the lock is held only at the commit instant).
- Pitfall to avoid: do not use a sequence (`nextval`). Sequences are not transactional, so
  the value can be bumped before the data commits; a reader rebuilds from old data, stores
  the new key, and then serves stale forever, because the commit never bumps again.

### B. Single-pass fingerprint plus a short in-process TTL (the issue's option b)

Keep a digest fingerprint, make it one pass (`CROSS JOIN` of the per-table aggregates, or
fewer tables), and skip the query entirely for a TTL (say 5 to 15 seconds); admin
mutations explicitly call `cache.invalidate()`.

- Cost per hit: zero queries inside the TTL, one scan-heavy query after it. Cheapest
  steady state of the three.
- Cost to build: small, no migration.
- Problem 1, the privacy window: inside the TTL a body is served without checking the
  database. An item flipped private in the admin shows on the public page until
  `invalidate()` or expiry. That is a leak window for exactly the rows the CLAUDE.md rule
  protects.
- Problem 2, invalidation by convention: every admin write path (items, recommendations,
  playthroughs, play sessions, comic issues and volumes, the catalogue job, scripts) must
  remember to call it. This is the "anything new must join the fingerprint" trap again,
  now enforced by call sites instead of a table list, and invisible to a test. Writes from
  outside the process, and a second worker, are covered only by the TTL.
- A single pass still scans every row of every table; it saves round trips, not work.

### C. Per-request query trim only (keep the xmin digest)

Leave the digest alone and cut the cost elsewhere: shared inputs loader, narrower
selects, fewer queries per miss. Zero migration risk.

- Does not fix the headline cost: 14 full scans on every hit. It is also the part that
  scales with data size.
- Still worth doing as part of the answer (see the shared loader and `get_public_item`
  decisions below), but not as the whole answer.

### Not considered viable

- `pg_stat_user_tables` counters (`n_tup_ins/upd/del`): updated asynchronously and reset
  by stats resets and restarts, so a missed change is possible. A missed change is the
  one failure the fingerprint must never have.
- An append-only log with `max(id)`: a lower id can commit after a higher one, so
  `max(id)` does not move. Same flaw as `max(updated_at)`, which the current docstring
  already rejects.

## Recommendation

Option A, a single-row revision table with statement-level triggers, plus the Option C
trims. It is the only option that makes a hit one indexed read without weakening the
"stale private rows never leak" rule: invalidation lives in the database, so it covers
every writer and cannot be forgotten at a call site. B is rejected on the leak window and
the call-site discipline. Do not add a TTL on top of A; the hit is already one lookup,
and a TTL only reintroduces the window.

Order of work: land #1004 first (it edits `PublicNextCache.get`), then the loader and
`get_public_item` stories (independent of the fingerprint), then the revision table, which
is the only story with a migration.

Keep `xmin` digest code until the trigger version has shipped and a rollback is no longer
needed; the migration is additive, so code from before it keeps running against it.

## Decisions the acceptance criteria require

1. **Revision table or single-pass TTL?** Revision table with triggers (A). Tradeoffs
   above; B rejected for the leak window and call-site invalidation.
2. **Shared `PublicNextInputs` loader.** One frozen dataclass built once per miss and used
   by `load_public_next` and `load_pick_for_me`:
   - `public_items`: every public `Item` (all types), loaded once. `public_games` and
     `public_comics` (replacing the `GAME` query in `load_next` and `public_comic_items`)
     and `last_finish` are derived in memory.
   - `private_game_titles`: titles only, for `public_taste`. `load_next` loads private
     games as whole rows today; the loader must keep them out of anything that reaches a
     body, so it carries titles, not rows, and a test keeps a private title out of every
     output field.
   - `plays`, `never` (events dated before UTC midnight), `read_marks`, `holds`
     (`load_holds_many` once, over public comic ids), `recommendations` (one pass that
     yields both the frozen-batch groups and the `generated_at` per kind, replacing the
     scan plus the rows query plus two `max()` queries), and `catalogue_times`.
   - Target: one read each of `items`, `recommendations` and holds per miss (the issue
     counts 4, 4 and 2 today). The story measures before and after with a query counter.
   - `/next` and `/pick-for-me` each keep their own `PublicNextCache` instance, as today.
     The loader is not cached across them: they are keyed on the same fingerprint, but
     their miss times differ, and sharing a mutable cache between two bodies is not worth
     the coupling. Pick for me reuses the loader's `items`, `plays`, `never`, `marks` and
     `holds` fields as-is, which keeps the existing parity between the two pages.
3. **Trim `get_public_item` and `public_lists`.**
   - `get_public_item`: the public-set load exists only for `similar_in_collection`, which
     needs `id`, `source_metadata["genres"]`, link fields, `rating`, `title`. Load those
     columns (a projection) for public items other than this one instead of whole ORM
     rows. Keep `similar_in_collection` pure; give it a lightweight record type. Folding
     `_run_dates` and `_last_played` into one query and loading the comic block (marks,
     owned volumes, holds) only for comics is already the case; do not restructure further
     without a measurement. Target: fewer rows and bytes per view, and drop two or three
     round trips, not "one query".
   - `shown_entries` returns `ShownEntry(position, entry_note, item: Item)`. `list_rows`
     and `lists_of_item` read only the item `id` and `cover_url`. Add a projection variant
     returning `(list_id, position, note, item_id, cover_url)`. The list detail route
     (`public.py:956`) renders the full item, so it keeps the ORM loader. `source_metadata`
     is the heavy column, so the saving is mostly bytes.
   - `lists_of_item` runs `public_lists` and `shown_entries` for every list the item
     belongs to; one query joining membership and public lists is enough.
   - Not in scope: caching `get_public_item`. It is keyed on the item, and the fingerprint
     is global; revisit only if the trims are not enough.
4. **Implementation stories** are listed below for the orchestrator to file as sub-issues
   of #960. They are not filed by this spike.

## Risks

| Risk                                                                       | Mitigation                                                                                                                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Trigger misses a table the bodies read, then a changed row is served stale | One contract test lists every table the two bodies query and asserts a trigger exists on each; keep the existing per-table fingerprint tests, rewritten to assert a bump |
| Schema differs between tests (`create_all`) and production (Alembic)       | Attach trigger DDL to metadata so `create_all` installs it; one test asserts the migration and the metadata DDL agree                                                    |
| Revision row lock queues writers                                           | Single row, short transactions today; measure; fallback is a deferred constraint trigger                                                                                 |
| A new migration number collides with another open PR                       | Take the next free number at implementation time and rebase                                                                                                              |
| Shared loader leaks a private game title into a body                       | Loader carries titles only for private games; existing private-key walk in `tests/test_public_outputs.py` plus a new test                                                |
| Behaviour drift between `/next` and `/pick-for-me` after the loader        | Parity test on a fixture: old loaders and new loader produce identical bodies before the old ones are deleted                                                            |
| Triggers fire on the nightly refresh                                       | Statement-level, so one bump per statement; a story acceptance criterion measures the catalogue refresh                                                                  |

Uncertainty: I did not profile production. The issue's counts (16 subqueries, 14 scans)
match the code; per-miss and per-view query counts above come from reading it. Whether
any writer outside the API process (scripts, `psql`) exists today was not checked; the
trigger design is correct either way, which is its main advantage.

## Proposed follow-up stories

All sub-issues of #960; labels `perf-backend`.

### 1. Backend perf: Replace the PublicNextCache fingerprint with a revision-table counter

**Problem.** Every hit on `/api/public/next` and `/api/public/pick-for-me` runs 16
subqueries that scan seven tables.

**Acceptance criteria**

- [ ] Additive Alembic migration (next free number) adds `public_revision` and
      statement-level `INSERT/UPDATE/DELETE/TRUNCATE` triggers on `items`,
      `recommendations`, `playthroughs`, `play_sessions`, `comic_issues`, `comic_volumes`,
      `comic_volume_collects`, `catalogue_runs`; downgrade drops them.
- [ ] The same DDL is attached to `Base.metadata`, so test databases have the triggers.
- [ ] `next_fingerprint` returns `(utc_day, rev)` from one primary-key lookup; the `#944`
      re-check under the lock is unchanged.
- [ ] Tests: each covered table's INSERT, UPDATE, DELETE and a hand-written SQL UPDATE
      bump `rev`; a transaction that commits late still moves it; a contract test names the
      tables the two bodies read and fails if one lacks a trigger.
- [ ] Hit path is one query (asserted with a statement counter).
- [ ] `backend/CLAUDE.md` section on the fingerprint is rewritten (the "must join the
      fingerprint" rule becomes "must have a trigger").

**Out of scope.** TTLs, multi-worker coordination, caching `get_public_item`, removing the
`xmin` helper in the same PR.

**Files.** `backend/public_next_cache.py`, `backend/models.py`, new
`backend/migrations/versions/00NN_public_revision.py`, `backend/tests/test_public_next_cache.py`,
`backend/CLAUDE.md`.

### 2. Backend perf: Share one PublicNextInputs loader between /next and /pick-for-me

**Problem.** One miss reads `items` four times, `recommendations` four times and holds
twice, and `/pick-for-me` repeats the public-input load.

**Acceptance criteria**

- [ ] A `PublicNextInputs` frozen dataclass and one `load_public_next_inputs(session, now)`;
      `load_public_next` and `load_pick_for_me` use it and no longer call `load_next`,
      `public_picks`, `public_comic_items` or `public_holds` separately.
- [ ] Private games enter only as titles.
- [ ] A statement-counter test shows one read each of `items`, `recommendations` and holds
      per build.
- [ ] Bodies are byte-identical to the previous loaders on the existing fixtures; the
      private-key walk still passes.

**Out of scope.** The cache key, `get_public_item`, `public_lists`, changing picker or
sectioning logic.

**Files.** `backend/public_outputs.py`, `backend/public_pick_for_me.py`,
`backend/public_picks.py`, `backend/next_load.py`, `backend/public_comics.py`,
`backend/tests/test_public_outputs.py`, `backend/tests/test_public_next_cache.py`.

### 3. Backend perf: Trim queries in get_public_item and public list loaders

**Problem.** A public item page loads every public `Item` row for the similar strip and
about ten queries in sequence; list loaders load whole `Item` rows for a cover URL.

**Acceptance criteria**

- [ ] The similar strip is computed from a column projection of the other public items;
      the response is unchanged (existing tests plus one comparing old and new output on a
      fixture with linked items and shared genres).
- [ ] `list_rows` and `lists_of_item` use a projection that leaves out `source_metadata`;
      `shown_entries` is kept for the list detail route.
- [ ] `lists_of_item` runs one membership query instead of three.
- [ ] A statement-counter test records the new query count for a game and a comic.

**Out of scope.** Caching `get_public_item`, response-shape changes, the revision table.

**Files.** `backend/public.py`, `backend/public_lists.py`, `backend/tests/test_public.py`
(or the existing public item and list tests).
