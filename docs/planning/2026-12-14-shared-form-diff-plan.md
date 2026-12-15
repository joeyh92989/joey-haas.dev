---
type: plan
status: done
pr: 1140
issue: 1085
epic: 962
kind: refactor
mode: auto
---

# Shared form diff and relink for the detail twins (#1085)

Story 12 of the frontend state spike (`docs/planning/2026-12-14-frontend-server-state-spike-findings.md`,
"Implementation stories" 12; refines #991, third AC, form half). `AdminItem` and `AdminComic` each carry their own
copy of the same diff and the same link-then-refresh pair. This story moves the shared machinery into
`src/features/shelf/admin/`. Each page keeps its fields, its words and what it does after a write. This is the
first code under `src/features/`, so the #1075 guards see it.

## Goal

| Piece | Today | After |
|---|---|---|
| Diff | `changedFields` in both pages: payload of `toForm(item)` vs payload of the form, JSON-compared per key (AdminItem limits keys to `editableFor(type)`) | `features/shelf/admin/formDiff.js` `changedPayload(before, after, keys = Object.keys(after))`; each page's `changedFields` is one line over it |
| Relink | both pages: PATCH `{type, external_source, external_id}`, then a refresh route (`/api/items/:id/refresh-metadata` or the comic `/api/comics/:id/refresh`, #950) | `features/shelf/admin/relink.js` `relinkRecord(id, {type, candidate, refreshPath})` returns `{step: 'link'}` (link refused), `{step: 'refresh', linked}` (linked, refresh refused; `linked` is the PATCH's item) or `{step: 'done', refreshed}` (the refresh response); network errors throw as before |

## Design calls (auto mode, mine)

1. **The helpers stop at the request layer.** The pages differ after the requests: AdminItem lays the refreshed item
   under unsaved edits (`applyServerItem`) and sets "saved"; AdminComic re-reads the row and the wall and syncs
   untouched fields (`syncUntouched`). Folding those in would need flags for each page. The words (shared "Couldn't
   link that record." and each page's refresh-failure line) stay in the pages.
2. **`syncUntouched` and `applyServerItem` are not merged.** They compare different things (the form as last synced,
   vs the stored row's payload), and the spike asks only for diff and relink.
3. **The refresh route is a parameter**, so the comic keeps its own route (#950) and AdminItem keeps
   `refresh-metadata`.
4. `.js` only (no JSX), so the admin copy scan has nothing to count. The source-graph guard (#1075) proves no
   public page reaches `features/shelf/admin/`.

## Tasks

1. `formDiff.js` + `formDiff.test.js` (tests first): changed keys only, JSON-compared (arrays, null vs ''), a key
   list limits the diff.
2. `relink.js` + `relink.test.js` (tests first, stubbed `fetch`): PATCH body and URL, each of the three outcomes,
   the refresh path used as given, no refresh after a refused link.
3. Wire both pages; their existing relink and save tests pass unchanged.
4. Gates: `format:check`, `lint`, `typecheck`, `VITE_DAILY_SALT=local npx knip`, full `npm test`, build,
   `check-entry-chunk.mjs`, `docs-index.py check`. No route, title or header change, so no smoke-check change.

## Second opinion

Gemini plan gate: skipped, quota (five-hour quota spent until about 01:36Z). Opus and /code-review are the gates.

## Finish review

- **Opus:** no change in behaviour, nothing Critical or Important. Minor, done: an AdminComic test for a refused
  comics refresh ("Linked, but…"; AdminItem already had one), `relink.test.js` pins the header and that bodies are
  read only on the `refresh` outcome, `linked` typed.
- **/code-review high:** no regression; nits. Done: the page comments point at `relinkRecord` instead of repeating
  it, a README for `features/shelf/admin/`, and `done` is documented as an unread response (AdminComic never reads
  it, so parsing it in the helper would add a read). Left as is: the JSON compare treats `NaN` as `null`, which both
  pages did before (pre-existing; `toPayload` owns the number). The comic refresh route is already pinned by the
  existing AdminComic relink test.
- **Gemini final:** skipped, quota.
