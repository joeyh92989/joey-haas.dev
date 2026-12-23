---
type: plan
status: planned
issue: 1279
epic: 816
kind: bug
mode: auto
---

# Closet cutouts: keep JOB_TOKEN out of the pip install step (#1279)

## Goal

In `.github/workflows/nightly.yml`, `JOB_TOKEN` is in the environment of the command that runs
`backend/scripts/cutouts.py` only, not of the rembg install. Nothing else changes in behaviour.

## Design

Split "Cut out new closet photos" into two steps in the same job (same runner, so the install carries over).

| Step | id | Env | Does |
|---|---|---|---|
| Install the cutout dependencies | `cutouts_install` | `HAS_JOB_TOKEN` (`true`/`false`, never the value) | no token: nothing. Else the same `pip install`; writes `status=<exit>` |
| Cut out new closet photos | `cutouts` (unchanged) | `JOB_TOKEN`, `CUTOUT_CAP`, `INSTALL_STATUS` | no token: `status=no-token`. Install did not finish: exit 1. Install failed: its status. Else runs the script |

`Summarise` is untouched: it still reads `steps.cutouts.outcome` and `steps.cutouts.outputs.status`.

Both steps are `continue-on-error` with no `if:`, as before, so an earlier failed step still skips them.
The 20-minute cap is divided, 5 for the install and 15 for the run. Tradeoff: an install slower than
5 minutes now fails where it could have used part of the run's time.

## Limit

The split only keeps `JOB_TOKEN` out of the environment the install inherits. It does not stop a
malicious package. Both steps share one runner and user, so install-time code can persist into the next
step (`GITHUB_ENV` or `PATH`, a `.pth` file, an edited script) or use passwordless `sudo`, and
`cutouts.py` imports rembg and its dependencies in the process that holds the token. Real isolation
would need a separate job without secrets, which is out of scope for #1279.

## Task

1. `.github/workflows/nightly.yml`: the split above.
2. `scripts/nightly-workflow.test.sh` (bash and awk only), run by the `scripts` job in `ci.yml`: no step
   that installs packages references a secret's value; the two run blocks, executed with stub `pip` and
   `python`, give the right output for no token, install failure, install unfinished, script failure
   (1 and 3) and success.
3. `.github/workflows/README.md` and `scripts/README.md`.

`backend/scripts/cutouts.py` is not touched (PR #1317 owns it). The nightly is not run or dispatched.
