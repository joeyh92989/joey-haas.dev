---
type: plan
status: done
pr: 1228
issue: 1065
epic: 933
kind: feature
mode: auto
---

# Watching: link discs from intake (#1065, epic #933)

Story 6 of the Watching spike
([findings](2026-12-14-watching-spike-findings.md)). Depends on #1061 (the watch log tables and
`watch_log.py`, PR #1139).

Gemini plan gate skipped: weekly quota exhausted; owed.

## Spec

### Problem

The movie intake kind and `disc_format` already exist (`intake/shelf_kinds.py`). A disc added through
intake or bulk import is an `items` row with `external_source = 'tmdb'` and the TMDB id, but nothing
ties it to the watch log's `watch_titles` row, so a film streamed first and the disc scanned later
stay two records, and the disc's rating and watches do not reconcile.

### Behaviour

- Every item created through `shelf.commit.commit_items` (the one create path `/bulk`, intake's
  single add and the sitting commit share) that is a movie with `external_source = 'tmdb'` and a
  numeric `external_id` links to the log title `(movie, tmdb_id)`. The title is found, or created
  from the item's title, year and cover when none exists.
- Linking is `watch_log.link`, so story 2's reconciliation applies: the title's rating and its
  finished unlinked watches are pushed onto the new item (rating, past runs, a finish).
- A hand-entered movie (no TMDB id), a non-TMDB source and any other item type stay unlinked.
- A title already linked to another disc is left alone (no error, the item is still created).
- Privacy: a disc added through intake or bulk is private by default, but when it links to an
  already-public title that existed before the call, the disc inherits the title's visibility
  (#1236; the title was made private per #1153). `link` itself never widens (`is_public`), so a
  manual link of a private item still makes the title private.
- No TMDB call at runtime or in tests; the id is already on the row.

```mermaid
flowchart LR
  A[intake add / sitting / bulk] --> C[commit_items]
  C -->|insert + seed_rows| I[(items)]
  C -->|movie + tmdb id| L[watch_log.link_new_items]
  L -->|lock_title find or create| T[(watch_titles)]
  L -->|link: reconcile rating and watches| I
```

### Known limits

About 12 extra statements per linked movie in a large bulk (measured, #1230); batched there in `watch_log.link_new_items` (see `2026-12-17-bulk-link-batching-design.md`): about 3 extra statements per 500 films for new titles.

### Out of scope

Other Watching stories; backfilling existing discs (no film is on the shelf yet); the admin item
page's manual match. Loading the collection is Joey's sitting.

### Migration

None. No schema change; the tables exist (migration 0045).

## Plan

1. `watch_log.link_new_item(session, item, *, today)` (since replaced by the batch `link_new_items`, #1230): returns the title or None. Guards: type is
   movie, `external_source == 'tmdb'`, `external_id` is digits. `lock_title(...)`, skip if the title
   already has an `item_id`, else `link`. Does not commit.
2. `shelf/commit.py`: call it in `commit_items` after `seed_rows` and `sync_marks`, for each created
   item. `watch_log` imports no `shelf.commit`, so no cycle (checked at implementation).
3. Tests (`backend/tests/test_watch_link_intake.py`), TDD, TMDB mocked or absent:
   - disc through the intake single add links to a new title;
   - disc through `/bulk` links;
   - existing title with a rating and a finished unlinked watch: the new disc takes the rating and
     a finished run (reconciliation);
   - hand-entered movie (no TMDB id) stays unlinked and creates no title;
   - non-movie with a tmdb source is not linked; title linked elsewhere is left and the item still
     created.
4. Docs: `backend/intake/commit/README.md` line; changelog entry not needed (admin plumbing, no
   public change), noted here.
5. Gates: targeted pytest, `ruff check`, `ruff format --check`, type check the repo uses; final Opus
   review; PR; CI.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1228 merged as ebfbb266). Model: gemini-4-neon-high. Conversation: 9751f53f-5c74-4fd3-8ff6-03baa39c9a83 (batched: PRs #1228, #1237, #1254). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `tmdb_movie_id` ignores `owned_format`: a want-list (`none`) movie is linked as a disc, claims the title's `item_id`, and (with #1237) a private want-list row can turn public | Important | accepted: confirmed in `watch_log.py` (`tmdb_movie_id`, `link_new_items`); bug issue #1277 |
| 2 | `int(external_id)` is unbounded: `0` or a value over 2147483647 reaches a 32-bit column (500) | Important (Gemini); Minor (verified: admin-only malformed input) | noted |
| 3 | A film logged on the UTC day, then its disc added the same Denver evening, can 422 (`has not happened yet`) | Important (Gemini); Minor (verified: narrow window, fails closed with a message) | noted |
| 4 | `POST /api/items` (the admin single form) never links | Important | rejected: out of scope; #1065 names intake and bulk, and the manual link covers the rest |
| 5 | Enrichment after commit does not backfill the new title's year and poster | Important (Gemini); Minor (verified) | noted |
| 6 | No HTTP test for sitting-commit linking or rollback | Minor | noted |

Bugs filed: #1277 (finding 1).
