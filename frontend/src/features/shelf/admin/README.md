# features/shelf/admin

Admin-only pieces of the shelf pages, shared by more than one page (#1085, the feature-folder tree from
`docs/planning/2026-12-14-frontend-server-state-spike-findings.md`). Nothing public may reach this folder: the
source-graph test in `scripts/check-entry-chunk.test.mjs` fails if a public page imports it (frontend/CLAUDE.md,
"Feature folders").

| File | What it is | Used by |
|---|---|---|
| `formDiff.js` | `changedPayload(before, after, keys?)`: the keys whose value changed, compared as JSON, so Save sends only what the page touched | `AdminItem`, `AdminComic` (`changedFields`) |
| `relink.js` | `relinkRecord(id, {type, candidate, refreshPath})`: PATCH the link with its type, then the caller's refresh route; returns `{step: 'link' \| 'refresh' \| 'done'}` | `AdminItem` (`refresh-metadata`), `AdminComic` (`/api/comics/:id/refresh`, #950) |
| `useAdminShelfActions.js` | `useAdminShelfActions({setError, setNotice, navigate})` (#1084): bulk visibility (`setAllVisibility(ids, isPublic)`), bulk refresh (`refreshMetadata(type)`; `refreshing`, `refreshResult`), redo (`redoItem(id)`), delete (`removeItem(id, {onDeleted})` with no busy flag, `removeItemBusy(id)` through the shared `busy`) and bulk delete (`removeMany(ids, {onDeleted})`). Also `busy`, `setBusy`, `reread` and the generic `write(request, failure)`. Every write ends in an awaited re-read of `ADMIN_KEYS.items` on the client captured while mounted, also after a lost reply and after unmount | `AdminCollection`, `AdminComics` |

The pages keep their own words and what they do after a write. Tests sit beside each file.
