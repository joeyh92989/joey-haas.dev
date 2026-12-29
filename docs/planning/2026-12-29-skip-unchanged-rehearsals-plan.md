---
type: plan
status: active
issue: 1336
epic: 366
kind: fix
mode: auto
---

# Skip a Neon rehearsal whose inputs have not changed (#1336)

## Problem

`neon-rehearsal` (`.github/workflows/ci.yml`) compares the whole PR with its base, so once a PR has a
migration every push deletes `pr-<number>` and branches production again. Child-branch writes count
against the free plan's monthly storage allowance even after deletion, and Neon emailed that it was used
up.

## Scope

In: the `neon-rehearsal` job, a script with its test, the two READMEs.
Out: other jobs, `pr-closed.yml`, secrets, repository settings, any Neon call from outside the job.

## Solution

```mermaid
flowchart TD
  C{PR changes a migration?} -->|no| N[nothing]
  C -->|yes| H[hash the rehearsal inputs, merged tree and base]
  H --> R[restore this PR's newest marker]
  R -->|passed, same hash, first attempt| S[skip, log which run passed]
  R -->|anything else| P[save a 'started' marker]
  P --> B[new branch, stamp, upgrade, schema diff comment]
  B -->|every step succeeded| Q[save a 'passed hash' marker]
```

**Inputs** (hashed from git objects, path and blob id):

- from the checked-out tree (on a PR, the merge of head into base) and from `origin/<base>`, each:
  `backend/migrations/**` except `*.md`, `backend/alembic.ini`, `backend/requirements.txt`,
  `backend/constraints.txt`, and every local module under `backend/` reachable by `import` from
  `migrations/env.py` and `migrations/versions/*.py`;
- from the checked-out tree: `.github/workflows/ci.yml` (the rehearsal steps) and the script itself;
- the Neon project id.

**Marker** (GitHub Actions cache, one tiny file): the newest entry under
`neon-rehearsal-pr<N>-` wins. A rehearsal saves `started` before it touches Neon and `passed <hash>`
only after its last step. A failed or cancelled run therefore leaves `started` as the newest, and the
next push rehearses.

## Decisions (my call)

| Decision | Why | Gives up |
|---|---|---|
| Newest marker holds the hash, rather than the hash being the cache key | A key lookup would skip after A passed, B passed, back to A, leaving B's schema diff in the comment. It would also skip on a revert after a failed run | Two small saves per rehearsal |
| Import closure computed from source, not a fixed file list | A migration that starts importing a new module is covered without editing CI. `env.py` imports the models, whose naming convention shapes `op` calls | A model edit in a fix round rehearses again |
| Whole `ci.yml` and whole requirements files | Cheap to reason about, errs towards rehearsing | An unrelated CI or pin change costs one extra branch |
| A re-run (`run_attempt` > 1) always rehearses | The way to force a rehearsal without deleting a cache | "Re-run all jobs" makes a branch |
| Any doubt rehearses: script error, restore failure, cache miss or eviction, unreadable marker | Fail safe | |
| Test runs as a step of `neon-rehearsal` itself | The `scripts` job belongs to open PR #1328 | The test does not run on fork or Dependabot PRs |
| `actions/cache` restore and save pinned by commit | The job holds the Neon key | Manual bumps |
| No new permission or secret | The cache service uses the runner's own token | |

Stacked PRs: CI runs only for PRs into `main`, so a stacked PR rehearses once it is retargeted and
pushed. Cache entries from a PR are scoped to its merge ref, so one PR cannot satisfy another; the key
carries the PR number too. When skipped, the earlier schema diff comment stays and still describes the
same inputs.

## Limits

- Production's schema changing by itself (a hand-applied migration) does not change the hash.
- A module loaded by `importlib`, or a data file a migration reads from outside `backend/migrations/`,
  is not seen.
- `actions/cache/save` only warns when a save fails. If a `started` save fails and that run then fails, a
  later push that returns to the last passed inputs would skip.
- The skip path cannot run on this PR, which changes no migration.

## Sources

- Cache scope, immutability, newest partial match, 7-day and size eviction:
  <https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching>
- `actions/cache` v6.1.0 (`55cc8345863c7cc4c66a329aec7e433d2d1c52a9`), `restore/` and `save/` READMEs.
- Issue #1336; `.github/workflows/README.md`.

## Open questions

None.

## Smoke check

On the next PR with a migration: the first push logs "rehearsing" and saves two caches; a push that
touches no input logs "skipping" with the passed run's link and Neon shows no new branch.

Second opinion: plan gate not run (low-risk).

## Tasks

### 1. `scripts/rehearsal-inputs.py` and `scripts/rehearsal-inputs.test.sh`

Python stdlib only, 3.9+. Two subcommands:

- `hash --head <rev> --base <rev> [--salt <text>]` prints one hex digest of the inputs above. Exits
  non-zero, printing nothing on stdout, when a revision or a Python file cannot be read or parsed, or
  when a tree has no `backend/migrations/versions`.
- `decide --marker <file> --hash <hex> --attempt <n>` prints `rehearse=true|false` on stdout and the
  reason on stderr, always exits 0. `false` only when the marker reads `passed <hash> <run url>` with the
  same non-empty hash and attempt is `1`.

Tests (temporary git repos): new migration, edited migration, push that touches no input, base
migration added, imported module changed (direct and transitive), unimported module changed, `env.py`,
constraints and `ci.yml` changed, failed run (`started` marker), no marker, garbage marker, empty hash,
re-run attempt, unreadable revision.

### 2. Workflow, READMEs

`neon-rehearsal`: run the test; hash; restore; decide; save `started`; gate every existing Neon, Python
and comment step on the decision; save `passed`. Update `.github/workflows/README.md` (when a rehearsal
is skipped, how to force one) and `scripts/README.md`. `actionlint` clean if available.

Ship notes: no migration.
