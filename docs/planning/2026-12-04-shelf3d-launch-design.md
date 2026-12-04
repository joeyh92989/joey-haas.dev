---
status: planned
kind: feature
mode: auto
---

# Launch the 3D shelf (#719)

Epic: #708. Spike: [`2026-12-03-shelf-3d-spike.md`](2026-12-03-shelf-3d-spike.md), "Launch".

## Problem

The 3D bookcase is built behind `FLAGS.shelf3d = 'admin'`. Launch makes it public in one
reviewed change: the flag, the entry point, the page's place in prerender, sitemap, search
and smoke, and the docs and changelog.

## Scope

- **In:** the flag; a `3D` link in the games shelf's layout toggle (not comics); links
  back to Cards and Spines on the 3D page; the `STATIC_PAGES` row and `render.yaml`
  rewrite; the runtime `noindex` removed; tests flipped from not-found to rendered; a
  smoke title check; `docs/design-system.md`; the changelog entry; verification after
  deploy.
- **Out:** removing the flag (#720, a week later); comics (#721); props (#722); a visual
  baseline for `/shelf/3d` (see Decisions).

## Solution

```mermaid
flowchart LR
    F["FLAGS.shelf3d = 'on'"] --> R[/shelf/3d renders for everyone/]
    P[STATIC_PAGES row] --> H[prerendered head + sitemap + search + a11y run]
    Y[render.yaml rewrite] --> H
    T[LayoutToggle threeD on Games] --> R
    R --> B[links back: Cards, Spines]
    S[smoke.sh title check] --> D[Deploy API smoke]
```

| Change | Where |
|---|---|
| `shelf3d: 'on'` | `frontend/src/lib/flags.js:11`; update the "Dark until launch" comment in `App.jsx` |
| `3D` option | `LayoutToggle.jsx`: optional `threeD` prop renders a third chip as a `Link` to `/shelf/3d` (carrying `?q=` when set); only `Games.jsx` passes it, so `/shelf/comics` is unchanged |
| Links back | `Shelf3D.jsx`: a small "Cards · Spines" link pair in the header to `/shelf/games` and `/shelf/games?view=spines` |
| Head | `content/pages.js`: a row for `/shelf/3d`, headTitle `3D shelf · My Shelf` (matches `usePageTitle` in `Shelf3D.jsx:16`) |
| Rewrite | `render.yaml`: `/shelf/3d` → `/shelf/3d/index.html`, with the other `/shelf/*` rewrites, above the `/*` catch-all |
| Robots | remove the runtime `noindex` in `Shelf3D.jsx:31-37` |
| Tests | `App.test.jsx`: move `/shelf/3d` from `TITLED_ELSEWHERE` into `TITLES`, rewrite the signed-out not-found case; `e2e/smoke.spec.js:53-65` asserts the page renders (heading `3D shelf`, or the WebGL fallback); `prerender-lib.test.mjs` parity passes |
| Smoke | `scripts/smoke.sh`: `GET /shelf/3d has its own prerendered title` = `<title>3D shelf · My Shelf</title>` |
| Docs | `docs/design-system.md`: a "The 3D shelf" section before "Feature status" (tokens it reads, outline and state colours, the DOM twin: list and drawer), and a `/shelf/3d` row in the Feature status table; `frontend/CLAUDE.md` flag section notes the flag is on |
| Changelog | `frontend/changelog.md`: one bullet under the ship date, linking `/shelf/3d` |

## Decisions and tradeoffs

- **`threeD` prop on `LayoutToggle`** (my call): the toggle is shared with comics; a prop
  keeps comics unchanged until #721.
- **A link, not a pressed button**: the 3D view is another page, not a layout of the same
  grid; Cards and Spines stay `aria-pressed` buttons.
- **Indexable** (my call): the page is public and in the sitemap, so the dark-period
  `noindex` goes.
- **No visual baseline for `/shelf/3d`** (my call): `visual.spec.js` lists pages by hand,
  and a WebGL canvas in CI's headless Chromium is not pixel-stable. The a11y run, smoke
  and the post-deploy screenshots cover it.
- **The flag stays in code for a week** (#720) so turning it back to `'admin'` is a
  one-line revert if launch goes wrong.
- **Copy** (page description, changelog bullet, design-system prose) is drafted by the
  `writer` agent from the repo's voice file, per `sdlc-writing`.

## Sources

- Research on origin/main, 2026-12-04: `LayoutToggle.jsx:18-35`, `Games.jsx:139-150,289`,
  `Comics.jsx:269-271,438`, `content/pages.js:29-57`, `render.yaml:35-37,97`,
  `prerender-lib.test.mjs:837-886`, `scripts/smoke.sh:130-131`, `App.test.jsx:70-108,158-169`,
  `e2e/smoke.spec.js:53-65`, `e2e/a11y.spec.js`, `e2e/routes.js:20-33`,
  `docs/design-system.md:524`, `frontend/changelog.md:7`.
- Prerender only rewrites heads (`scripts/prerender.mjs:1-8`), so WebGL cannot break it.
- Memory: a new rewrite can serve a cached empty 200 for ~5 min after deploy; wait and
  re-smoke before calling it red.

## Open questions

None.

## Smoke check

`scripts/smoke.sh` gains the `/shelf/3d` title check. It can only pass after the deploy
(the prerendered head ships with the static site), so this PR names it: a red smoke right
after deploy is first checked against the ~5 minute rewrite cache.

## Plan

Starts when #714–#718 are merged (rebase on `main` first).

### Task 1: copy (writer agent)

- The `STATIC_PAGES` description, the changelog bullet, the "3D" toggle label and the
  "Cards · Spines" link text, the design-system section prose. Copy lands in
  `content/shelf3d.js`, `content/spine.js` (toggle label beside the others) and the docs.

### Task 2: flag, toggle, links back, robots (TDD)

- Tests first: `LayoutToggle` with `threeD` renders the 3D link (with `?q=`), without it
  renders two buttons; Comics shows no 3D link; Shelf3D renders links back and no
  `noindex`; App.test TITLES row.

### Task 3: head, rewrite, smoke, e2e

- `STATIC_PAGES` row, `render.yaml` rewrite, `smoke.sh` check, `e2e/smoke.spec.js` flipped,
  `admin-site.spec.js` 3D test kept as is (still valid). Run `prerender-lib.test.mjs`,
  `pages.test.js`, `searchIndex.test.js`, the a11y spec on `/shelf/3d` both themes.

### Task 4: docs and changelog

- `docs/design-system.md` section and Feature status row; changelog bullet; flag note in
  `frontend/CLAUDE.md`. If the ship date opens a new `## YYYY-MM-DD` heading, expect Home's
  visual baseline to move (learnings, 2026-11-24): run `update-visual-baselines.yml` on the
  branch and push an empty commit.

### Task 5: after deploy

- Deploy API green and smoke green (re-smoke once after ~5 min if `/shelf/3d` is an empty
  200). Render logs clean. Production screenshots of `/shelf/3d` at desktop and 390 px,
  dark and light, plus a select and a search; `/shelf/comics` shows no 3D link.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`, the smoke and
a11y e2e specs. Backend untouched.

### Ship notes

No migration. `render.yaml` gains one rewrite (Blueprint sync on merge). No secrets or
Render settings. Rollback: revert the PR (the flag returns to `'admin'`).
