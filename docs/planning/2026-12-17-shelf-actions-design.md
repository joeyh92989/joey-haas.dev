---
type: plan
status: done
issue: 1084
pr: PRNUM
epic: 962
kind: refactor
mode: auto
---

# Shared shelf actions for Collection and Comics (#1084, epic #962)

Story 11 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md)). Refines #991 (second AC). Builds on the
items read ([#1082](2026-12-17-shelf-items-read-design.md)) and the admin query client (#1076).

## Problem

`AdminCollection` and `AdminComics` each carry their own copy of four shelf actions: bulk visibility, bulk
metadata refresh, redo and delete. The copies already differ in small ways (error wording, whether a
refused delete re-reads, one shared busy flag on Comics). Each ends in the `ADMIN_KEYS.items`
invalidation that #1204 added, so any new action has to remember to do the same twice.

## Design

- `features/shelf/admin/useAdminShelfActions.js`: one hook, used by both pages. It owns the requests, the
  busy and result state of these four actions, and the invalidation of `ADMIN_KEYS.items`. It takes the
  page's `setError`, `setNotice` and `navigate`, so each page keeps its own words and what it does after a
  write (selection, focus parking, the notice line).
- The query client is captured while mounted, so a write that finishes after unmount still invalidates;
  no early `return` before the invalidation on a lost reply (the defects #1198's review found).
- The comic refresh route stays comic-specific (#950): bulk refresh passes `type=comic` from Comics, and
  the single-comic route `/api/comics/:id/refresh` is not changed (it lives in `AdminCollection.addItem`
  and `AdminComic`'s relink, both outside this story).
- Behaviour is pinned first by characterization tests on both pages, then the code moves under them.
- Nothing public imports the hook (`features/shelf/admin` is admin-only; the entry-chunk guard enforces it).

## Actions covered

| Action | Endpoint | Pages |
|---|---|---|
| Bulk visibility | `POST /api/items/visibility` | Collection, Comics |
| Bulk refresh | `POST /api/items/refresh-metadata/bulk?type=` | Collection (game, comic, movie), Comics (comic) |
| Redo | `POST /api/items/:id/redo`, then to the sitting | Collection, Comics |
| Delete | `DELETE /api/items/:id` | Collection, Comics |
| Bulk delete | `POST /api/items/bulk-delete` | Collection |

## Tests

Characterization of both pages first (request shape, success, refused, lost reply, after unmount, items
re-read), then the same tests green after the move, plus a hook test file.

## Measure

Admin query chunk gzip (`check-entry-chunk.mjs`): 9,560 on origin/main before; after is recorded in Result.

## Result

Admin query chunk (guard figure, gzip): 9,560 before (origin/main), 9,559 after (budget 12,288). Hook API:
`setAllVisibility(ids, isPublic)`, `refreshMetadata(type)`, `redoItem(id)`, `removeItem(id, {onDeleted})`,
`removeItemBusy(id)` (Comics, shared busy), `removeMany(ids, {onDeleted})`, plus `busy`, `write`, `reread`.
Tests: 36 characterization tests (written before the move, green after) and 23 hook tests (request,
success, refusal, lost reply, after unmount).

## Review record

Opus whole-branch review: no Critical, no Important; behaviour unchanged. Minor, left as is: no test holds
the re-read of `refreshMetadata` or covers the lost-reply re-read inside `write`; the hook exposes `setBusy`
and `write` so Collection's bulk set and Comics' row writes share the flag; a stale JSDoc above a destructure.

## Second opinion

Second opinion: skipped (quota weekly, resets 2026-12-21). Owed line added to the gemini-owed list.

## Out of scope

Other Frontend arch stories (#1085 form diff and relink, #1087 decomposition of `AdminCollection`);
backend.
