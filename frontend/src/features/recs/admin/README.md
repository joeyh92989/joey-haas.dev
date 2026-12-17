# features/recs/admin

Admin-only recommendations code (#1083, plan: `docs/planning/2026-12-17-recs-hook-design.md`; Play next split out in #1095,
plan: `docs/planning/2026-12-17-decompose-playnext-design.md`).

## `useAdminRecommendations(kind)`

The state machine that `AdminDiscover` and `AdminRadar` share, on the admin query client (`lib/adminQueries.js`).
`kind` is `'discover'` or `'radar'`; it picks the keys (`ADMIN_KEYS.recsDiscover` + `finishedGames`, or
`recsRadar` + `recsWatching`; `staleTime` 0, so every mount re-reads), how a card is dropped, and which answer reads
the lists again (radar after `want`).

| Returned | Meaning |
|---|---|
| `status` | `loading`, `unauthorized` (401/403 or session ended), `error`, `ready` |
| `data` | the cached list (discover `{picks}`, radar `{sections}`), `null` before the first read |
| `extra` | discover: finished games (`[]` if that read fails); radar: watching (a failed read is `status` `error`) |
| `busy`, `message`, `error` | `error` is an action's words, else `LOAD_ERROR` while a read has failed |
| `setError`, `setMessage` | for the page's own words (inside `onResult` / `onAnswered`) |
| `retry()` | read again after a failure |
| `generate(body, onResult)` | POST generate; `onResult(parsedBody)` on success; reads the list again before busy clears, success or not |
| `answer(row, action, onAnswered?)` | POST the answer; 409 is the suggestion's own answer and drops the card; other non-OK keeps it; success drops it and calls `onAnswered(row, action)`; `own`/`want` (never `dismiss`, 409 or non-OK) also invalidate the shared items read (`refreshItems`), a lost reply included, awaited before busy clears. The two list reads keep a 30 s `staleTime` (`adminQueries.js`): their rows are invalidated by every writer of recommendations, while derived fields (`personalised` from items, radar `catalogue.stores_at` from catalogue source refreshes) may lag up to 30 s, except RateAFew, which invalidates. The writers outside this hook invalidate through `refreshRecs` (`lib/refreshRecs.js`): the store list's answers and `useJobRun` for a `/api/recommendations/` job; this hook re-reads its own list as before |
| `refreshPersonalised()` | discover: re-reads only the `personalised` flag |

## Play next (#1095)

Moved verbatim out of `pages/PlayNext.jsx`, which keeps the route shell (`PlayNext`, the header, the loading,
unauthorized and error branches, the derived values and the page JSX). No behaviour change.

| File | What it is | Used by |
|---|---|---|
| `playNextLib.js` | `SIZES`, `TYPES`, `SIZE_HINTS`, `MOODS`, `PROFILE_NUDGE_BELOW`, `GENRES_SHOWN`, `START_LABELS` and the pure `toggle(list, value)` | `pages/PlayNext`, `PlayNextParts` |
| `PlayNextParts.jsx` | `Chip`, `ChipRow` and `PickCard` | `pages/PlayNext` |
| `usePlayNext.js` | `usePlayNext()`: the items read, the picker state, both effects (cards and skips, picks), and the writes (play, unpin, not tonight, never, reroll, skip card, wrap up, log tonight) | `pages/PlayNext` |
| `pages/PlayNext.jsx` | the default-exported page shell (the lazy route; the chunk stays `PlayNext`) | `App.jsx` |

## Rules

- Admin only. No public page, eager page or the entry chunk may import this folder (`check-entry-chunk` guards).
- Writers hand-write their POST, then invalidate and await the re-read through the `QueryClient` captured while
  mounted, so they still invalidate after unmount. Never `return` before the invalidation (it sits in `finally`).
- A lost reply (thrown fetch) invalidates to read the truth; `answer` cancels an in-flight list read first, so a stale
  reply cannot revive a dropped card.
- The pages keep their own copy; the hook carries behaviour only.

Tests sit beside the hook.
