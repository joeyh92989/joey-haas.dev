---
type: design
status: done
issue: 1097
epic: 962
pr: 1226
kind: refactor
mode: auto
---

# Decompose AdminComicVolume (#1097, epic #962, #992)

## Problem

`frontend/src/pages/AdminComicVolume.jsx` is 689 lines on origin/main (45ae7dd4): the volume edit page's state, load,
writes and handlers plus a long render. Story 13 of the spike (`2026-12-14-frontend-server-state-spike-findings.md`)
asks for a shell in `pages/` at 200-350 lines, with the hook and sub-components in a feature admin folder.

## Scope

In: move code, no behaviour change. Out: the other Frontend arch stories; any change to what the page reads or writes.
Every `refreshItems(queryClient)` call, with the client captured while mounted, stays as written (after-unmount and
lost-reply behaviour). The comic refresh route (#950) is not used by this page and is untouched.

## Solution

Folder: `frontend/src/features/shelf/admin/`, beside the comic and item admin files.

```mermaid
flowchart LR
  P[pages/AdminComicVolume.jsx<br/>shell: states, header, status/collects/delete panels] --> H[useAdminComicVolume.js<br/>state, load, writes, handlers]
  P --> F[VolumeFactsPanel.jsx]
  P --> M[VolumeMovePanel.jsx]
  P --> N[VolumeNeighbours.jsx]
  P --> S[VolumeStatusLine.jsx]
  M --> S
```

The route's lazy import in `App.jsx` is unchanged, so the chunk name (`AdminComicVolume-<hash>`) is unchanged.

## Decisions and tradeoffs (my call)

- One hook: the handlers share `volume`, `facts`, `busy`, `line` and `error`; splitting would thread state, a risk in a pure move.
- `AdminComicVolume.test.jsx` (1102 lines) already pins the page, so no new characterization suite.
- Path-keyed lists checked per `frontend/CLAUDE.md`: `adminDataStyle.test.js`, `adminPolish.test.js`,
  `designFollowups.test.jsx`, `adminCopyBaseline.json` (no entry for this page; scan passes unchanged).
- Second opinion: skipped (quota weekly, resets 2026-12-21). Low risk: a pure move.

## Before (main at 45ae7dd4)

`pages/AdminComicVolume.jsx` 689 lines. Build (`VITE_DAILY_SALT=dummy`): `AdminComicVolume-tOMJIbmN.js` 22.30 kB, gzip
7.17 kB; `adminQueries` gzip 9.65 kB; total JS gzip (`cat dist/assets/*.js | gzip -9 | wc -c`) 950,242 bytes.

## After

| File | Lines |
|---|---|
| `pages/AdminComicVolume.jsx` (shell) | 245 |
| `features/shelf/admin/useAdminComicVolume.js` | 287 |
| `features/shelf/admin/VolumeFactsPanel.jsx` | 156 |
| `features/shelf/admin/VolumeMovePanel.jsx` | 69 |
| `features/shelf/admin/VolumeNeighbours.jsx` | 50 |
| `features/shelf/admin/VolumeStatusLine.jsx` | 28 |

Build: `AdminComicVolume-BHXvVskc.js` 23.20 kB, gzip 7.45 kB (+0.28); `adminQueries` gzip 9.65 kB (unchanged); total JS gzip
950,712 bytes (+470). Chunk name unchanged; no new chunks; per-chunk change under 1 KB (module wrappers, prop plumbing).

Test edits: `AdminComicVolume.test.jsx` unchanged (no import retargets). `adminDataStyle.test.js` `FILES` gained the four
`Volume*.jsx` files. `adminCopyBaseline.json`, `adminPolish.test.js`, `designFollowups.test.jsx` unchanged. README rows added.

Beyond a pure move: the hook wraps `useParams`, `useNavigate`, `useLocation`, `useQueryClient`, `useId`, the state, refs and
effects, `useComicTitles`, and runs before the shell's early return as before; `write`, `toggle`, `saveFacts`,
`saveCollects`, `readContents`, `moveTo`, `remove`, `set` are unchanged but now defined before the early return;
the inline `onLinked` arrow became `async function onLinked(linked)` in the hook (same body); `StatusLine` is now
`VolumeStatusLine`; `Neighbour` is private in `VolumeNeighbours.jsx`; the facts `describe`/`errorFor`/`unplaced` and the move
`others`/`titleWord` derivations moved into their panels; each new file declares its own `COPY` import; `KINDS` is declared in both the shell (for `kindWord`) and `VolumeFactsPanel`; the hook also returns `id` for the breadcrumb; Prettier joined the facts Save button onto one line.

## Tasks

1. Move the code into the files above; shell 200-350 lines. Acceptance: tests, lint, typecheck, knip, prettier, build and
   `check-entry-chunk.mjs` clean.
2. Record `wc -l` and chunk sizes. Opus final review.

Ship notes: no migration; no backend change.

## Smoke check

CI `e2e-admin` loads the volume edit page; the chunk name is the same in the build log.

Second opinion: skipped (quota weekly, resets 2026-12-21).

Opus review: verbatim move confirmed line-by-line; no Critical or Important findings; three Minor notes (doc omissions, now listed above).
