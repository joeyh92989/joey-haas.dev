---
status: planned
kind: feature/fix (bug, perf and hygiene sweep)
mode: auto
---

# Non-feature backlog sweep: bugs, perf and hygiene

## Problem

The 2026-12 audit filed about 50 open issues that are not new features: bugs under
`Epic: Bugs and backlog` (#366) and the closet picker epic (#539), two chores, and the
perf and hygiene epics (#959 frontend perf, #960 backend perf, #963 design hygiene,
#964 code hygiene). Joey asked to close them in auto mode with as much parallelism as
the machine allows.

## Scope

**In:** #720, #929, #935–#958, #965–#984, #993–#998.

**Out:** the architecture epics #961 and #962 (#985–#992), the new-feature epics, and
`deferred`/`parked`/`needs-joey` items. Changelog entries: these are fixes, not features,
so no `frontend/changelog.md` bullet (this also avoids the Home baseline churn in
learnings 2026-12-07).

## Solution

PRs run in lanes, and each lane owns its files outright (no two concurrent lanes touch
the same file). Up to four implementers run at once, which is Joey's explicit ask and
the cap in `modules/agents.md`. `uptime` is checked before every dispatch, and the
next dispatch waits while load is above 15. Each PR closes its issues with `Closes #n`.

```mermaid
flowchart LR
  subgraph W1[Wave 1]
    A[A backend closet]
    B[B backend comics/intake/models]
    C1[C1 admin pages]
    D[D public frontend + scripts]
  end
  subgraph W2[Wave 2]
    C2[C2 closet frontend + admin a11y]
    E1[E1 backend shared helpers]
    E2[E2 transactions, clocks, response models]
    F[F frontend perf]
  end
  subgraph W3[Wave 3]
    G[G backend perf]
    H[H design hygiene]
    I[I dead code]
    S[Spikes #980 #998]
  end
  W1 --> W2 --> W3 --> R[#997 Ruff/Pyright, alone]
```

| Lane | Issues | Files it owns (main ones) |
|---|---|---|
| A | #935 #936 #937 #965 #966 #982 | `backend/closet_today_routes.py`, `closet_routes.py`, `closet_resolver.py` |
| B | #943 #945 #946 #968 #969 | `backend/comics_routes.py`, `comics.py`, `intake/reader.py`, `intake/routes.py`, `intake/nightly.py`, `models.py` |
| C1 | #950 #954 #955 #958 #971 | `frontend/src/pages/Admin{Comic,Comics,Collection,Item,Discover,Radar}.jsx`, `PlayNext.jsx`, `Comics.jsx` |
| D | #720 #929 #949 #951 #952 #953 #956 #970 #972 #973 | `PosterGrid.jsx`, `useGamesShelf.js`, `Shelf3D.jsx`, `Item.jsx`, `Next.jsx`, `useLiveRead.js`, `useSnapshotThenLive.js`, layouts, `frontend/scripts/` |
| C2 | #938 #939 #940 #941 #976 | `AdminClosetToday.jsx`, closet components, `closetClasses.js`, `GarmentCheck.jsx`, admin a11y |
| E1 | #944 #947 #948 #957 #967 | `public_next_cache.py`, `submissions.py`, `analytics_routes.py`, `config.py`, `db.py`, `intake/seed_image.py`, `llm.py` |
| E2 | #942 #974 #975 | slow-call transaction boundaries across the routes, clock helpers, `response_model`s, `main.py` |
| F | #977 #978 #979 | entry chunk split, lazy-route Suspense heights, Shelf3D room scene files |
| G | #981 #983 #984 | additive index migration, catalogue bulk update, shared httpx clients |
| H | #993 #994 #995 | class-module tests, `utilities.css`, naming, `print.css` |
| I | #996 | dead route and files |
| Spikes | #980 #998 | decision docs; follow-up stories filed as sub-issues |
| Last | #997 | Ruff rules and Pyright touch the whole backend, so it runs alone after everything else |

## Decisions and tradeoffs (my calls, auto mode)

- **Lane by file, not by epic.** Overlapping issues (#937 N+1 and #982 batching in the
  same router) go to one agent. The cost is uneven lane sizes; the gain is no rebase
  fights.
- **#942 goes with #974 and #975 (E2)**, because all three edit the same route modules.
  It runs after A and B have merged.
- **Spikes decide; they do not build.** #980 and #998 write their decisions into
  `docs/planning/` and file follow-up stories. Building those stories is a later task.
- **#981's migration is additive only** (`CREATE INDEX`). It bumps the head pinned in
  `test_schema_check.py` (learnings 2026-12-11). Anything destructive is an always-stop.
- **Cold review** by a fresh reviewer agent that never sees the author's report, for
  every backend PR (learnings 2026-11-18). Frontend-only PRs get the same review, with
  a check of computed styles where styling changed.
- **Merge:** squash. `strict` is off, so a PR merges once its own checks are green
  (`backend`, `frontend`; `e2e` and `e2e-admin` are read too). Deploy API gates main.

## Per-PR checklist (in every brief)

Worktree `~/Developer/joey-haas.dev-worktrees/<branch>` from `origin/main`. Symlink the
main checkout's `backend/.venv` and `frontend/node_modules`. Failing test first, watched
fail. Run over the whole tree: `ruff check .` and `ruff format --check .` (backend);
`npm run lint`, `npm run format:check` and `npm test` (frontend);
`VITE_DAILY_SALT=local npm run build`; targeted pytest. Push with
`git -C <wt> push origin HEAD:<branch>`, then confirm with `git rev-parse`. Nobody
claims green without reading `gh pr checks`. A new control on a public page runs
`verify.spec.js -g "tap targets"`.

## Smoke check

No pinned titles or routes change. #996 removes `POST /api/import/photos`: check
`scripts/smoke.sh` does not call it. #978 changes lazy fallbacks: the visual baselines
may move (regenerate on the CI runner, per learnings 2026-12-07).

## Ship notes

One migration, #981: additive indexes, applied by Deploy API on merge. No secrets or
production settings change.

## Open questions

None blocking. The spikes' decisions come back in the summary.
