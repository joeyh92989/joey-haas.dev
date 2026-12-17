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
| `useAdminCollection.js` | `useAdminCollection()` (#1086): everything the Games list keeps: the items read (`useItemsRead`), the add form and its prefill effects, filters, view, selection, the Wrap up sheet, and the page's own writes (`addItem`, `patchItem`, `pinItem`, `updateStatus`, bulk set). The shared writes still come from `useAdminShelfActions`. Returns what the render needs | `pages/AdminCollection` |
| `collectionLib.js` | Constants and pure helpers of the Games list: `VIEWS`, `SIZES`, `NO_GAME_FILTER`, `EMPTY_FORM`, `favoritesFullMessage`, `heroFigures`, `nudgeText` and friends | the hook and the three components below |
| `CollectionHeader.jsx` | The page header: title, View link, Add games, bulk publish, hide and refresh, and the Shelf/List switch | `pages/AdminCollection` |
| `CollectionShelf.jsx` | The shelf view (hero tiles, Now playing, favourites, nudge, toolbar, result bar, poster grid with admin card actions) | `pages/AdminCollection` |
| `CollectionAddSection.jsx` | The add section: the Wrap up sheet, the full add form behind its disclosure, and the list region (children) that takes focus after a delete | `pages/AdminCollection` |
| `adminItemLib.js` | Constants and pure helpers of the item edit page (#1089): `TYPES`, `OWNED_FORMATS`, `toForm`, `changedFields`, `TAKE_MAX`, `SWITCH_2`. `EDITABLE`, `GAME_ONLY`, `editableFor`, `orNull` and `toPayload` are module-private | `useAdminItem`, `ItemForm` |
| `useAdminItem.js` | `useAdminItem()` (#1089): the item read, the form, and the page's writes (`save`, `writeRuns` for status and playthroughs, `relink`, `setPinned`, `restoreToPlayNext`, `remove`), plus the loading, error and saved flags. Every write ends in `refreshItems` on the client captured while mounted. Returns what the render needs | `pages/AdminItem` |
| `ItemForm.jsx` | The item edit form: every field, Save and Delete | `pages/AdminItem` |
| `ItemPlaythroughs.jsx` | The status control and the runs editor | `pages/AdminItem` |
| `RegistryLine.jsx` | What r/NSCollectors says about a Switch 2 copy's edition, with the one-press adopt | `ItemForm` |
| `adminComicLib.js` | Pure helpers of the comic edit page (#1094): `toForm`, `changedFields`, `syncUntouched`, `detailOf`. `toPayload` is module-private | `useAdminComic` |
| `useAdminComic.js` | `useAdminComic()` (#1094): the item and its cover wall, the form, and the page's writes (`save`, `changeStatus`, `markIssue`, `addIssue`, `refreshComic`, `relink`, `remove`), plus the loading, error, saved and one-column flags. Every write ends in `refreshItems` on the client captured while mounted. Returns what the render needs | `pages/AdminComic` |
| `ComicSeriesForm.jsx` | The comic series form: fields, status, notes, tags and Save | `pages/AdminComic` |
| `ComicIssuesPanel.jsx` | The Issues panel: summary line, add-issue form and hints | `pages/AdminComic` |
| `ComicMatchPanel.jsx` | The Comic Vine match panel: linked volume, Refresh and the relink picker | `pages/AdminComic` |
| `useAdminComicVolume.js` | `useAdminComicVolume()` (#1097): the book read and retry, the facts form, the comic titles for the choosers (`useComicTitles`), and the page's writes (`toggle` for Owned and Read, `saveFacts`, `saveCollects`, `readContents`, `moveTo`, `remove`, `onLinked`), plus the status line and error. Every write ends in `refreshItems` on the client captured while mounted, also after a lost reply. Returns what the render needs | `pages/AdminComicVolume` |
| `VolumeFactsPanel.jsx` | The Facts panel: the label, kind, number, pages, ISBN and description form with its field errors and Save | `pages/AdminComicVolume` |
| `VolumeMovePanel.jsx` | The Move panel: pick another title and move the book there | `pages/AdminComicVolume` |
| `VolumeNeighbours.jsx` | The nav of the book before and the book after (`Neighbour` is private to it) | `pages/AdminComicVolume` |
| `VolumeStatusLine.jsx` | The line under a change: what happened, the API's refusal, and Undo | `pages/AdminComicVolume`, `VolumeMovePanel` |
| `catalogueLib.js` | Pure helpers and constants of the physical catalogue page (#1096): `fetchStatus`, `when`, `runState`, `unmatchedWords`, `showingWords`, `candidateLabel`, `CANDIDATE`, `KIND_ORDER`, `FORMAT_WORDS`, `PLATFORM_CHOICES`, `TOTAL_LABELS` | `useAdminCatalogue`, `Catalogue*` |
| `useAdminCatalogue.js` | `useAdminCatalogue()` (#1096): the status read, the five presses (`refreshStores`, `refreshRegistry`, `refreshN64`, `refreshSwitch1`, `resolveAll`) and the running, message, error and round state. Every press ends in `refreshItems` on the client captured while mounted. Returns what the render needs | `pages/AdminCatalogue` |
| `CatalogueSourceRow.jsx` | One source's row: last run, state in words and the per-store Refresh | `pages/AdminCatalogue` |
| `CatalogueNeedsMatch.jsx` | The Needs match list: keys to link, ignore or give a platform | `pages/AdminCatalogue` |
| `CatalogueDisagreements.jsx` | Copies whose recorded format the registry contradicts | `pages/AdminCatalogue` |

The pages keep their own words and what they do after a write. Tests sit beside each file.
