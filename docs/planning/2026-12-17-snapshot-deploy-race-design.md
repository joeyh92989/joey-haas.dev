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
