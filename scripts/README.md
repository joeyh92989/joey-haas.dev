# scripts/

Shell helpers for shipping. Each is a single bash file with its usage in the
header.

| Script | Does |
|---|---|
| `smoke.sh` | post-deploy smoke test of the site and API |
| `smoke.test.sh` | tests for `smoke.sh`'s status, queue and comics privacy checks against a local stub server (`SMOKE_SH` overrides the script under test) |
| `render-logs.sh` | recent error logs of the API service (needs `RENDER_API_KEY`) |
| `render-routes-diff.sh` | compare the static site's live Render routes with `render.yaml`'s `routes:`; read-only (needs `RENDER_API_KEY`) |
| `render-routes-diff.test.sh` | tests for `render-routes-diff.sh` against a fake `curl` |
| `merge-train.sh` | merge a list of ready PRs into `main` one after another, no idle gap |
| `merge-train.test.sh` | tests for `merge-train.sh` against a fake `gh` |
| `wait-for-ci.sh` | wait until `backend` and `frontend` pass on a commit (used by `deploy.yml`) |
| `wait-for-ci.test.sh` | tests for `wait-for-ci.sh` against a fake `gh` |
| `ci-changes.sh` | read changed file names on stdin, print `heavy=true` or `heavy=false` (used by `ci.yml`'s `changes` job) |
| `ci-changes.test.sh` | tests for `ci-changes.sh` |
| `nightly-workflow.test.sh` | checks that no package-installing step in `nightly.yml` is given a secret, and runs the two cutout steps' shell against stub `pip` and `python` (`NIGHTLY_YML` overrides the file under test) |
| `install-chromium.sh` | `playwright install --with-deps chromium` with a time cap and retries (used by the browser shards in `ci.yml`) |
| `install-chromium.test.sh` | tests for `install-chromium.sh` against a fake `npx` |
| `docs-index.py` | check planning-doc frontmatter and ADR numbering, or (re)write `docs/planning/INDEX.md` (`check` / `write`; used by `ci.yml`'s `docs` job). Vendored from `~/.claude/skills/sdlc/scripts/`, whose README holds the schema; change it there and copy it back |
| `rehearsal-inputs.py` | decide whether `ci.yml`'s `neon-rehearsal` would repeat a rehearsal that already passed (`hash` / `decide`) |
| `rehearsal-inputs.test.sh` | tests for `rehearsal-inputs.py` on temporary git repos (run by `neon-rehearsal` itself; `PYTHON` picks the interpreter) |

## render-routes-diff.sh

### Why

Render's blueprint sync never deletes a static-site route, so a rewrite removed
from `render.yaml` keeps serving (learning 2026-12-11; #1268 shipped with a
stale `/kitchen` rewrite and the post-deploy smoke went red). This lists the
difference so a stale route is found right after the deploy.

### Usage

```sh
./scripts/render-routes-diff.sh
```

It reads the live routes of the static service (`GET /v1/services/srv-da3u2m8ae00c73983rt0/routes`,
following the cursor of the last entry while a page is full) and the static
service's `routes:` block in `render.yaml` (python3 standard library only). A
route is the triple (type, source, destination); priority and id are ignored.
It prints `live but not in render.yaml` (with each Render route id, which is
what a deletion needs) and `in render.yaml but not live`, and a count summary on
stderr. Order is not compared.

Needs `RENDER_API_KEY` in the environment (never printed). Exit 0 = same,
1 = differ, 2 = could not read.

### Read-only

The script only issues GET requests and never deletes a route; the test greps
it for any other method. Deleting a live route is a production change that
needs Joey's OK first. `ROUTES_LIMIT` and `RENDER_YAML` exist for the tests.

## merge-train.sh

### Why

(Written while `main` was `strict`; since 2026-11-17 it is not. The train reads
`strict` from branch protection on each run: when it is off it never calls
`update-branch` (a PR behind `main` is already mergeable, and updating it would
only buy a pointless CI cycle), so it just waits for each PR's required checks
and merges in order. When it is on, or the setting cannot be read, it runs the
full update-branch cycle described below. `--dry-run` prints which applies.)

Branch protection on `main` required `backend` and `frontend` **and** an
up-to-date branch (`strict`). Every merge therefore puts the other open PRs
behind `main`: each needs `gh pr update-branch` and a fresh CI run (5 to 7
minutes) before it can merge. On the closet epic (#392) the PRs merged about
7 minutes apart, one CI cycle each, and the gaps where nobody was watching
(a green PR waiting for someone to update the next one) cost as much as the
re-runs. The train removes the gaps; it cannot remove the cycle (that needs
`strict` off or a merge queue, which a user-owned repo may not have).

### Usage

```sh
# merge #411, then #412, then #413, in that order
./scripts/merge-train.sh 411 412 413

# look first: state, draft, merge state and mergeable per PR; changes nothing
./scripts/merge-train.sh --dry-run 411 412 413
```

For each PR, in the order given: stop unless it is open and not a draft;
(only when `strict` is on) `gh pr update-branch` if it is behind `main` (read
from the compare API's `behind_by`, since a PR that is behind and also waiting
on checks can show `BLOCKED`, not `BEHIND`); wait for the **required** checks (all of them: the names are read from branch
protection, since GitHub registers them one at a time after a push);
`gh pr merge --squash`; confirm it is `MERGED`; next. If a merge lands while
the checks run and the PR falls behind again, it goes round again (three
rounds at most; with `strict` off it never goes round for that reason).

Before each merge it prints a WARNING for any non-required check that is not
green (`e2e`, `e2e-admin`, `neon-rehearsal`); it does not stop for one, so read
it, as CLAUDE.md says.

Environment (all optional): `POLL_SECONDS` (20) between polls,
`MAX_WAIT_MINUTES` (30) per PR for the checks, `GRACE_SECONDS` (120) for the
checks of a new head to appear. The limits are wall-clock time. A required
check that has not reported yet is waited for like a running one, up to
`MAX_WAIT_MINUTES` (the `backend` aggregate only starts once its two halves
finish), and named if it never shows.

Exit 0 = every PR merged. Exit 1 = it stopped on a PR and said why on stderr.
Exit 2 = bad usage.

### It stops, and does not retry, when

- a PR is closed, merged, or a draft;
- a PR conflicts with `main` (rebase it by hand);
- a required check fails (read it, fix it, rerun the train: an unrelated
  known flake gets one rerun by hand, per CLAUDE.md, not by the script);
- the checks do not finish in `MAX_WAIT_MINUTES`, or do not appear after a push;
- `gh` refuses to update or merge, or the compare API cannot be read (an
  unreadable answer is never taken as "behind").

### Gates it does not check

It checks the required status checks and only warns about the rest. The caller owns the rest of
`sdlc-ship`'s gate: finish review clean, migration rehearsal read, and, for a
PR with a migration, that it is additive. Run it only on PRs that passed those,
and only when you are allowed to merge (the ship step, or when asked).

### Gotchas

- Needs `gh` logged in with merge rights on the repo; it runs from any
  checkout of the repo.
- Order matters: put a PR that others depend on first. The train does not
  rebase dependent branches.
- Each merge deploys the API and applies migrations on its own (`deploy.yml`),
  so a train of migration PRs applies them one at a time, as before.
- `neon-rehearsal` allows two migration PRs at once; the train does not change
  that.
- Tested against a fake `gh` (`./scripts/merge-train.test.sh`), not a real
  PR pair. The first real use should be on two low-risk PRs.

## wait-for-ci.sh

`./scripts/wait-for-ci.sh SHA` polls the `ci.yml` push run for that commit with
`gh` (needs `GH_TOKEN`; in a workflow, `actions: read`) until the required jobs
`backend` and `frontend` have both passed. Exit 0 = both passed, 1 = one failed
or was cancelled, or 30 minutes passed (`MAX_WAIT_SECONDS`), 2 = bad usage.
`POLL_SECONDS` (15) sets the interval. A `gh` error is printed on every poll
and the wait ends at the timeout.

Why: a push to `main` can be a combination no CI run has seen (two PRs that
each passed alone, since the up-to-date requirement, `strict`, was dropped on
2026-11-17), so `deploy.yml` holds the deploy until that commit's own CI is green.

Limits: it reads the two job names from `ci.yml` (keep them in step with branch
protection; a rename makes every deploy time out). The static site, which Render
deploys on its own, is not gated. Tested against a fake `gh`
(`./scripts/wait-for-ci.test.sh`, also run by the `scripts` CI job).

## ci-changes.sh

`git diff --name-only origin/main...HEAD | ./scripts/ci-changes.sh` reads
changed file names (one per line) on stdin and prints exactly `heavy=false` when
every file is docs-only, otherwise `heavy=true`. Docs-only means a file under
`docs/`, a root-level `*.md`, or a file under `.github/ISSUE_TEMPLATE/`.

Why: `ci.yml` skips the heavy jobs (backend, frontend, browser tests) on a PR
that changes only documentation. This script is the one place that definition
lives; widening it later is a one-line change.

Gotchas:

- It fails open: an empty list, a blank-only list or any file it does not
  recognise prints `heavy=true`. A skipped suite is only ever the result of
  every file matching.
- `frontend/**.md` is deliberately heavy: `prettier --check .` and the
  changelog parser read those files. So are `.github/workflows/**` and
  `render.yaml`.
- It reads names line by line, so spaces in a name are fine; names git quotes
  (non-ASCII without `core.quotepath=off`) start with `"`, match no docs rule,
  and count as heavy.
- Tested without git (`./scripts/ci-changes.test.sh`, also run by the `scripts`
  CI job).

## install-chromium.sh

### Why

The browser shards install Chromium and its system libraries on every run. It
normally takes about 20 s, but the runner's apt mirror is sometimes throttled
(21.9 MB at 151 kB/s took 2 min 25 s on one run) and one slow shard sets the
run's wait. The Chromium download itself is 4 s, so caching `ms-playwright` would
not help. The slow part happens before anything is installed, so killing it and
retrying is safe.

The runner image can also list `packages.microsoft.com` as an apt source, which
sometimes answers 403 ("no longer signed", #1172). `apt-get update` (run by
`--with-deps`) fails on any bad source, and a retry hits the same 403, so the
script first renames any source file under `/etc/apt/sources.list.d` that
mentions that host. Chromium does not need it.

### Usage

```
cd frontend && ../scripts/install-chromium.sh
INSTALL_TIMEOUT=60 INSTALL_TRIES=4 ../scripts/install-chromium.sh
```

`INSTALL_TIMEOUT` (default 75 s) caps each attempt but the last; `INSTALL_TRIES`
(default 3) is the number of attempts; `SUDO` (default `sudo`) runs
`pkill -x apt-get` (and waits for it) plus `dpkg --configure -a` between attempts (and to move the Microsoft apt sources aside once, up front; `APT_SOURCES_DIR`, default `/etc/apt/sources.list.d`, overrides the directory). The kill matters: `timeout` stops Playwright but not the root `apt-get` it started, which keeps the dpkg lock and made a plain retry fail with exit 100.

### Gotchas

- Needs GNU `timeout` (on the Ubuntu runner; not on macOS, where the test uses a
  perl stand-in). It is a CI script, not for a laptop.
- The last attempt has no cap, so a real failure shows its own output.
- Apt sources that mention `packages.microsoft.com` (`*.list`, `*.sources`) are
  renamed to `<name>.disabled-by-install-chromium`, with a message on stderr. It
  is a no-op where the directory or a match is absent, and a failed rename only
  warns. The rename persists on the runner, which is thrown away after the job.

## rehearsal-inputs.py

### Why

A rehearsal deletes the PR's Neon branch and branches production again, and
child-branch writes count against the free plan's monthly storage allowance even
after deletion (#1336). `neon-rehearsal` therefore skips a push that changes
nothing the rehearsal reads. `.github/workflows/README.md` says how the job
uses it and how to force a rehearsal.

### Usage

```sh
# from the repository root
python3 scripts/rehearsal-inputs.py hash --head HEAD --base origin/main --salt "$NEON_PROJECT_ID"
python3 scripts/rehearsal-inputs.py hash --head HEAD --base origin/main --list   # which files
python3 scripts/rehearsal-inputs.py decide --matched-key <key> --prefix neon-rehearsal-pr<N>- \
  --hash <hex> --attempt 1 --runs-url https://github.com/<owner>/<repo>/actions/runs
python3 scripts/rehearsal-inputs.py settled --base origin/main --seconds 3600
```

`hash` prints one sha256 over the path and blob id of, from `--head` and from
`--base` separately:

- `backend/migrations/` except `*.md`, `backend/alembic.ini`,
  `backend/pyproject.toml`, `backend/requirements.txt`,
  `backend/constraints.txt`;
- every module under `backend/` reachable by `import` from
  `migrations/env.py` and `migrations/versions/*.py`, parent packages included;

plus, from `--head` only, `.github/workflows/ci.yml` and the script itself, and
the salt. It exits 1 with nothing on stdout if a revision or a Python file
cannot be read or parsed, anything under `backend/` (or any other input) is a
symlink or a submodule, or a tree has no `backend/migrations/versions`.

`decide` prints `rehearse=false` only when the matched cache key is exactly
`<prefix><run id>-<attempt>-passed-<hash>` with that same sha256 hash and
`--attempt` is `1`; anything else, bad arguments included, prints
`rehearse=true`.

`settled` prints `settled=true` only when the last first-parent commit on
`--base` that touches `backend/migrations/versions` is at least `--seconds`
old, so that `deploy.yml` has had time to migrate production. Any doubt prints
`settled=false`. The job records a pass only when it says true.

`decide` and `settled` put the reason on stderr and always exit 0.

### Gotchas

- It reads commits, not the working tree: commit before trying it.
- A module loaded with `importlib`, or a data file a migration reads from
  outside `backend/migrations/`, is not seen. Neither is a hand-applied change
  to production's schema.
- The hour `settled` waits does not cover a failed or slow deploy that leaves
  production behind `main` for longer.
- A skipped PR's Neon branch may already have expired; its schema-diff comment
  remains.
