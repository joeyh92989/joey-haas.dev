---
type: plan
status: done
pr: 1324
issue: 1301
epic: 1287
kind: feature
mode: auto
---

# Save the date a comic is read (#1301)

Epic #1287. Design and its plan gate: `2026-12-23-cross-media-design.md` (story 1; second opinion recorded
there). The issue's acceptance criteria are the contract.

## Data

Migration `0052` (after `0051`; no open PR adds one): nullable `read_on date` on `comic_issues` and
`comic_volumes`, each with a check `read OR read_on IS NULL`. Additive: no data statement, no backfill,
existing rows satisfy the check. Code before this revision is safe only until a date is saved (see Rollback).

## Rules

- `comics.store.sync_marks` stays the one writer for issues. It takes `new_read_on` (the day for issues that
  become read in this call, `None` for no date; left out, a covering read book's date, earliest first, else
  none) and `restore` (`{number: date | None}` for issues read after the write). `restore` may set a date on
  an issue with none, or clear one; it never replaces one date with another. It clears the date whenever it
  clears a mark, and returns the dates it cleared and the numbers it dated.
- `VolumeHold` carries the book's `read_on`. `ComicVolume.read_on` is cleared whenever `read` goes false,
  on every write path.
- The day is `core.clocks.owner_today()` (Denver).

## Routes

- `POST /api/comics/{id}/issues/{n}/mark`: optional `read_on` (left out: today; `null` or `""`: none; after
  today: 422) and `restore: [{number, read_on}]`. Returns `cleared: [{number, read_on}]`,
  `dated: [number]`, and what the tap newly read, owned and un-skipped, so a range can be undone exactly.
- `PATCH /api/comics/volumes/{id}`: optional `read_on` (same meaning) and
  `restore: {read_on, issues: [{item_id, number, read_on}]}`. Returns `cleared` in the same shape and
  `dated: {book, issues: [{item_id, number}]}`. Read false to true dates the book; its issues take that date.
- An exact undo of a book press (found in review): the `PATCH` also returns `newly_read` and `newly_unread`
  (`{item_id, number}`), and `restore` takes them back as `unread` and `reread`. The marks are then set from
  those lists, not re-derived from what the book covers.
- A `PUT` with `read: false` clears the book's date but, as before this story, leaves its issues' marks, so
  their dates stay with them.
- `PUT`, move, link, delete, item `PATCH`, intake, imports and re-sync pass neither: no new date.

## Admin UI

The line after a mark offers "Read earlier" (only when the mark saved a date) beside Undo, on the cover wall
(series page and admin comic page), the issue page, the book page's read-to-the-end button (which gains the
line) and the admin book page. Undo posts `read_on: null` with the cleared dates as `restore`.

## Tasks

One implementer at a time, Sonnet, test first.

1. Migration `0052`, `comics/models.py`; `tests/test_migrations.py`.
2. `comics/store.py`, `comics/domain.py`; `tests/test_comic_read_dates.py`, clock-test file list.
3. `comics/routes.py`, `comics/schemas.py`; route tests, plus proof that intake, bulk import, the edit
   form's read-to and a re-sync date nothing, and that no public response carries `read_on`.
4. Admin UI: `lib/comicEdits.js`, `lib/volumeEdits.js`, `components/CoverWall.jsx`,
   `components/OwnerControls.jsx`, `pages/ComicVolume.jsx`, `features/shelf/useItemPage.js`,
   `features/shelf/admin/useAdminComic.js`, `useAdminComicVolume.js`, `VolumeStatusLine.jsx`, the copy
   files, and their tests.

`shelf/items_routes.py` needs no change (it already goes through `sync_marks`).

## Out of scope

Dates for comics already read, a date picker, publishing the dates (#1302), a changelog entry (nothing
public changes yet).

## Verification

Targeted pytest (comics, marks, intake, bulk, clock, migrations), vitest, ruff, pyright, prettier, eslint,
typecheck, build, docs index. Screenshots of the admin line at 400 and 1280 px, light and dark.

## Rollback

Code from before `0052` runs against this schema only until a date is saved. After that it fails with a check violation when it un-reads or disowns a dated row, or deletes a book whose issues are dated, because it sets `read` to false and leaves `read_on`. To roll back, first run on the direct connection:

```sql
ALTER TABLE comic_issues DROP CONSTRAINT comic_issues_read_on;
ALTER TABLE comic_volumes DROP CONSTRAINT comic_volumes_read_on;
```

The dates are kept. Then redeploy the old commit (Actions, Deploy API, Run workflow with `commit`). Do not run `alembic downgrade`: it drops the dates.

The deploy run rolls back the API only. The newer static site stays up, and on the older API the admin book page's Undo is refused (422) and "Read earlier" on a cover or issue does nothing. Do not use either until the roll forward.

To roll forward, deploy the new code first (the database is still marked `0052`, so the deploy does not add the checks back), then run:

```sql
BEGIN;
UPDATE comic_issues SET read_on = NULL WHERE NOT read AND read_on IS NOT NULL;
UPDATE comic_volumes SET read_on = NULL WHERE NOT read AND read_on IS NOT NULL;
ALTER TABLE comic_issues ADD CONSTRAINT comic_issues_read_on CHECK (read OR read_on IS NULL);
ALTER TABLE comic_volumes ADD CONSTRAINT comic_volumes_read_on CHECK (read OR read_on IS NULL);
COMMIT;
```

One limit: a row the old code un-read and then marked read again keeps its old date, and this cleanup cannot tell. Check any comic marked during the rollback.

## Review

Claude reviews, 2026-12-23: a whole-branch review (Opus), a bug hunt (`/code-review high`), a security review of
data access (no findings) and a re-review of the fix commits (sound).

| Finding | Disposition |
|---|---|
| Undo of a book press was not exact: it could leave today's date on a loose single, or lose an earlier date | Fixed |
| A book read now could give an issue another book's older date | Fixed |
| A second "Read to the end" press replaced the Undo with an empty one | Fixed |
| A failed Undo of "Read to the end" left the page stale with no retry | Fixed |
| This doc had a status the docs check rejects | Fixed |
| `PUT` with `read: false` leaves the issues' marks and dates (older behaviour) | Noted, tested as it is |

## Second opinion

Final review, `gemini-4-neon-high`, conversation `a1374218-1435-4f07-a716-c55a35930da2`, 2026-12-23, run on the PR
after the Claude reviews. Verdict: fix first. The fix commits then had their own Opus review.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | The re-sync date test wrote nothing, so it proved nothing | Important | Accepted: a public series and real pages; the behaviour was already right |
| 2 | A failed Undo or "Read earlier" hid both buttons, and a retried Undo could un-skip | Important | Accepted: the line stays beside the error; skips are restored idempotently |
| 3 | An Owned press on a read book could apply another book's date, and offered "Read earlier" | Important | Accepted: this book's date or none; "Read earlier" follows a Read press only |
| 4 | Quick taps on the cover wall raced each other | Important | Accepted: one write per cover, and an older answer never replaces a newer one |
| 5 | Old code is not safe against `0052` once a date is saved | Important | Accepted: claims corrected and Rollback written; both checks stay |
| 6 | The issue mark route ignored a misspelt field | Minor | Accepted: unknown fields are refused |
| 7 | `PUT` with `read: false` leaves issues read and dated | Minor | Noted: older behaviour, tested as it is |
| 8 | The clock guard did not cover a UTC day in the store | Minor | Accepted |
| 9 | A fixture lacked two fields, and one UI test pressed the wrong chip | Minor | Accepted |

The review of the fixes found that a failed newer tap dropped an older tap's Undo (fixed) and two gaps in
Rollback (written in).
