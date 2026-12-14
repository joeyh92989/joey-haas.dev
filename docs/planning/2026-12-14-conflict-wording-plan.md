---
type: plan
status: active
issue: 1077
epic: 962
kind: refactor
mode: auto
---

# One 409 wording through `errorMessage` (#1077)

Story 4 of the frontend state spike (`docs/planning/2026-12-14-frontend-server-state-spike-findings.md`,
"409 wording" and "Implementation stories" 4). Several pages and libs read a 409's body by hand, because
`errorMessage` words every 409 as the catalogue lock. This adds one option to `errorMessage` and moves those
parsers onto it. The words each page shows stay the same.

## Goal

`errorMessage(response, { conflictFallback })`: on a 409, the API's string `detail`, else `conflictFallback`.
Without the option, nothing changes (`ownConflicts` and the lock wording stay).

| Site | Today | After |
|---|---|---|
| `lib/closetLaundry.js` `laundryRefusal` | own 409 parser, else `errorMessage` | `errorMessage(r, { conflictFallback: copy.changedElsewhere })` |
| `pages/AdminClosetReview.jsx` `refusal` | same | same, with its own fallback |
| `pages/AdminDiscover.jsx`, `AdminRadar.jsx`, `AdminStoreList.jsx` | `body.detail ?? 'already answered'` | `conflictFallback: 'already answered'` |
| `pages/AdminPullList.jsx` `detailOf(response, fallback)` (two calls) | own parser | `conflictFallback: fallback`; `detailOf` goes |
| `pages/AdminCollection.jsx` | 409 detail, else the generic line | 409 through `errorMessage`; other statuses keep the generic line |
| `pages/AdminItem.jsx` (save; run) | one parse for 409 and 422 (run: 404 too) | 409 through `errorMessage`; 422 (and 404) keep their own string-detail read |
| `pages/AdminComic.jsx` save | `detailOf` for 409 and 422 | 409 through `errorMessage`; 422 keeps `detailOf` |

## Design calls (auto mode, mine)

1. **Nine sites, not six.** The spike named six; AdminRadar, AdminStoreList and AdminPullList parse a 409 body the
   same way, and the AC is "`grep` finds no other `status === 409` body parser". Fixed-wording 409s (AdminCloset's
   and GarmentCheck's "tagging is already running", `useJobRun`'s `adminCopy.jobRun.conflict`) and
   `closetWeekEdit`'s already-parsed `result.body` are not body parsers and stay.
2. **422 and 404 are not folded in.** `errorMessage` reads a 422's validation list and words a non-JSON body as
   "The server answered 422"; AdminItem and AdminComic show their generic line there today. Folding them in would
   change words, so only the 409 moves. (#1085 reworks those two forms next.)
3. **One edge narrows on purpose:** the recommendation pages printed `body.detail ?? 'already answered'`, so a
   non-string detail would have printed as `[object Object]`; it now gets the fallback. The API only sends strings.
4. No new copy, no changelog entry (refactor, nothing visible).

## Tasks

1. `lib/api.js` + `api.test.js`: tests first (409 with a string detail, a non-string detail, non-JSON, no option
   keeps the lock words, a non-409 ignores the option).
2. Migrate the nine sites; each page's existing 409 test must pass unchanged (the AC). Add a test where a page had
   none for its fallback words.
3. `grep -rn "status === 409" frontend/src` reviewed: what is left is fixed wording or not a Response.

## Accept

`npm run format:check`, `lint`, `typecheck`, `VITE_DAILY_SALT=local npx knip`, full `npm test`, build,
`check-entry-chunk.mjs`, `docs-index.py check`. No route, title or header change, so no smoke-check change.

## Second opinion

Gemini plan gate: skipped, quota (five-hour quota at 3% until about 01:36Z). The coordinator set Opus and
/code-review as the gates for this story.
