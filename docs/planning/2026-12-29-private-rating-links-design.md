---
type: plan
status: in-progress
issue: 1318
epic: 933
kind: bug fix (backend, privacy)
mode: auto
---

# Watching: a link never puts a private title's data on a public item (#1318)

## Problem

`watch_log.link` writes a title's rating onto the item and turns its finished watches into the item's
runs. `GET /api/public/items` publishes those. PR #1313 guarded the one caller it touched
(`link_owned_item`, behind `PATCH /api/items/{id}`); the other two callers have no guard.

## Callers of a link

| Path | Code | Today |
|---|---|---|
| `PATCH /api/items/{id}`, want to owned | `link_owned_item` | guarded (#1313) |
| `POST /api/items/bulk` | `commit_items` -> `link_new_items` | leaks |
| intake commit and add bar | the same | rows are forced private, so no leak at link time |
| `POST /api/watching/rate` | `rate` -> `link` | leaks |

No other code sets `WatchTitle.item_id` to a value (`unlink_item` only clears it). The task's grep for
this is repeated by the reviewers.

## Solution

One predicate in `watch_log.py`, the #1313 rule: the item is public, the title is private, and the title
holds a rating or any watch (finished or stopped). `link_owned_item`, `link_new_items` and `rate` ask it
and skip the link. `link` asks it too and refuses, so a new caller cannot leak.

- Bulk create: the item is created, the link is skipped, the title is untouched. The rest of the batch
  is unaffected.
- Rate: the rating is saved on the title only. The disc is not linked.

## Decisions (my call)

- A fresh or empty private title still links to a public disc, as #1313 decided. A rating entered on the
  Rate page at that moment reaches the public disc, as any later rating through that link would.
- A skipped link is not an error: no 422 on either route. The owner asked to create or rate, and both happen.
- A public disc whose private title holds data stays unlinked, also after a want-list round trip (the
  question the issue asks to settle). To link it, the owner makes the two visibilities match first.
- The #1236 inheritance stays: a new private item linking to a public title becomes public. That title's
  data is already public by the owner's choice.
- No migration and no change to existing rows. The PR body carries a read-only query for past rows.
- No changelog entry: a privacy fix with no visible feature.
- `backend/CLAUDE.md` and `backend/README.md`: only the sentences this change makes false.

## Out of scope

Publishing an item that was linked while private (`POST /api/items/visibility`, `PATCH is_public`), and
writes through a link that already exists (log, rating). Neither creates a link.

## Tasks

1. **Tests first, then the guard.** Files: `backend/watch_log.py`, `backend/watch_rate_routes.py`,
   `backend/tests/test_watch_log.py`, `backend/tests/test_watch_rate_routes.py`,
   `backend/tests/test_watch_link_intake.py` (or the file that covers bulk linking),
   `backend/CLAUDE.md`, `backend/README.md`.
   Accept: a failing test first for each of bulk create, rate, and `link` itself, with a rating, a
   finished watch and a stopped watch; each shows the public read carries nothing from the title; the
   empty-title and private-item cases still link; the watch and items suites, ruff and pyright pass.

## Smoke check

The standard `scripts/smoke.sh`; no route or response shape changes.

## Ship notes

No migration.

## Second opinion

Final review: recorded below after the branch review.
