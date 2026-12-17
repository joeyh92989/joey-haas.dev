# features/recs

Public pieces of the What's next page (#1091, the feature-folder tree from
`docs/planning/2026-12-14-frontend-server-state-spike-findings.md`). They were moved verbatim out of
`pages/Next.jsx`, which keeps the route shell (`Next`, the `<h1>`, the jump nav, sort and the page JSX).
Nothing here loads the query client: the page reads through `useSnapshotThenLive`. Every module is imported only
from the Next tree, so it stays in the `Next-<hash>.js` chunk. Admin-only pieces live in `admin/` (see its README).

| File | What it is | Used by |
|---|---|---|
| `nextLib.js` | `copy` (`spine.next`), `SORTS`, `SORT_KEY`, `storedSort`, `rowKey`, `withLists`, `jumpItems` and `TOP_PICKS_SHOWN` | `pages/Next`, the components below |
| `NextSections.jsx` | `Freshness`, `Section`, `Rows` and `ComicsThisWeek` | `pages/Next` |
| `Tonight.jsx` | `Tonight`: the Just finished chip, lead card, other picks, lanes, errors and the Wrap up sheet | `pages/Next` |
| `useTonight.js` | `useTonight(...)`: Tonight's state, effects, request token and optimistic writes (play, skip, undo, unpin, start, log, wrap up) | `Tonight` |
