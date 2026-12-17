---
type: design
status: done
pr: 1224
issue: 1095
epic: 962
kind: refactor
mode: auto
---

# Decompose PlayNext (#1095, epic #962, #992)

## Problem

`frontend/src/pages/PlayNext.jsx` is 671 lines: the option tables, `Chip`, `ChipRow`, `PickCard`, and the page
component with about 270 lines of state, effects and writes. Story 22 of the spike
(`2026-12-14-frontend-server-state-spike-findings.md`) asks for what #1086 and #1090 did: a shell in `pages/` at
200-350 lines, the hook and sub-components in the feature folder (`features/recs/admin/`, next to the hook from #1083).

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; what the page reads or renders; the backend.

## Solution

```mermaid
flowchart LR
  P[pages/PlayNext.jsx<br/>shell: header, load states, derived values, page JSX] --> L[playNextLib.js<br/>option tables, toggle]
  P --> C[PlayNextParts.jsx<br/>Chip, ChipRow, PickCard]
  P --> H[usePlayNext.js<br/>state, effects, writes]
```

`App.jsx` still lazy-imports `pages/PlayNext.jsx`, so the chunk stays `PlayNext-<hash>.js` and the entry-chunk guard's
exclusion of `PlayNext` is unchanged. The new modules are imported only by the shell or a sibling, so Rollup keeps
them in that chunk. The items read stays `useItemsRead()` (#1082, via `useQuery`); the `round` re-read of
`/api/picker/continuing` and `/api/picker/skipped-today` after pin and Never, and the `ADMIN_KEYS.items`
invalidation, move unchanged.

## Decisions and tradeoffs (my call)

- One hook (`usePlayNext`) for all of the page's state, effects and writes: they share setters (`setError`,
  `setRound`, `setExclude`) and `send`; splitting would thread them through, a behaviour risk in a pure move.
- `PlayNext.test.jsx` (882 lines) and `shelfItemsReads.test.jsx` already pin the page, so no characterization suite.
- Second opinion: skipped (quota weekly, resets 2026-12-21).

## Before / after, non-verbatim spots, sizes

| File | Before | After |
|---|---|---|
| `pages/PlayNext.jsx` | 671 | 304 |
| `features/recs/admin/usePlayNext.js` | | 255 |
| `features/recs/admin/PlayNextParts.jsx` | | 151 |
| `features/recs/admin/playNextLib.js` | | 51 |

Non-verbatim spots (everything else moved verbatim; imports and `export` keywords change):

1. `toggle` moved out of the component into `playNextLib.js` as `export function toggle`, body unchanged (dedented).
2. The component's doc comment moved to `usePlayNext`; the shell has a new two-line comment.
3. `usePlayNext()` ends with an appended `return { ... }` of the 28 values the page reads; the shell destructures it.
4. `SIZES`, `TYPES`, `SIZE_HINTS`, `MOODS`, `PROFILE_NUDGE_BELOW`, `GENRES_SHOWN`, `START_LABELS` gain `export`.

Test retargets (no test body changed): `adminPolish.test.js` CHIP_COUNT file list `pages/PlayNext.jsx` becomes
`features/recs/admin/PlayNextParts.jsx` (the chips moved); `adminCopyBaseline.json` gains
`features/recs/admin/PlayNextParts.jsx: 4` (the scan reads `features/*/admin/**`; those are `PickCard`'s four existing
inline strings, which `pages/PlayNext.jsx` was never scanned for). `PlayNext.test.jsx` and `shelfItemsReads.test.jsx`
are unchanged.

Build (`VITE_DAILY_SALT=dummy`), main (a34604de) vs branch: `PlayNext` chunk 9.67 kB / gzip 3.74 kB to 10.23 kB /
3.97 kB (+0.23 KB: hook and component wrappers and the returned object's names do not minify); entry chunk
`index-Bco10w8o.js` byte-identical; total JS gzip 1,026,029 to 1,026,321 bytes (+292). `check-entry-chunk.mjs` passes.
No new chunk; chunk name `PlayNext` unchanged.

## Tasks

1. Move the code. 2. Sizes, `wc -l`, Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

Admin-only page; `e2e-admin` in CI covers it.
