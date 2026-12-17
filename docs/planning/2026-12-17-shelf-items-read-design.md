---
type: plan
status: done
issue: 1082
epic: 962
pr: 1204
kind: refactor
mode: auto
---

# Shelf pages share the items read (#1082, epic #962)

Story 9 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md)). Sibling of
[#1081](2026-12-16-closet-garments-read-design.md); builds on the admin query client (#1076) and the
retired `Outlet` callbacks (#1080).

## Problem

`AdminCollection`, `AdminComics` and `PlayNext` each fetch `/api/items` with `apiFetch` on mount and on
every reload, so moving between them (and Home, Jobs, which already use `ADMIN_KEYS.items` with
`staleTime` 0) re-downloads the whole shelf. Only `AdminCollection.addItem` and `AddSection` invalidate
the key today.

## Design

- The three pages read `ADMIN_KEYS.items` with `useQuery(readQuery(...))`. A 401 keeps `AdminCollection`
  (and the siblings) in their `unauthorized` state; `AdminCollection` awaits the re-read before clearing
  `saving`. `PlayNext`'s `round` re-reads items together with `/api/picker/continuing` and
  `/api/picker/skipped-today` after pin and Never (a test).
- Every items writer invalidates `ADMIN_KEYS.items` and **awaits it before the page clears its busy
  state**, using the query client captured while mounted, so a write that finishes after unmount still
  invalidates; no early `return` before the invalidation (the two defects #1198's review found).
- Code shared with public routes (the entry/public chunks must not import the admin class modules; the
  `check-entry-chunk` guard enforces it) does not import the client: the admin caller invalidates in its
  callback.
- Only after every writer invalidates does `STALE_MS['/api/items']` become 30 s. That flips Home and Jobs
  to 30 s too, which is wanted (they share the read); Home's own tests keep passing because writers
  invalidate.

## Writer inventory (`/api/items`; each gets a test, including after unmount where the caller can unmount)

| Writer | Endpoint |
|---|---|
| `AdminCollection` addItem (already), patchItem, pinItem, updateStatus, visibility, bulk, bulk refresh-metadata, delete, bulk-delete, redo, WrapUpSheet `onDone` | items |
| `AdminComics` setPublic, removeSeries, redoSeries, setAllVisibility, refreshMetadata, setFollowing | items, `/api/comics/follow` |
| `PlayNext` playThis (pin / status), unpin, never, skipped, logTonight, WrapUpSheet `onDone` | items, picker events, sessions |
| `AdminItem` adopt, save, relink, pin, never-restore, remove, status, playthroughs | items |
| `AdminComic` markIssue, save, changeStatus, refresh, relink, remove (+ `BooksPanel` volumes) | items, comics |
| `Admin.jsx` logTonight, ShelfCard WrapUpSheet `onDone` | sessions, status |
| `RateAFew`, `PlayJournal`, `WrapUpSheet` (admin callers) | items |
| `intake/DoneStep` (visibility), `AddSection` (already), `AdminSitting` commit | items, intake |
| `AdminDiscover`, `AdminRadar`, `AdminStoreList` own/want answers | recommendations |
| `AdminPullList` follow, want, refresh, answers; `lib/nightly` / `useJobRun` | comics |
| `AdminComicVolume`, `EditionLinkPicker`, `lib/volumeEdits`, `lib/comicEdits` (admin callers) | comics |
| `AdminCatalogue` matches / resolve | physical |
| `Next.jsx`, `Item.jsx`, `ComicIssue`, `OwnerControls`, `ComicVolume` | public/owner pages with no admin client: recorded, not wired (their next admin entry creates a fresh client; verify in task 2) |

Writers whose backend effect on `/api/items` is unverified (recommendations, physical, comics) invalidate
anyway: a spare re-read costs less than a stale list.

## Tests

- Probe `shelfItemsReads.test.jsx`: `GET /api/items` per route alone and across a walk between
  AdminCollection, AdminComics and PlayNext, recorded before (on unmodified code) and after.
- One items request moving between the pages; a write invalidates (each writer); after unmount; 401 state;
  `saving` awaits the re-read; PlayNext round re-reads items, continuing and skipped-today after pin and
  Never.
- Existing suites wrapped in `renderWithAdminClient`.

## Measure

Admin query chunk gzip (`check-entry-chunk`): before and after below.

## Second opinion

Second opinion: skipped (quota weekly, resets 2026-12-21). Owed line added to the gemini-owed list.

## Result

Reads of `GET /api/items` (probe `shelfItemsReads.test.jsx`, before measured on the unmodified pages):

| Case | Before | After |
|---|---|---|
| AdminCollection alone | 1 | 1 |
| AdminComics alone | 1 | 1 |
| PlayNext alone | 1 | 1 |
| Walk Collection, Comics, PlayNext, Collection | 4 | 1 |

Admin query chunk (guard figure, gzip): 9,555 before (#1081's recorded figure), 9,559 after (budget 12,288).
Items `staleTime` is 30 s. A 403 now counts as `unauthorized`, as in #1198. Public routes (Next, Item,
ComicIssue, OwnerControls, ComicVolume) are not wired: `AdminQueryRoot` creates the client under the admin
route only, so leaving `/admin` drops the cache. Shared code (`statusMoves`, `comicEdits`, `volumeEdits`,
`WrapUpSheet`) keeps the client out; the admin callers invalidate.

## Review record

Opus whole-branch review: no Critical. Important: writers outside the shelf pages skipped the
invalidation on a lost reply (fixed everywhere, then six more found by the re-review and fixed); the
Retry-feedback finding did not hold in react-query v5 (the real issue was `slow` not re-arming, fixed).
Minor: double read on add (fixed). Left as is: navigation after remove waits for the re-read (tests pin it);
a few handlers can invalidate twice (harmless).

## Out of scope

Other Frontend arch stories; backend.
