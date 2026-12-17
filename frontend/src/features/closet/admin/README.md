# features/closet/admin

Admin-only pieces of the Closet Today and Week pages (`pages/AdminClosetToday.jsx` and `pages/AdminClosetWeek.jsx` are the route shells).

| File | What it is |
|---|---|
| `useClosetToday.js` | The page's state, refs, effects and handlers (load, re-plan, answers, wore, swap, match, save). Returns everything the render needs. |
| `todayLib.js` | Small helpers: `sourceOf`, `JSON_HEADERS`, `todayPath`, `withWash`, and `inHamperNow`, which reads one garment. |
| `useWeekLedger.js` | The Week ledger's state, refs, effects and handlers (read, tomorrow, pin, override, swap, answer, undo, redo, plan, Redo the week). Returns everything the render needs. |
| `weekLib.js` | Small helpers: `dayName`, `detailOf` and `lockKeyOf`. |
| `OutfitCard.jsx` | The lead outfit: board, reason and actions. |
| `AnswerControls.jsx` | `AnswerButtons` and `AnswerStatus`, a piece's answers and their status line with Undo. |
| `OutfitAlt.jsx` | One alternative outfit with Wear this instead. |
| `MatchSheet.jsx` | The Match this sheet: a closet garment or a photo. |

Rules: admin only. No public or eager page may import this folder (it carries the query client, and
`scripts/check-entry-chunk.mjs` fails the build if it is reachable from one). Import `lib`, `components`
and `content`, never `pages/` or `layouts/`. Admin copy lives in `content/`.
