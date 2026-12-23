---
type: plan
status: done
pr: 1328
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

## Second opinion

Gate: final review (secrets and infra). Model `gemini-4-neon-high`, conversation
`827dbe30-ea26-42ed-957c-5cd9eafea8c6`. Verdict: fix first.

| Finding | Severity | Disposition |
|---|---|---|
| A malicious install can persist into the token step; the text understated it | Important | Accepted: wording in the workflow comment, README and Limit. Gating the run step on install success rejected (a malicious install can succeed). A separate job is out of scope and left to Joey |
| The guard's `secrets` match misses other casings and forms | Important | Accepted: case-insensitive whole-word match |
| Install detection has silent misses | Important | Accepted: flags between tool and verb; both install steps asserted by name. The `- run:` indent claim rejected (block text must be indented past the key). No leaky-fixture self-tests; mutations were run by hand |
| The test uses `bash -e`, not `-eo pipefail` | Important | Rejected: a `run` step with no `shell:` uses `bash -e {0}` |
| The YAML env lines, ids and `continue-on-error` are unpinned | Important | Accepted: pinned |
| Install failure logs on the install step; pip's exit code can collide with the script's | Important | Rejected: both are unchanged behaviour (one `code` variable before), and this fix keeps behaviour |
| The run step has 15 minutes, not 20; `Summarise` is untested | Minor | Noted: the split is in Design; `Summarise` is unchanged |
| The awk parser depends on the file's indentation | Minor | Noted |
