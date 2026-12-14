---
type: plan
status: done
kind: architectural + UI
mode: auto
---

# Plan: recommend a game (#870, #871)

Spec: [`2026-12-11-recommend-a-game-design.md`](2026-12-11-recommend-a-game-design.md).

Two branches. Stream A = #870 (`870-submissions-route`). Stream B = #871
(`871-recommend-form-queue`), phase 1 in parallel with A, phase 2 after A merges.

## Stream A — #870

### Task A1. Shared daily cap
- Move `DailyCap` and its constants into `backend/daily_cap.py`; `analytics.py` imports
  it (keep `from analytics import DailyCap` working by import). Move its tests to
  `tests/test_daily_cap.py`.
- Accept: analytics tests unchanged in behaviour and green; `ruff` clean.

### Task A2. Model and migration 0041
- `models.py`: `SubmissionKind`, `SubmissionStatus`, `PublicSubmission` (enum pattern of
  `OutfitPlanState`). `migrations/versions/0041_public_submissions.py` (additive, with a
  downgrade dropping table and both enum types). Bump `tests/test_schema_check.py` head to
  `"0041"`; add the 0041 cycle test in `tests/test_migrations.py`.
- Accept: `pytest tests/test_migrations.py tests/test_schema_check.py` green.

### Task A3. Public route with guards
- `backend/submissions.py`: `create_submissions_router(factory, secret, now=...)`, token
  route and POST per the contract; mounted in `main.py` beside the track router.
- `tests/test_submissions.py`: one test per guard (bot UA, body cap 413, bad JSON,
  unknown field, wrong kind, title too long / empty / control chars, message too long,
  honeypot, too fast, stale token, forged token, per-IP cap 429, site total 429, replayed
  `request_id` stores one row and does not use a second cap slot, happy path stores the
  normalised row with `ip_hash` and no raw IP). Each guard test asserts the row count.
  Plus: no `/api/public/*` GET answer contains a submitted title (seed one, hit the public
  routes listed in `public.py` and the site-stats route).
- Seen failing first: remove each guard and watch its test fail (learnings 2026-11-18).
- Accept: green; `ruff format`, `ruff check` clean.

### Task A4. Learnings
- `docs/learnings.md`: the #900 lesson (done, first commit).

## Stream B — #871

### Task B1 (phase 1). Recommend form on /shelf
- `frontend/src/components/RecommendGame.jsx` (+ test): a `<details>` "Recommend a game"
  in `Games.jsx` before the tabs. On first open, fetch the token. Fields: title, your name
  (optional), why (optional, 500 counter), a visually hidden honeypot `website` with
  `tabIndex=-1` and `autoComplete="off"`. Submit with `fetch` (`credentials` as the rest of
  /shelf), a `crypto.randomUUID()` `request_id` kept across retries of the same draft.
  States: sending (after 3 s show `WAKING`), sent ("Thanks — I read every one."), 429
  ("That's enough for today. Try again tomorrow."), 422 `stale` → fetch a new token and
  retry once, other errors → plain error line, the draft kept.
- Copy is short and plain; run any visible string past the repo voice.
- Accept: unit tests for each state with a mocked fetch; lint, `npm test`, build green.

### Task B2 (phase 1). Admin page shell
- `frontend/src/pages/AdminSubmissions.jsx` (+ test): list from `GET /api/submissions`,
  pending first, each row Approve / Reject; after a decision, an Undo toast posts
  `pending`. No `window.confirm`. Uses `siteAdminClasses`.
- `adminAreas.js` site area entry `{to: '/admin/site/submissions', label: 'Submissions',
  badge: 'submissions'}`; `App.jsx` lazy route; `prerender-lib.mjs` `ADMIN_ROUTES`;
  `AdminLayout.jsx` badge from `GET /api/submissions/count` (null on failure, as intake).
- Accept: unit tests with mocked fetch built from the contract's shapes; lint, tests,
  build green.

### Task B3 (phase 1). Public e2e and changelog
- `frontend/e2e/recommend.spec.js`: open the disclosure, fill, submit against
  `page.route` mocks for the token and POST (202, 429, stale-then-202), assert copy; axe
  on the open form. Honeypot not focusable.
- `frontend/changelog.md`: one bullet under `## 2026-12-11` (rebase expected, learnings
  2026-12-11).

### Task B4 (phase 2, after #870 merges). Admin routes and admin e2e
- Rebase on `origin/main`. `backend/submissions_admin.py` per the contract, mounted in
  `main.py`; `tests/test_submissions_admin.py` (auth required for all three, ordering,
  decide + undo, 404, count).
- `frontend/e2e/admin-site.spec.js` (or a new admin spec added to
  `playwright.admin.config.js` `testMatch`): seed by POSTing to the public route against
  the real backend (fetch a token, wait 3 s, then POST), open
  `/admin/site/submissions`, approve, undo, reject; badge count changes.
- Accept: backend tests green; `npm run e2e:admin` for the new spec green locally.

## Ship notes

- One migration, 0041, **additive** (new table and two enum types). Applied by Deploy
  API on merge of #870.
- #870 first; #871 after it (B4 needs the table). Merge as two separate PRs.
- `/security-review` on #870's diff (first visitor-text write), and a cold reviewer on
  both PRs (they write data).
- Smoke: as above; `scripts/smoke.sh` unchanged.
