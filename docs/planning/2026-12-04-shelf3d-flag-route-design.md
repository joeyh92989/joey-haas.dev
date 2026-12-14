---
type: design
status: done
pr: 725
kind: feature
mode: auto
---

# Feature flag and the dark `/shelf/3d` route (#710)

Epic: #708 (3D shelf). Spike: [`2026-12-03-shelf-3d-spike.md`](2026-12-03-shelf-3d-spike.md),
section "The feature flag", which this implements.

## Problem

The 3D shelf is built across many PRs that merge to `main`. The site has no feature-flag
mechanism, so there is no way to land a half-finished view without a public page.

## Scope

- **In:** `lib/flags.js` (`FLAGS`, `useFlag`), a `session` key in RootLayout's outlet
  context, `FlaggedRoute`, a lazy placeholder page at `/shelf/3d`, `3d` reserved as a slug
  and counted by analytics, tests, and a "Feature flags" section in `frontend/CLAUDE.md`.
- **Out:** any 3D code or dependency; `STATIC_PAGES`, `render.yaml`, sitemap, nav,
  `LayoutToggle` and changelog (all at launch, #719).

## Solution

```mermaid
stateDiagram-v2
    [*] --> checking: RootLayout session check (signedIn === null)
    checking --> render: flag 'on', or 'admin' and session 'in', or dev ?flags=
    checking --> notFound: flag 'off', or 'admin' and session 'out'
    render --> [*]: lazy chunk requested only now
    notFound --> [*]
```

```js
// frontend/src/lib/flags.js
export const FLAGS = { shelf3d: 'admin' } // 'off' | 'admin' | 'on'
export function useFlag(name) // → 'checking' | true | false
```

- `useFlag` reads `session` from `useOutletContext()`. `'on'` → `true`, `'off'` →
  `false`, `'admin'` → `'checking'` while the session is `'checking'`, else
  `session === 'in'`. An unknown name throws (a typo fails loudly in tests).
- Dev override: only when `import.meta.env.DEV`, a `flags` query param (comma list,
  read with `useSearchParams`) turns the named flags on. A production build drops the
  branch.
- RootLayout context (`RootLayout.jsx:259`) gains
  `session: signedIn === null ? 'checking' : signedIn ? 'in' : 'out'`. `signedIn` stays
  `Boolean(signedIn)`. AdminLayout spreads the context, so admin pages get it too.
- `components/FlaggedRoute.jsx`: `<FlaggedRoute flag="shelf3d"><Shelf3D /></FlaggedRoute>`.
  `'checking'` → the RootLayout Suspense fallback markup (`<p className="muted"
  role="status">Loading…</p>`); `false` → `<NotFound />`; `true` → children inside
  `Suspense`. `Shelf3D` is `lazy(() => import('./pages/Shelf3D.jsx'))`, so its chunk is
  requested only when rendered.
- `pages/Shelf3D.jsx`: a placeholder: page title "3D shelf", an `h1` "3D shelf" and one
  line saying the view is in progress. Noindex like `NotFound`.
- Route `<Route path="shelf/3d" …>` sits before `shelf/:id` in `App.jsx`.
- Backend: `"3d"` in `RESERVED` (`backend/item_slugs.py:23`). That removes `/shelf/3d` from
  `_ITEM_KEY`, so add `"/shelf/3d"` to `_EXACT_PATHS` (`backend/analytics.py:65`) and
  update the comment at 59–64; otherwise `test_every_public_route_in_the_app_is_counted`
  fails. No live item has the slug `3d` (checked against `/api/public/items`, 2026-12-04).

## Decisions and tradeoffs

- **Flag in code, not env** (spike): flipping it is a reviewed PR, and no Render setting
  (an always-stop) is involved.
- **Unknown flag throws** (my call): flags are few and named in code.
- **Reserved + exact analytics path** (my call), over leaving `3d` as an item key: a game
  slugged `3d` would be unreachable, and views of the page would be filed as an item.
- **No shared skeleton exists**; the route reuses the RootLayout Suspense fallback line
  rather than adding one.

## Sources

- `frontend/src/App.jsx:20-59` (lazy pages), `163-174` (shelf routes), `254` (catch-all).
- `frontend/src/layouts/RootLayout.jsx:163-170, 220-236, 259, 277, 336`.
- `frontend/src/pages/Next.test.jsx:105-111` (outlet context test pattern),
  `layouts/RootLayout.test.jsx:169-290` (context probe).
- `frontend/src/App.test.jsx:164-222, 273-283` (TITLES must cover every `<Route path=` line).
- `backend/item_slugs.py:20-26`, `backend/tests/test_item_slugs.py:71-75`,
  `backend/analytics.py:59-99`, `backend/tests/test_analytics.py:366-409`.
- `frontend/e2e/smoke.spec.js:36-38` (not-found assertion);
  `frontend/playwright.admin.config.js:29-35` (explicit admin spec list),
  `frontend/e2e/admin-site.spec.js`.

## Open questions

None.

## Smoke check

None: `/shelf/3d` is not in `scripts/smoke.sh`, and no title changes.

## Plan

### Task 1: backend: reserve `3d`, count `/shelf/3d`

- **Files:** `backend/item_slugs.py`, `backend/analytics.py`, `backend/tests/test_analytics.py`.
- `test_a_reserved_page_name_is_suffixed` covers `3d` automatically (parametrised over
  `RESERVED`). Add a test that `normalise_path('/shelf/3d') == '/shelf/3d'`.
- **Accept:** `cd backend && ./.venv/bin/pytest tests/test_item_slugs.py tests/test_analytics.py`
  green; `ruff check` and `ruff format --check` clean.

### Task 2: `flags.js` and the `session` context (TDD)

- **Files:** create `frontend/src/lib/flags.js`, `frontend/src/lib/flags.test.jsx`; edit
  `frontend/src/layouts/RootLayout.jsx`, `frontend/src/layouts/RootLayout.test.jsx`.
- Tests for `useFlag`: `'on'`, `'off'`, `'admin'` × session `checking`/`in`/`out`; unknown
  name throws; dev `?flags=shelf3d` → true while signed out; with `DEV` stubbed false
  (`vi.stubEnv('DEV', false)`) the param is ignored. RootLayout: context has
  `session: 'checking'` before `/api/auth/me` answers, then `'in'`/`'out'`; `signedIn`
  unchanged.

### Task 3: `FlaggedRoute`, the placeholder page and the route

- **Files:** create `frontend/src/components/FlaggedRoute.jsx` (+ `.test.jsx`),
  `frontend/src/pages/Shelf3D.jsx`; edit `frontend/src/App.jsx`, `frontend/src/App.test.jsx`.
- Tests: checking → status line; off → "Not found" heading; on → placeholder heading; the
  lazy import is not called while off (mock the page module and assert it was not
  rendered). Add the `TITLES` row in `App.test.jsx` for `/shelf/3d` matching what that test
  renders signed out (the not-found title).
- **Accept:** `/shelf/3d` signed out shows Not found, `/shelf/some-game` still shows the item.

### Task 4: e2e

- **Files:** `frontend/e2e/smoke.spec.js` (public: `/shelf/3d` shows the `Not found` h1),
  `frontend/e2e/admin-site.spec.js` (signed in: the `3D shelf` h1 renders).
- **Accept:** `VITE_DAILY_SALT=local npm run build && npx playwright test e2e/smoke.spec.js`
  and `npm run e2e:admin -- e2e/admin-site.spec.js` green (the admin run needs local Postgres).

### Task 5: docs and checks

- **Files:** `frontend/CLAUDE.md`: a `## Feature flags` section: where flags live, the three
  values, `useFlag`/`FlaggedRoute`, the dev `?flags=` override, that a flagged route gets
  no `STATIC_PAGES` row, `render.yaml` rule, nav or changelog until launch, and how to
  remove a flag.
- From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`, build. Backend:
  `ruff check`, `ruff format --check`, the targeted tests above.

### Ship notes

No migration. One backend code change (`RESERVED`, `_EXACT_PATHS`); the API deploys via
Deploy API on merge. No changelog entry (dark). No secrets or Render settings.
