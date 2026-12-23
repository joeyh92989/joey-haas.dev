---
type: plan
status: done
pr: 1313
issue: [1277, 1283]
epic: 933
kind: bug fix (backend)
mode: auto
---

# Watching: want-list links and empty title snapshots (#1277, #1283)

No migration, no new dependency, no new external call, no frontend change.

## #1277: a want-list movie is not a disc

A movie with `owned_format = none` is never linked to a watch title, so it cannot claim the title's
`item_id` or inherit a public title's visibility. NULL still counts as owned.

- `watch_log.tmdb_movie_id` returns None for `none`. Callers: `link_new_items` (the bug) and
  `watch_rate_routes._disc_cards` (already filtered in SQL, unchanged in effect).
- `watch_rate_routes._unlinked_disc` picks a disc to link without that helper and has the same gap:
  it gets the same filter.

**Editing `owned_format`** (changed after review): `PATCH /api/items/{id}` keeps the link in step. A
film whose result is `none` is unlinked (also when it already was, which repairs an old wrong link).
A `none` film that becomes owned links to its title, made private when new, unless the title already
holds a disc, or title and item differ in visibility and the title is public or holds a rating or a
watch. `link` itself refuses a want row.

A skipped link is not retried by itself. The owner retries by matching visibility and setting the
item to want and back to owned, or with `POST /api/watching/rate`, which does not check visibility.
The same rule means a public disc with a private title holding data stays unlinked after a want and
owned round trip.

Rows already linked wrongly are left as they are (no data rewrite).

## #1283: `WatchTitle.snapshot` is never written

Data used, all already stored: the title's `streaming_pool` snapshot and the disc's
`source_metadata` (from the TMDB fetch at intake). Pool keys win over disc keys, and both are merged
over what the title holds, so no key is ever removed.

- `watch_log` fills the snapshot when it writes a title: log a watch, set a rating, link a disc,
  under the title's row lock. Empty values never overwrite, and disc metadata counts only while the
  item's TMDB id is the title's. Intake enriches a disc after it links, so a new disc's metadata
  arrives with the job, a log or a rating.
- `classify` reads runtime and season counts with the same precedence (pool over title); the build
  passes the pool snapshots in.
- **Titles already logged:** the weekly queue job (`POST /api/watching/jobs/queue`) fills and refreshes
  every title's snapshot from the pool and its disc before it builds. Idempotent, additive, no
  migration. It also keeps season counts current for shows that are in the pool.
- **Gap:** a title that is neither in the pool nor linked to a disc stays empty. Filling it would need a
  new TMDB call; not done here.
- **Limitation:** a show that has left the pool keeps its last stored season counts. If you are caught
  up and a new season airs, it is not queued until it is back in the pool. Fixing it needs a TMDB
  refetch (`watch_log.snapshot_refresh_due` exists and has no caller).

## Tasks

1. **#1277** (test first): `backend/watch_log.py` (`tmdb_movie_id`), `backend/watch_rate_routes.py`
   (`_unlinked_disc`), tests in `backend/tests/test_watch_link_intake.py` and
   `backend/tests/test_watch_rate_routes.py`.
2. **#1283** (test first): `backend/watch_log.py`, `backend/watching_queue.py`,
   `backend/watching_queue_routes.py`, `backend/watching_queue_admin_routes.py`, tests in
   `backend/tests/test_watching_queue.py`, `backend/tests/test_watch_log.py` and
   `backend/tests/test_watch_taste.py` (a non-empty taste profile), plus `backend/README.md` or
   `backend/CLAUDE.md` where they describe this.

## Second opinion

Gate: final review. Model: gemini-4-neon-high. Conversation: 0f6dc762-15e1-49bb-82f3-c61f2bc0db01.
Verdict: fix first. No denied actions reported. Gemini could not run the tests or read the issues.
Fixes are in 9dacf1a2; the review was not re-run.

| Finding | Severity | Disposition |
|---|---|---|
| `link` accepts a want row (race in rate-a-few, other callers) | Important | accepted: `link` refuses it |
| An owned film moved to the want list stays linked | Important | accepted: PATCH unlinks it |
| Rows already linked wrongly have no way out | Important | accepted: a PATCH with `owned_format: none` unlinks; check query in the PR body; no data rewrite |
| Titles made at intake are filled before enrich, and not from the pool | Important | accepted in part: they are now filled from the pool; disc metadata arrives with the job, a log or a rating |
| PATCH rating can overwrite a fresher snapshot | Important | accepted: the fill locks and re-reads the title |
| Empty values clobber real ones; `classify` precedence differs from the writer | Important | accepted: both fixed |
| Disc run controls and `set_state` do not fill | Minor | noted: the weekly job fills |
| `_swap` passes pool snapshots that change nothing | Minor | accepted: removed |
| No rate test for a NULL format; repeated fills in one request | Minor | accepted (test); noted (repeat fills) |

### Review of the fixes

A second Opus review of 9dacf1a2 found that a newly owned public disc took a private title's rating
and finishes (Important, fixed). A further Opus review of that fix:

| Finding | Severity | Disposition |
|---|---|---|
| A want and owned round trip drops a link that exposed nothing new | Important | kept: the skip rule errs towards private; tested and documented |
| `link_new_items` can copy a private title's data onto a new public item | Important | not from this branch; to be filed |
| Plan and PR body give the old skip rule | Minor | fixed |
