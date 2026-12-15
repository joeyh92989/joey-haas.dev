---
type: design
status: done
pr: 1146
issue: 1137
epic: 962
kind: fix
mode: auto
---

# Bare `errorMessage` calls that can show the lock wording for another 409 (#1137)

## Problem

`errorMessage(response)` with no options words every 409 as "A refresh is already running" (`frontend/src/lib/api.js`).
#1077 (PR #1135) moved nine sites whose 409 is the route's own refusal onto `conflictFallback`. Other callers
still use the bare form on routes whose 409 is not the refresh lock, so a real refusal reads as a running refresh.
`AdminComic.jsx` `detailOf` also shows any string `detail` on any failed status, not only the 409 or 422 it is meant for.

## Sweep (researcher, haiku; 72 callers with no `conflictFallback`)

| Site | Route | 409s the route can send | Action |
|---|---|---|---|
| `components/RateAFew.jsx:77` | PATCH /api/items/{id} | "Already on your shelf"; favourites cap | fallback |
| `pages/AdminItem.jsx:219` (adopt) | PATCH /api/items/{id} | same (body `edition_id` only, so latent) | fallback |
| `lib/comicEdits.js:30` (`patch`, also `restoreSeries`, `toggleSkip`) | PATCH /api/items/{id} | same (latent) | fallback |
| `components/GarmentProductPanel.jsx:65` | POST /api/closet/garments/{id}/photo | "That garment changed meanwhile; try again" | fallback |
| `components/EditionLinkPicker.jsx:99` | PUT /api/comics/volumes/{id}/link | "The volume changed meanwhile; reload it" | fallback |
| `pages/Admin.jsx:185` | POST /api/closet/wore | "Planning is already running" | fallback |
| `pages/AdminCollection.jsx:729` bulk delete | POST /api/items/bulk-delete | none (404, 422 only) | unchanged, see decisions |
| `lib/comicEdits.js:73` `setStatus` | POST /api/items/{id}/status | none | unchanged |
| `pages/AdminComic.jsx` `detailOf` (status, refresh) | status: 422 only; refresh: three string 409s | reads detail on any status | narrow |
| Catalogue, Discover (generate), Radar (generate), PullList refresh | exclusive-lock routes | the lock | unchanged: the default wording is correct |
| Discover/StoreList/Radar answer, GarmentCheck tag, AdminCloset tag | 409 handled before the call | unreachable | unchanged |
| 37 `ownConflicts: true` callers | intake and list routes | string details, read as is | unchanged |

## Scope

In: the six fallback sites and `detailOf` above, with tests. Out: query-client architecture (held for Joey),
backend (no route changes), `ownConflicts` callers, `closet_trip.py`.

## Solution

Each fallback site passes `{ conflictFallback }`. A 409 then shows the API's string `detail` (every route above sends
one), and the fallback only if the body is not a string. `detailOf` gains a status guard so a 404, 401 or 500 string
(for example the middleware's "Internal Server Error") no longer replaces the page's own words.

## Decisions (my call, auto)

- **Wording** (fallback shows only when `detail` is not a string, so these are rarely seen):
  rating: "Couldn’t save that rating." (already prefixed with the title); adopt: "Couldn’t adopt that edition.";
  `comicEdits.patch`: "Couldn’t save that change."; photo: "Couldn’t save the photo."; volume link: "Couldn’t link that volume.";
  wore: "Couldn’t record it." (the page's existing wording at `Admin.jsx:191`).
- **`detailOf`:** the status action reads detail on 422 only (the route sends nothing else); refresh reads it on 409, 422, 429, 502, 503 (the source errors from `_http_error_for` carry useful string details; 500 falls back to the page's own text).
  Other statuses use the page's own text. A 404 detail ("No such ...") is lost; the fallback is clearer for a button press.
- **Bulk delete unchanged:** the route cannot 409, and the message is `DELETE_MANY_FAILED` plus the server's text; adding an
  option that nothing exercises would be untested code. If the route gains a 409, the pinned test below fails to cover it, so this is recorded here.
- **`ownConflicts` vs `conflictFallback`:** `conflictFallback` reads the same string `detail` plus a fallback, so it is the
  safer choice for routes where a non-string 409 body is possible.

## Tests (TDD, vitest)

For each site, a test where the mocked response is 409 with a string detail and the page shows that detail and not
"A refresh is already running"; one where the 409 body is not a string and the fallback shows. For `detailOf`: a 500 with
a string detail on status and refresh shows the page's own words; a 409 refresh detail is still shown.

## Smoke and pins

User-visible strings change only on a 409 from these routes. `frontend/e2e` pins no wording for them (the only 409
strings are in `closet-mocks.js:502,522`, unrelated); `scripts/smoke.sh` checks only a 404 `detail` exists. Unit tests that
pin the strings: `lib/api.test.js` (unchanged), `AdminItem.test.jsx:1098-1140` (run path, unchanged),
`lib/comicEdits.test.js:57-66`.

## Tasks

1. (Sonnet) Tests then fix for `RateAFew`, `AdminItem` adopt, `comicEdits.patch`. Files: those three plus their tests.
2. (Sonnet) Tests then fix for `GarmentProductPanel` photo, `EditionLinkPicker` link, `Admin.jsx` wore. Files: those plus tests.
3. (Sonnet) Tests then `detailOf` narrowing in `AdminComic.jsx` plus test. 
4. Local gates: `npm test`, lint, typecheck, knip, `VITE_DAILY_SALT=local npm run build`.

No migration, no backend change, no changelog entry (an error-wording fix, not a shipped feature).

## Second opinion

Second opinion: skipped (quota, resets in about 3h44m from 2026-12-14 evening; Gemini returned 429 RESOURCE_EXHAUSTED).

## Review

Opus final review found 1 Important (refresh read detail only on 409/422, missing the 429, 502 and 503 source errors), accepted and fixed. 3 Minor: fixture strings aligned to the real backend wording (fixed); two tests are regression guards that pass before the fix, noted. Gemini final: skipped (quota, 429).
