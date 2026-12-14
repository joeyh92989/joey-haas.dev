---
type: design
status: done
issue: 1052
epic: 964
pr: 1053
kind: feature / fix (docs + CI, no app change)
mode: gated
---

# Planning docs convention: roll out to joey-haas.dev

## Problem

`docs/planning/` holds 313 docs with no shared frontmatter: 12+ `status` values, 63 docs with no
frontmatter, 114 `planned` docs that mostly shipped long ago, and decisions mixed into
`docs/learnings.md`. An agent can't tell what was decided, what is current, or which ticket a doc
belongs to without reading dozens of files. The convention that fixes this is defined in Joey's sdlc
doctrine (`~/.claude/docs/planning/2026-12-14-planning-docs-convention-design.md`, schema in
`~/.claude/skills/sdlc/scripts/README.md`); this PR adopts it here.

## Scope

In:
- Vendor `scripts/docs-index.py` (validator + `INDEX.md` generator, Python stdlib, no network).
- Backfill frontmatter on all 313 docs with `docs-backfill` (run from `~/.claude`, not vendored):
  163 resolved from git evidence (merged in a PR that also changed code → `done` + `pr`), 122
  normalized, 6 direct maps, 23 answered by Joey. Bodies untouched (frontmatter only).
- Move the 11 `decision` entries in `docs/learnings.md` to `docs/adr/0001…0011`; learnings keeps a
  pointer line per entry and all 24 lessons.
- Generate and commit `docs/planning/INDEX.md`; the backfill writes `docs/planning/.docs-index.json`
  (`cutover`, `backfilled` = 2026-12-14).
- CI: a `docs` job in `ci.yml` running `python3 scripts/docs-index.py check` on every PR.
- `CLAUDE.md`: the specs-and-plans bullet points to `INDEX.md` and the schema; `scripts/README.md`
  gets a row for `docs-index.py`; `.github/ISSUE_TEMPLATE/task.md` gets a `Plan:` line.

Out:
- Making `docs` a required check (branch protection is Joey's call, after this lands).
- Any change to app code, the `changes` job's docs-only rule, or doc bodies.

## Solution

```mermaid
flowchart LR
  P[docs-backfill propose] --> L[Joey's 23-doc list]
  L --> A[docs-backfill apply]
  A --> D[docs-backfill adr]
  D --> W[docs-index write]
  W --> C[docs-index check: 0 problems]
  C --> PR[PR + docs CI job]
```

The `docs` job is cheap (checkout + one stdlib script, no install) and runs on docs-only PRs too,
which is the point: every later plan PR is docs-only.

## Decisions and tradeoffs

- Evidence first (Joey, option A): a doc that reached `main` in a merged PR with code changes is
  `done` with that PR's number. Docs-only planning PRs and direct commits go to Joey.
- No issue numbers inferred from body text; unparseable `issue:` prose is kept under `issue_note:`.
- The 11 migrated ADRs keep only what the learnings entry said; the other sections read
  `Not recorded (migrated from learnings).`
- `docs` job not required yet: lets one or two plan PRs prove it before it can block a merge.

## Sources

- Dry runs on scratch clones of this repo (2026-12-14): full pipeline → `check` exit 0, including a
  clean-clone CI simulation with a local gitignored `mockups/`; second `propose` run → 0 changes.
- `.github/workflows/ci.yml` (`actions/checkout@v7`), `scripts/ci-changes.sh` (`scripts/*` is heavy, so
  this PR runs full CI), `scripts/README.md`, `CLAUDE.md` (specs-and-plans bullet).

## Open questions

1. Joey's answers for the 23 docs (list in the PR body / chat).
2. Track as a story? (sdlc asks once; `issue: none` until answered.)

## Smoke check

After merge: `python3 scripts/docs-index.py check` on `main` exits 0; the `docs` job is green on the
next docs-only PR.

---

## Plan

Executed by Claude in the session (scripted, already validated on four clone runs); one commit per step.

1. **Vendor + backfill.** Copy `docs-index.py` to `scripts/`; `apply` with Joey's answers; `adr`;
   `write`. Accept: `check` exits 0; `git diff --stat` touches only `docs/`, `scripts/docs-index.py`;
   no diff hunk past any doc's frontmatter (scripted check).
2. **CI job.** Add `docs` job (`runs-on: ubuntu-latest`, `timeout-minutes: 5`, checkout@v7,
   `python3 scripts/docs-index.py check`). Accept: job green on the PR.
3. **Docs.** `CLAUDE.md` specs-and-plans bullet and its "CI jobs" bullet (add `docs`: runs on every PR,
   not required), `scripts/README.md` row, `task.md` `Plan:` line. Accept: the
   `CLAUDE.md` bullet names `INDEX.md` and the schema README; `check` still 0.
4. **PR** per `sdlc-execution`; this plan doc → `status: done` + `pr:` on the branch at PR time.

Ship notes: no migration, no deploy impact (docs + CI only); `deploy.yml` waits for CI as usual.
