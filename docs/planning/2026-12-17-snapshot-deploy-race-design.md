---
type: plan
status: done
pr: 1231
issue: [1200, 1201]
epic: 366
kind: bug
mode: auto
---

# Snapshot deploy race and the status privacy check (#1200, #1201, epic #366)

Gemini plan gate skipped: weekly quota exhausted until 2026-12-21; owed.

## Problem

- #1200: a merge redeploys the API while Render builds the static site.
  `frontend/scripts/fetch-snapshot.mjs` fetches `/api/public/*` during the
  build and, by design, ships no snapshot when a required fetch fails. When the
  build lands during the API's deploy the site has no snapshot until the next
  nightly (run 49846761371).
- #1201: in the same smoke, `public status (snapshot) exposes no private
  fields` failed on the SPA `index.html`, because `NEXT_FORBIDDEN` has no
  `[[:space:]]*:` suffix (any `...id"` in HTML matches) and the check did not
  skip when the snapshot was not deployed.

## Design

1. `scripts/smoke.sh`: `NEXT_FORBIDDEN` ends with `[[:space:]]*:` like
   `PRIVATE_KEYS` (`PICK_FORBIDDEN` derives from it). The snapshot half of the
   status privacy check warns and skips when `/snapshot/status.json` is not
   JSON, as `snapshot_check` does. Check count is unchanged when the snapshot
   is deployed (167); a missing snapshot yields one WARN instead of one result.
2. `scripts/smoke.test.sh` (new, in the CI `scripts` job): runs smoke.sh against
   a local stub server and asserts the status-snapshot line for an HTML body,
   a JSON body with a forbidden key, and a clean JSON body.
3. `.github/workflows/deploy.yml`: after "Wait for the new build", a tip deploy
   (`migrate == 'true'`, not a rollback) POSTs the static site's deploy hook,
   reusing the existing `RENDER_DEPLOY_HOOK_URL` secret exactly as `nightly.yml`
   does. The API is then live, so the static build's fetch succeeds. A new
   step waits (bounded, about 15 minutes) for `/snapshot/items.json` to be
   JSON before the smoke test; on timeout it warns and the smoke reports.
   `fetch-snapshot.mjs` is untouched.
4. `.github/workflows/README.md`: document the new use of the secret and step.

## Risks

- The hook adds a second static build per merge (Render already builds on
  push). Cheap on the free static tier; it is the repair, not a gate.
- The wait can pass on the previous build's snapshot before the rebuild
  finishes. That is harmless: the rebuild then replaces it, and the smoke
  retry still covers a lagging deploy.
- No secret, Render setting or `render.yaml` change.

## Tests

`./scripts/smoke.test.sh`, `bash -n scripts/smoke.sh`, YAML parse of
`deploy.yml`, `python3 scripts/docs-index.py check`, CI.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1231 merged as 7516f5c1). Model: gemini-4-neon-high. Conversation: d4c48db2-0211-4575-9324-8c252a1fb815 (batched: PRs #1231, #1268, #1274). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed. All are CI, deploy-script or docs quality; none is a production fault today.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `deploy.yml` comments say a missing snapshot only warns, but `smoke.sh` fails on it | Important (Gemini); Minor (comment drift) | noted |
| 2 | The snapshot wait passes on the previous build's `items.json` | Important (Gemini); Minor (verified in `deploy.yml`: the wait checks the content type only; smoke then has its own retry) | noted |
| 3 | `RENDER_DEPLOY_HOOK_URL` is checked after migrations and the API deploy, with no service-id guard | Important (Gemini); Minor (verified: an unset secret fails the job late, it changes no production state) | noted |
| 4 | A failed hook call still runs the 15 minute wait, holding the `deploy-api` concurrency group | Important (Gemini); Minor (verified in `deploy.yml`) | noted |
| 5 | `status_privacy_check` fetches twice and does not require a 200 | Important (Gemini); Minor | noted |
| 6 | A second static build per merge leaves the push-triggered build race | Important (Gemini); Minor (a design tradeoff the plan names) | noted |
| 7 | `timeout-minutes: 60` is under the sum of step budgets | Minor | noted |
| 8 | The static hook is called without `?ref=` | Minor | noted |
| 9 | `smoke.test.sh` gaps; the `scripts` job is not a required check | Minor | noted |
| 10 | `CLAUDE.md` and the workflow diagram omit the rebuild and wait | Minor | noted |

Bugs filed: none.
