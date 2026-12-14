---
type: spike-findings
status: planned
kind: spike
mode: gated
---

# Spike: 3D shelf approach and feature flag (#709)

Epic: #708. Brief: [`2026-12-03-shelf-3d-cartooney-design.md`](2026-12-03-shelf-3d-cartooney-design.md).
This spike decides how the brief lands in this codebase, chooses the feature flag, and
files the stories. The prototype it built was thrown away.

## Decisions (Joey, 2026-12-03)

| Open question in the brief | Answer |
|---|---|
| Scope of items | **Games only** first. Comics on the bookcase is a deferred story. |
| Entry point | **Third button in `LayoutToggle`** (`Cards \| Spines \| 3D`), navigating to `/shelf/3d`. Added at launch, not before. |
| Who sees it while dark | **The signed-in admin only.** |
| Cover art | **On the 3D case too**, as well as in the DOM drawer. |
| Props and flair | My call: no props in v1; a deferred story. |

## Findings

### Cover art needs no proxy

The brief assumed hotlinked covers would taint WebGL and need a backend proxy. They do
not, for games:

- `images.igdb.com` answers with `access-control-allow-origin: *` (checked with
  `curl -sI -H "Origin: https://joey-haas.dev"` on a live cover, 2026-12-03).
- Every game in `/api/public/items` (109 of them on 2026-12-03) has an IGDB `cover_url`.

So a `THREE.TextureLoader` with `setCrossOrigin('anonymous')` loads covers directly. No
backend change. Comic Vine covers have not been checked; that is the comics story's
problem.

### There is no feature-flag mechanism yet

- Build-time env is only `VITE_API_URL` (`frontend/src/lib/api.js`) and
  `VITE_DAILY_SALT` (`frontend/src/lib/dailyConfig.js`).
- The travel log "shipped dark" by content alone: the route is always registered, but
  with no published trip the nav hides it and prerender skips it
  (`RootLayout.jsx`, `prerender-lib.mjs`). Anyone with the URL sees an empty page. That
  is unlisted, not gated, and it does not fit a view that renders real data.
- RootLayout already checks the session on every public page
  (`apiFetch('/api/auth/me?quiet=1')`) and passes `signedIn` through outlet context, read
  with `useOutletContext()` (as `AdminCatalogue.jsx` does). It is squashed with
  `Boolean()`, so a page cannot tell "still checking" from "signed out".

### Routing

- A static `shelf/3d` route must sit before `shelf/:id` in `App.jsx`.
- **Slug collision:** `backend/item_slugs.py` `RESERVED` lists the `/shelf/` pages that
  are not items. `3d` is not on it, so a game could be slugged `3d` and be unreachable.
  Add it (a code change, no migration; check no live item has that slug first).
- `WIDE_ROUTES` (`['/shelf', '/daily']`) already covers `/shelf/3d` through `isUnder`.
- A route not in `STATIC_PAGES` is served by `render.yaml`'s `/*` catch-all with the
  generic head, no canonical, and no sitemap or search entry. That is what we want while
  the view is dark. At launch a `STATIC_PAGES` row brings prerender, sitemap, search, the
  axe run (`e2e/routes.js` builds from it) and a `render.yaml` rewrite (parity is tested
  by `prerender-lib.test.mjs`).

### Bundle

- `scripts/check-entry-chunk.mjs` (run in CI, `ci.yml`) only looks for tailwind-merge in
  the entry chunk. It has no size limit and does not check for `three`.
- `vite.config.js` has no `manualChunks` and no size budget.
- Versions with React 19.2.8 (lockfile): `three@^0.187`, `@react-three/fiber@^9.8`
  (peer `react >=19 <19.4`: **a React 19.4 upgrade will need a newer fiber**),
  `@react-three/drei@^10.7`.

### Prototype

Built on the branch, measured, then reverted (2026-12-03). Twelve placeholder cases on a plank,
`MeshToonMaterial` with a stepped gradient, inverted-hull outlines, Canvas2D spines read from
the tokens, hover pull-out, drei `OrbitControls`, production build under `vite preview` in
headless Chromium.

| Chunk | Raw | Gzip |
|---|---|---|
| Entry, before | 490,071 B | 156,988 B |
| Entry, with the lazy route | 490,398 B | 157,090 B |
| Lazy page: three + R3F + drei `OrbitControls` | 954,883 B | 255,331 B |
| Lazy page: three + R3F, `OrbitControls` from `three/examples/jsm` | 959,261 B | 255,012 B |

- The entry chunk grows by about 100 B gzip (the route), and `check-entry-chunk.mjs` passes.
- drei tree-shakes: it costs nothing over the three-only route. **About 255 KB gzip is the
  price of three + R3F** and is paid only on `/shelf/3d`.
- No peer warnings or React 19 problems; resolved three 0.187.0, R3F 9.8.2, drei 10.7.9.
- An IGDB cover loaded through `TextureLoader` with `crossOrigin = 'anonymous'` with no CORS
  or tainted-canvas error, in both themes. **But the hovered case's front face drew blank
  white**: most likely a `map` swapped from null after mount without
  `material.needsUpdate = true`. Not tested; the cover story owns it.
- Tokens read correctly in dark and light. The spike read them once at mount; a live theme
  toggle needs the textures rebuilt (already in the spine story).
- three logs `THREE.Clock deprecated, use THREE.Timer` (from R3F's loop): harmless, but the
  e2e console checks will see it.
- **jsdom returns null for `getContext('webgl')` and for `getContext('2d')`.** Component
  tests mock the canvas or exercise the no-WebGL fallback; spine text fitting must take an
  injected `measureText` so it is testable as a pure function.
- Not checked: `useSnapshotThenLive('items')` in the scene (no snapshot or backend locally;
  the spike used fake items).

## The feature flag

A small, general mechanism in code, not an env var: the flag's state ships in the bundle
and changes by PR, so turning it on is reviewed like any other change, and it needs no
Render setting (an always-stop).

```js
// frontend/src/lib/flags.js
export const FLAGS = {
  shelf3d: 'admin', // 'off' | 'admin' | 'on'
}
```

- `useFlag(name)` returns `'checking' | true | false`. `'on'` is always true, `'off'`
  always false, `'admin'` follows the session check. In `npm run dev`, a `?flags=shelf3d`
  query turns a flag on for that tab, so local work needs no sign-in. Production ignores
  it.
- RootLayout adds a `session` value (`'checking' | 'in' | 'out'`) to its outlet context
  next to the existing `signedIn` boolean, which keeps its meaning for current readers.
- `FlaggedRoute` wraps the route: `'checking'` renders the page skeleton, `false` renders
  the site's not-found page, `true` renders the lazy page. The lazy import only runs once
  the flag passes, so a public visitor never downloads `three`.
- While the flag is `'admin'`: no `STATIC_PAGES` row, no `render.yaml` rewrite, no
  sitemap, no nav or `LayoutToggle` entry, no changelog line. The chunk is public in
  `dist` (unlisted, not secret); nothing in it is private.
- Tests: unit tests for `useFlag` in each state; the public e2e suite asserts `/shelf/3d`
  shows not-found; the admin e2e suite (test-login) asserts it renders.

```mermaid
stateDiagram-v2
    [*] --> checking: RootLayout session check
    checking --> render: flag on, or admin and signed in
    checking --> notFound: flag off, or admin and signed out
    render --> [*]: lazy chunk loads
    notFound --> [*]
```

**Launch** is one PR: `shelf3d: 'on'`, the `LayoutToggle` button, the `STATIC_PAGES` row,
the `render.yaml` rewrite, a smoke title, `docs/design-system.md` and the changelog entry.
**Removal** is a later chore: delete the flag and `FlaggedRoute` around the route once the
view has been live a week.

## Stories and order

Filed as sub-issues of #708. A story waits on the ones named in its row.

| # | Story | Waits on |
|---|---|---|
| #710 | Feature flag and the dark `/shelf/3d` route | — |
| #711 | Extract the games shelf pipeline into a hook | — |
| #712 | Scene, toon material, outlines and the WebGL fallback | #710 |
| #713 | Bookcase layout engine and case shapes | #711 |
| #714 | Procedural spine textures with theme sync | #712 |
| #715 | Hover, select, camera and reduced motion | #712, #713 |
| #716 | Inspection drawer and accessible list | #715 |
| #717 | Cover art on the selected case | #715 |
| #718 | Search and filter on the bookcase | #711, #715 |
| #719 | Launch: flag on, entry point, docs and changelog | #714, #716, #717, #718 |
| #720 | Remove the flag | #719 |
| #721 | Comics on the bookcase (deferred) | #719 |
| #722 | Shelf props (deferred) | #719 |

#710 and #711 can run in parallel, then #712 and #713, then #714 and #715.

## Ship notes

No migration. One backend change (story 1: `3d` in `RESERVED`). No secrets or Render
settings.
