---
type: design
status: done
kind: feature
mode: auto
---

# Cover art on the selected case (#717)

Epic: #708. Spike: [`2026-12-03-shelf-3d-spike.md`](2026-12-03-shelf-3d-spike.md) ("Cover
art needs no proxy", and the blank-face finding under "Prototype").

## Problem

Joey chose to show cover art on the 3D case as well as in the drawer. IGDB serves covers
with `access-control-allow-origin: *`, so `TextureLoader` with `crossOrigin =
'anonymous'` loads them without tainting WebGL.

## Scope

- **In:** an on-demand cover texture cache, the cover on the front face of the selected
  case (and the hovered one), failure fallback, disposal.
- **Out:** Comic Vine covers (#721); preloading.

## Solution

```mermaid
sequenceDiagram
    participant C as Case (selected or hovered)
    participant K as coverCache
    participant L as TextureLoader (crossOrigin anonymous)
    C->>K: request(id, cover_url)
    alt cached
        K-->>C: texture
    else first time
        K->>L: load(url)
        L-->>K: texture | error
        K-->>C: texture, or null (keep the procedural front)
    end
    Note over K: dispose all on unmount
```

- `lib/coverCache.js` (pure, injected `load(url) → Promise<texture>` and `dispose`):
  `get(id, url)` returns a promise shared by concurrent callers; a failure is remembered
  as `null` for that id (no retry loop, no console error); `clear()` disposes every loaded
  texture. A small LRU cap (24) disposes the least recently used beyond it.
- `components/shelf3d/useCoverTexture.js`: `useCoverTexture(item, active)` → texture or
  null; requests only while `active` (selected or hovered).
- The front of a case is the face that shows when #715 turns it about 35° toward the
  camera. With the spine as `+z` (#714), the cover is the box's side face `+x` (a case's
  front cover, spine-out on a shelf, faces sideways). Its material gets `map` = cover,
  `needsUpdate = true` when the map is set or cleared (the spike's blank-white face), and
  the texture's `colorSpace = SRGBColorSpace`. The cover is fitted to the face (game
  covers are about 3:4, the face is depth × height ≈ 1.35 × 1.70, close enough to stretch
  without visible distortion; N64 boxes are landscape: use `center` + `repeat` to fit,
  letterboxed in the case colour).

## Decisions and tradeoffs

- **Hovered too** (story: "if cheap enough"): yes, since a hover is a single request,
  cached after. Throttled: a hover only requests after 150 ms on the case, so sweeping the
  pointer across a row does not fire twenty requests.
- **Remember failures** rather than retrying: a dead cover stays procedural for the
  session, with no console noise.
- **LRU 24**: covers are 264 × 374 JPEGs from IGDB (`t_cover_big`); 24 is plenty of
  history and bounds GPU memory.

## Sources

- Spike doc (CORS check on `images.igdb.com`; blank face without `needsUpdate`).
- three `TextureLoader.setCrossOrigin`, `Texture.colorSpace`, `Material.needsUpdate`.
- `frontend/src/components/shelf3d/Case.jsx` (#713), selection (#715), spines (#714).

## Open questions

None.

## Smoke check

None (flagged route).

## Plan

### Phase A (starts now; new files only)

#### Task 1: `coverCache.js` (TDD)

- Tests with a fake `load`: one load per id under concurrent `get`s; a rejected load
  resolves `null` and is not retried; `clear()` disposes each loaded texture once; the LRU
  cap disposes the oldest; a null/empty URL resolves `null` without calling `load`.

#### Task 2: `useCoverTexture` (TDD)

- With an injected cache: inactive → null and no request; active → the texture after it
  resolves; the 150 ms hover delay (fake timers) for the hovered case; unmount does not
  set state after resolve.

### Phase B (after #714 and #715 merge; rebase on `main`)

#### Task 3: the cover on the case

- In `Case.jsx` (or the material hook #714 adds): the `+x` face's material takes the cover
  map when present; `needsUpdate` on change; fit for landscape boxes; the cache is created
  per Scene and cleared on unmount.
- Unit test of the failure path through the hook (load rejects → procedural face, no
  `console.error`).
- Browser check: select a game, screenshot its case with the cover, both themes; confirm
  no CORS or tainted-canvas errors in the console.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`.

### Ship notes

No migration, no backend change, no changelog entry (dark).
