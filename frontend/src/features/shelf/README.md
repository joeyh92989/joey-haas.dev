# features/shelf

Public pieces of the item page (#1090, the feature-folder tree from
`docs/planning/2026-12-14-frontend-server-state-spike-findings.md`). They were moved verbatim out of
`pages/Item.jsx`, which keeps the route shell. Nothing here loads the query client: the page reads through
`useLiveRead`. Every module is imported only from the Item tree, so it stays in the `Item-<hash>.js` chunk. Admin-only
pieces live in `admin/` (see its README).

| File | What it is | Used by |
|---|---|---|
| `itemLib.js` | Constants (`COMICS`, `SERIES`, `BOOKS`, `ITEM`, `COMIC_VINE`) and pure helpers: dates and status in words, played lines, format and copy facts, time-to-beat figures, the trail and comic kicker, `publicRun`, `itemChipGroups`, `itemRailGroups` | `pages/Item`, the components below |
| `ItemTiles.jsx` | `Tiles`: the stat tiles under the item head | `pages/Item` |
| `ItemComic.jsx` | `ComicSummary`, `WhatsNext` and `ComicCards` (run, books wall, editions, about) | `pages/Item` |
| `ItemDescription.jsx` | `Description` (six-line clamp with More) and `SIMILAR_GRID` | `pages/Item`, `GameSheet` |
| `GameSheet.jsx` | A game's record sheet: byline and trail, record header, About, Activity and the Facts rail | `pages/Item` |
| `ItemSkeleton.jsx` | `DetailWait` and `ItemSkeleton`: the quiet waits while the API wakes | `pages/Item` |
| `useItemPage.js` | `useItemPage(id)`: the page's state, `useLiveRead`, the snapshot preview, owner reads, the comic wall, `markIssue`, the title and canonical-key hooks | `pages/Item` |

`NotFound` stays in the shell: a feature may not import `pages/`.
