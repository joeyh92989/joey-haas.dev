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
  H --> R[look up the key of this PR's newest marker]
  R -->|passed, same hash, first attempt| S[skip, log which run passed]
  R -->|anything else| P[save a 'started' marker]
  P --> B[new branch, stamp, upgrade, schema diff comment]
  B -->|every step succeeded| W{base's last migration over an hour old?}
  W -->|yes| Q[save a 'passed hash' marker]
  W -->|no or unsure| K[keep 'started']
```

**Inputs** (hashed from git objects, path and blob id):

- from the checked-out tree (on a PR, the merge of head into base) and from `origin/<base>`, each:
  `backend/migrations/**` except `*.md`, `backend/alembic.ini`, `backend/pyproject.toml`,
  `backend/requirements.txt`, `backend/constraints.txt`, and every local module under `backend/`
  reachable by `import` from `migrations/env.py` and `migrations/versions/*.py`;
- from the checked-out tree: `.github/workflows/ci.yml` (the rehearsal steps) and the script itself;
- the Neon project id.

A symlink or submodule anywhere under `backend/` fails the hash, so the job rehearses.

**Marker** (GitHub Actions cache): the state is in the key, and no cache content is ever read. The
newest entry under `neon-rehearsal-pr<N>-` wins. A rehearsal saves `...-<run id>-<attempt>-started`
before it touches Neon and `...-passed-<hash>` only after its last step. A failed or cancelled run
therefore leaves `started` as the newest, and the next push rehearses. The restore step is
`lookup-only`: it sets `cache-matched-key` and extracts nothing, because an extracted archive can
write anywhere on a runner that holds the Neon key. `decide` matches the whole key and rebuilds the
passed run's URL from the run id.

**One-hour rule**: after a migration merges, `origin/<base>` has it before `deploy.yml` has migrated
production. `settled` records no pass while the base's last first-parent commit touching
`backend/migrations/versions` is younger than 3600 seconds. It gates only the `passed` save, never
the rehearsal.

## Decisions (my call)

| Decision | Why | Gives up |
|---|---|---|
| The newest marker's key carries the hash; the lookup is never for a hash | Looking a hash up would skip after A passed, B passed, back to A, leaving B's schema diff in the comment. It would also skip on a revert after a failed run | Two small saves per rehearsal |
| Import closure computed from source, not a fixed file list | A migration that starts importing a new module is covered without editing CI. `env.py` imports the models and a migration may import them, so the closure is a deliberate over-approximation (`core/db_base.py` sets no `naming_convention`) | A model edit in a fix round rehearses again |
| Whole `ci.yml` and whole requirements files | Cheap to reason about, errs towards rehearsing | An unrelated CI or pin change costs one extra branch |
| A re-run (`run_attempt` > 1) always rehearses | The way to force a rehearsal without deleting a cache | "Re-run all jobs" makes a branch |
| Any doubt rehearses: script error, lookup failure, cache miss or eviction, unknown key form | Fail safe | |
| Test runs as a step of `neon-rehearsal` itself | The `scripts` job belongs to open PR #1328 | The test does not run on fork or Dependabot PRs |
| `actions/cache` restore and save pinned by commit | The job holds the Neon key | Manual bumps |
| No new permission or secret | The cache service uses the runner's own token | |

Stacked PRs: CI runs only for PRs into `main`, so a stacked PR rehearses once it is retargeted and
pushed. Cache entries from a PR are scoped to its merge ref, so one PR cannot satisfy another; the key
carries the PR number too. When skipped, the earlier schema diff comment stays and still describes the
same inputs.

## Limits

- Production's schema changing by itself (a hand-applied migration) does not change the hash.
- The one-hour rule does not cover a failed or slow deploy that leaves production behind `main` for
  longer.
- A skipped PR's Neon branch may already have expired (seven days); the schema-diff comment remains.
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

Python stdlib only, 3.9+. Three subcommands:

- `hash --head <rev> --base <rev> [--salt <text>]` prints one hex digest of the inputs above. Exits
  non-zero, printing nothing on stdout, when a revision or a Python file cannot be read or parsed, or
  on a symlink or submodule under `backend/`, or when a tree has no `backend/migrations/versions`.
- `decide --matched-key <key> --prefix <p> --hash <hex> --attempt <n> --runs-url <url>` prints
  `rehearse=true|false` on stdout and the reason on stderr, always exits 0. `false` only when the key
  is `<prefix><run id>-<attempt>-passed-<hash>` with the same sha256 and attempt is `1`.
- `settled --base <rev> --seconds <n>` prints `settled=true|false` the same way. Any doubt is `false`.

Tests (temporary git repos): new migration, edited migration, push that touches no input, base
migration added, imported module changed (direct and transitive), unimported module changed,
`env.py`, constraints, `pyproject.toml` and `ci.yml` changed, `git mv` of an input, `--list`,
symlinks and a gitlink, failed run (`started` key), no key, malformed keys, empty hash, re-run
attempt, unreadable revision, and `settled` on old, young, merged, future-dated and missing
migration commits.

### 2. Workflow, READMEs

`neon-rehearsal`: run the test; hash; look up the key; decide; save `started`; gate every existing Neon,
Python and comment step on the decision; check `settled`; save `passed` (its steps cannot fail the job). Update `.github/workflows/README.md` (when a rehearsal
is skipped, how to force one) and `scripts/README.md`. `actionlint` clean if available.

Ship notes: no migration.
