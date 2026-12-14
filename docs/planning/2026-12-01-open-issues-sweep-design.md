---
type: design
status: done
kind: fix + UI/UX (mixed sweep)
mode: auto
---

# Open issues sweep, 2026-12-01

## Problem

32 open issues under the standing epic #366 (bugs, security, architecture), the design epic
#685 and the closet epic #539 can be built without Joey. Two are P0 production breaks (#638
comic edits fail on CORS, #639 the ISBN camera is blocked by Permissions-Policy).

## Scope

**In:** #638 #639 #640 #641 #642 #643 #644 #645 #646 #647 #649 #650 #651 #652 #653 #661
#662 #663 #664 #665 #666 #667 #668 #669 #670 #672 #673 #674 #675 #676 #680 #683.

**Out:** #554 (Joey runs the seed), #555 (production setting), #556 #559 #560 #561 (wait on a
week of real use), #565 (deferred).

## Solution

Ten PRs, grouped so no two PRs that run at the same time touch the same file. Two implementers at
a time (`modules/agents.md`). Each issue body is the spec: its Recommended Fix and acceptance
criteria are what the PR is checked against.

| PR | Issues | Owns |
|---|---|---|
| 1 headers-cors | #638 #639 #640 #667 | `render.yaml`, `frontend/scripts/render-headers.test.mjs`, `backend/main.py`, site-stats cache (`backend/items.py`, public stats) |
| 2 closet-backend | #661 #680 #663 | `backend/closet_today_routes.py`, `backend/closet_images.py`, `backend/intake/seed_import.py` |
| 3 backend-hardening | #641 #642 #662 #668 | `backend/sources/comicvine.py`, `igdb.py`, `backend/public.py`, photo import route, `backend/llm.py`, `frontend/scripts/prerender-lib.mjs` |
| 4 slugs-comics | #643 #647 #669 | `pageTitles.js`, `build-search-index.mjs`, `public_issues.py`, `comics_schemas.py`, `ComicVolume.jsx`, `ComicIssue.jsx`, `ComicDescription.jsx`, `ShelfCardActions.jsx`, `AdminItem.jsx`, `AdminComicVolume.jsx` |
| 5 db-transactions | #645 | the six routes it names; after PR 2 merges (shares `closet_today_routes.py`) |
| 6 frontend-fixes | #646 #664 #644 | `RootLayout.jsx`, `AdminLayout.jsx`, `AdminSitting.jsx`, intake `CheckStep`/`LinkCheck`/`SeedCheck`, `/projects` screenshots and `Projects.jsx` |
| 7 closet-ui | #672 #675 #683 | `OutfitBoard.jsx`, `OutfitRows.jsx`, `AdminClosetProfile.jsx`, `ClosetWhatIf.jsx`, `closetClasses.js`, `adminCopy.js` |
| 8 admin-design | #673 #674 #676 | `AdminShell.jsx`, `adminShellClasses.js`, admin shelf/play-next pages, `Admin.jsx`, `AdminCloset.jsx`, `AdminClosetReview.jsx`, `AdminJobs.jsx`, `ShelfControls.jsx`; after PR 7 (shares `adminCopy.js`) |
| 9 shelf-design | #651 #652 #653 | `tokens.css`, shelf toolbar components, `sharedClasses.js`, `SpineTabs.jsx`, `Next.jsx`, `Now.jsx`, `Home.jsx`, `Games.jsx`, `Comics.jsx`, `StatusMark.jsx`; after PR 8 (shares `ShelfControls.jsx`) |
| 10 page-design | #649 #650 #665 #666 #670 | `HowItWorks.jsx` + tonight files, Daily files, intake demo + `ConfidenceBadge.jsx`, `YearInReview.jsx`, `Stats.jsx`, `frontend/changelog.md` |

Waves (two at a time): 1+2, 3+4, 5+6, 7+10, 8, 9.

```mermaid
flowchart LR
  W1[PR1 + PR2] --> W2[PR3 + PR4] --> W3[PR5 + PR6] --> W4[PR7 + PR10] --> W5[PR8] --> W6[PR9]
```

## Decisions and tradeoffs (my calls, auto mode)

- **No mockup round for the design issues.** Each design issue comes from a screenshot review
  and names its fix (sizes, layout, tokens); the design system (`docs/design-system.md`) is the
  reference. The finish review takes screenshots at 390 and 1440 wide instead.
- **`render.yaml` header changes (#639, #640) are code, not production settings.** They are
  reviewed headers in the repo, not env vars or secrets. The always-stop for production settings
  covers env vars and service settings.
- **One changelog entry**, in PR 10, covering the visible fixes; the other PRs do not touch
  `frontend/changelog.md`, which every PR would otherwise conflict on.
- **#645 runs alone, after PR 2**, because it changes transaction boundaries across four domains
  and shares a file with the closet fixes.

## Sources

Issue bodies (`gh issue view <n>`); `CLAUDE.md`, `frontend/CLAUDE.md`, `backend/CLAUDE.md`;
`docs/design-system.md`; `docs/learnings.md`.

## Open questions

None blocking. Any issue whose fix turns out bigger than its body says is reported in the PR and
the run summary.

## Smoke check

`scripts/smoke.sh` pins titles and headers. PR 1 changes response headers (CORS, Permissions-Policy,
CSP): its brief names `scripts/smoke.sh` and `render-headers.test.mjs`. PR 4 changes link paths:
its brief greps `scripts/smoke.sh` and `e2e/` for UUID paths.

## Plan

Per PR, one Sonnet implementer in its own worktree
(`~/Developer/joey-haas.dev-worktrees/<branch>`):

1. Read each issue in full and the repo `CLAUDE.md` files it touches.
2. Test first for each behaviour fix (pytest or Vitest), then the fix.
3. Targeted local tests for the touched files, `npm run lint` and the build for frontend work.
4. Push, open the PR with `Closes #n` for each issue, link this doc.

Then per PR: an Opus review (plan alignment and bug hunt on `origin/main...<branch>`), plus a
security review for PRs 1, 3 and 5. Findings fixed, CI read, squash merge, Deploy API run read.

**Ship notes:** no migrations. PR 4 may add response fields (additive). PR 1 changes production
response headers; smoke and a camera/CORS check after deploy.

## Outcome

Shipped as PRs #687 #688 #689 #690 #691 #692 #693 #694 #695 #696, plus #697 (a timing-flaky
closet test made deterministic after it failed an unrelated PR). Every PR had an Opus review;
reviews found real defects in most (a missed cache-clear path, the paid-fallback double call, a
Try-now target dropped by the queue filter, an unlocked plan re-read, hidden Daily rejections, an
uncredited Comic Vine cover). Re-plans: #645's closet route waited for #689; #696 made dark
`--sunken` darker than the new `--bg` so recessed surfaces stay recessed. Lessons are in
`docs/learnings.md` (2026-12-01).
